from sqlalchemy import Column, Integer, String, Boolean, ForeignKey, DateTime, UniqueConstraint, func
from sqlalchemy.orm import relationship
from .database import Base


class Role(Base):
    """A named set of permissions from the catalog in app/permissions.py. `is_admin`
    roles bypass the permission matrix entirely (see auth.require_permission) and
    alone may manage AWS accounts/credentials and other users — that's hardcoded,
    never something a non-admin role can be granted."""
    __tablename__ = "roles"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False, unique=True)
    is_admin = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    permissions = relationship("RolePermission", back_populates="role", cascade="all, delete-orphan")
    users = relationship("User", back_populates="role")


class RolePermission(Base):
    __tablename__ = "role_permissions"
    __table_args__ = (UniqueConstraint("role_id", "permission", name="uq_role_permission"),)

    id = Column(Integer, primary_key=True, index=True)
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=False)
    permission = Column(String, nullable=False)  # a key from permissions.PERMISSIONS, e.g. "ec2.start_stop"

    role = relationship("Role", back_populates="permissions")


class User(Base):
    """An app login, distinct from an AWS `Account` (a set of cloud credentials).
    Never returns `password_hash` via any API response."""
    __tablename__ = "users"

    id = Column(Integer, primary_key=True, index=True)
    username = Column(String, nullable=False, unique=True)
    password_hash = Column(String, nullable=False)
    role_id = Column(Integer, ForeignKey("roles.id"), nullable=False)
    is_active = Column(Boolean, nullable=False, default=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())
    last_login_at = Column(DateTime(timezone=True), nullable=True)

    role = relationship("Role", back_populates="users")


class Account(Base):
    __tablename__ = "accounts"

    id = Column(Integer, primary_key=True, index=True)
    name = Column(String, nullable=False)
    aws_account_id = Column(String, nullable=False, unique=True)
    created_at = Column(DateTime(timezone=True), server_default=func.now())

    credential = relationship("Credential", back_populates="account", uselist=False, cascade="all, delete-orphan")
    regions = relationship("EnabledRegion", back_populates="account", cascade="all, delete-orphan")


class Credential(Base):
    """Encrypted access key pair for one account. Never expose these fields via API responses."""
    __tablename__ = "credentials"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, unique=True)
    access_key_id = Column(String, nullable=False)
    encrypted_secret_key = Column(String, nullable=False)
    last_rotated = Column(DateTime(timezone=True), server_default=func.now())

    account = relationship("Account", back_populates="credential")


class EnabledRegion(Base):
    __tablename__ = "enabled_regions"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False)
    region_code = Column(String, nullable=False)
    enabled = Column(Boolean, default=True)

    account = relationship("Account", back_populates="regions")


class BillingSnapshot(Base):
    """Cached Cost Explorer result for one account. Cost Explorer bills per API call
    ($0.01/request), so this row is what actually bounds refreshes to at most once/day
    instead of once per page view — see billing_service.get_or_refresh."""
    __tablename__ = "billing_snapshots"

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False, unique=True)
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    period_start = Column(String, nullable=False)
    period_end = Column(String, nullable=False)
    total_cost = Column(String, nullable=False)  # stored as string to keep decimal precision exact
    currency = Column(String, nullable=False)
    by_service_json = Column(String, nullable=False)

    account = relationship("Account")


class BillingMonthlySnapshot(Base):
    """Cached per-month Cost Explorer result for one account, covering the trailing
    MONTHLY_HISTORY_MONTHS months in a single GetCostAndUsage call (Cost Explorer
    returns every month bucket for a date range in one request, so history doesn't
    cost more than the single-snapshot summary — see billing_service.get_or_refresh_monthly).
    Powers the billing dashboard's trend chart and month-vs-month comparison."""
    __tablename__ = "billing_monthly_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "month", name="uq_billing_monthly_account_month"),)

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False)
    month = Column(String, nullable=False)  # "YYYY-MM"
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    total_cost = Column(String, nullable=False)  # stored as string to keep decimal precision exact
    currency = Column(String, nullable=False)
    by_service_json = Column(String, nullable=False)

    account = relationship("Account")


class ResourceBillingSnapshot(Base):
    """Cached GetCostAndUsageWithResources result for one (account, service) pair —
    real per-resource-id cost over the trailing 14 days (that API's own limit).
    Requires the account to have opted into resource-level data in its AWS Billing
    console preferences; when it hasn't, `available` is False and `by_resource_json`
    is empty. Same $0.01/call cost as BillingSnapshot, same daily-cache bound —
    see billing_service.get_or_refresh_resource_costs."""
    __tablename__ = "resource_billing_snapshots"
    __table_args__ = (UniqueConstraint("account_id", "service", name="uq_resource_billing_account_service"),)

    id = Column(Integer, primary_key=True, index=True)
    account_id = Column(Integer, ForeignKey("accounts.id"), nullable=False)
    service = Column(String, nullable=False)  # "EC2" or "RDS"
    fetched_at = Column(DateTime(timezone=True), nullable=False)
    period_start = Column(String, nullable=False)
    period_end = Column(String, nullable=False)
    currency = Column(String, nullable=False)
    available = Column(Boolean, nullable=False, default=False)
    note = Column(String, nullable=True)
    by_resource_json = Column(String, nullable=False)  # {"i-abc123": 1.23, ...}

    account = relationship("Account")


class EstateScan(Base):
    """Findings summary from the most recent estate report (report_service) — kept so
    the dashboard can show high-priority items instantly instead of re-scanning every
    account (a scan takes minutes). One row per completed scan; the newest wins."""
    __tablename__ = "estate_scans"

    id = Column(Integer, primary_key=True, index=True)
    generated_at = Column(DateTime(timezone=True), nullable=False)
    findings_json = Column(String, nullable=False)
    totals_json = Column(String, nullable=False)


class AuditEvent(Base):
    """One thing an app user did — this app's own CloudTrail. Every AWS call in the app
    goes out under an account's single shared access key, so AWS's CloudTrail can only
    say "the key did it"; this table says which person did. Written by
    audit.AuditMiddleware, never updated or deleted through the API (retention pruning
    at startup is the only removal). `request_id` is also stamped into the User-Agent of
    the AWS calls the request made, so it matches up with the CloudTrail events."""
    __tablename__ = "audit_events"

    id = Column(Integer, primary_key=True, index=True)
    at = Column(DateTime(timezone=True), nullable=False, index=True)
    request_id = Column(String, nullable=False, index=True)
    username = Column(String, nullable=True, index=True)  # null = not logged in
    role_name = Column(String, nullable=True)
    action = Column(String, nullable=False, index=True)  # "<router tag>.<endpoint>", e.g. "ec2.stop_instance"
    method = Column(String, nullable=False)
    path = Column(String, nullable=False)
    # Snapshotted at write time, so the trail still reads right after an account is deleted or renamed.
    account_id = Column(Integer, nullable=True, index=True)
    account_name = Column(String, nullable=True)
    aws_account_id = Column(String, nullable=True)
    region = Column(String, nullable=True)
    resource = Column(String, nullable=True)
    request_json = Column(String, nullable=True)  # body with secrets redacted
    outcome = Column(String, nullable=False, index=True)  # success | failed | denied
    status_code = Column(Integer, nullable=False)
    error = Column(String, nullable=True)
    ip = Column(String, nullable=True)
    user_agent = Column(String, nullable=True)
    duration_ms = Column(Integer, nullable=False)


# --- Cost agent ---------------------------------------------------------------------
# An AI agent (services/cost_agent.py) that analyses spend across every account and
# keeps what it learns between runs: its recommendations (with the team's verdict on
# each), notes it wrote for its future self, and answers the team gave its questions.


class CostAgentRun(Base):
    __tablename__ = "cost_agent_runs"

    id = Column(Integer, primary_key=True, index=True)
    started_at = Column(DateTime(timezone=True), nullable=False, index=True)
    finished_at = Column(DateTime(timezone=True), nullable=True)
    status = Column(String, nullable=False)  # running | done | failed | interrupted
    trigger = Column(String, nullable=False)  # "schedule" or "manual:<username>"
    model = Column(String, nullable=False)
    steps_json = Column(String, nullable=False, default="[]")  # [{at, text}] progress shown live in the UI
    report_json = Column(String, nullable=True)  # the agent's final structured report
    error = Column(String, nullable=True)
    turns = Column(Integer, nullable=False, default=0)
    cost_explorer_calls = Column(Integer, nullable=False, default=0)  # $0.01 each
    input_tokens = Column(Integer, nullable=False, default=0)
    output_tokens = Column(Integer, nullable=False, default=0)
    cache_read_tokens = Column(Integer, nullable=False, default=0)
    cache_write_tokens = Column(Integer, nullable=False, default=0)
    model_cost_usd = Column(String, nullable=True)  # what this run cost in Claude API usage


class CostAgentRecommendation(Base):
    """One savings opportunity, tracked across runs by `fingerprint` (a stable key the
    agent assigns, e.g. "idle-ec2:111122223333:i-0abc"). Re-finding it in a later run
    updates the numbers but keeps the team's status and feedback — that history is what
    the agent reads next time, so it stops re-suggesting what was rejected and checks
    whether what was done actually showed up on the bill."""
    __tablename__ = "cost_agent_recommendations"

    id = Column(Integer, primary_key=True, index=True)
    fingerprint = Column(String, nullable=False, unique=True, index=True)
    title = Column(String, nullable=False)
    category = Column(String, nullable=False)
    account_ids_json = Column(String, nullable=False, default="[]")
    resources_json = Column(String, nullable=False, default="[]")
    est_monthly_savings = Column(String, nullable=False, default="0")
    confidence = Column(String, nullable=False)
    effort = Column(String, nullable=False)
    risk = Column(String, nullable=False)
    evidence = Column(String, nullable=False, default="")
    steps_json = Column(String, nullable=False, default="[]")
    status = Column(String, nullable=False, default="open")  # open | accepted | in_progress | done | dismissed
    feedback = Column(String, nullable=True)  # the team's note, e.g. "needed for DR — don't touch"
    status_by = Column(String, nullable=True)
    status_at = Column(DateTime(timezone=True), nullable=True)
    first_seen_run_id = Column(Integer, nullable=False)
    last_seen_run_id = Column(Integer, nullable=False)
    times_seen = Column(Integer, nullable=False, default=1)
    verified = Column(Boolean, nullable=True)  # for done items: did the saving show up on the bill?
    verified_note = Column(String, nullable=True)
    observed_monthly_savings = Column(String, nullable=True)


class CostAgentNote(Base):
    """Durable facts about this estate: written by the agent (save_note tool) or by the
    team (answering its questions, or editing directly). Every run starts by reading these."""
    __tablename__ = "cost_agent_notes"

    id = Column(Integer, primary_key=True, index=True)
    topic = Column(String, nullable=False, unique=True)
    content = Column(String, nullable=False)
    source = Column(String, nullable=False)  # "agent" or "team:<username>"
    updated_at = Column(DateTime(timezone=True), nullable=False)


class CostAgentQuestion(Base):
    __tablename__ = "cost_agent_questions"

    id = Column(Integer, primary_key=True, index=True)
    run_id = Column(Integer, nullable=False, index=True)
    question = Column(String, nullable=False)
    answer = Column(String, nullable=True)
    answered_by = Column(String, nullable=True)
    answered_at = Column(DateTime(timezone=True), nullable=True)


class CostAgentSetting(Base):
    __tablename__ = "cost_agent_settings"

    key = Column(String, primary_key=True)
    value = Column(String, nullable=False)
