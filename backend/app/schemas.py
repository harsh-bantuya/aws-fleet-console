from datetime import datetime
from typing import Any
from pydantic import BaseModel


class LoginRequest(BaseModel):
    username: str
    password: str


class LoginResult(BaseModel):
    username: str
    role_id: int
    role_name: str
    is_admin: bool
    permissions: list[str]


class PermissionOut(BaseModel):
    key: str
    description: str
    service: str


class RoleCreate(BaseModel):
    name: str
    permissions: list[str] = []


class RoleUpdate(BaseModel):
    name: str | None = None
    permissions: list[str] | None = None


class RoleOut(BaseModel):
    id: int
    name: str
    is_admin: bool
    permissions: list[str]
    user_count: int
    created_at: datetime

    class Config:
        from_attributes = True


class UserCreate(BaseModel):
    username: str
    password: str
    role_id: int


class UserUpdate(BaseModel):
    password: str | None = None
    role_id: int | None = None
    is_active: bool | None = None


class UserOut(BaseModel):
    id: int
    username: str
    role_id: int
    role_name: str
    is_admin: bool
    is_active: bool
    created_at: datetime
    last_login_at: datetime | None

    class Config:
        from_attributes = True


class AccountCreate(BaseModel):
    name: str
    aws_account_id: str
    access_key_id: str
    secret_access_key: str
    regions: list[str] = ["us-east-1"]


class AccountUpdate(BaseModel):
    """All fields optional (PATCH-like via PUT). `secret_access_key` left blank/omitted
    keeps the existing encrypted secret untouched — it is never returned by any endpoint."""
    name: str | None = None
    access_key_id: str | None = None
    secret_access_key: str | None = None
    regions: list[str] | None = None


class AccountOut(BaseModel):
    id: int
    name: str
    aws_account_id: str
    created_at: datetime
    regions: list[str]
    access_key_id: str
    credential_last_rotated: datetime | None

    class Config:
        from_attributes = True


class InstanceOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    instance_id: str
    name: str | None
    instance_type: str
    state: str
    private_ip: str | None
    public_ip: str | None
    key_name: str | None = None
    estimated_hourly_cost: float = 0.0
    estimated_monthly_cost: float = 0.0


class InstanceActionResult(BaseModel):
    instance_id: str
    account_id: int
    region: str
    action: str
    result_state: str


class AsgOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    name: str
    min_size: int
    max_size: int
    desired_capacity: int
    instance_count: int
    launch_template_name: str | None


class AsgCapacityUpdate(BaseModel):
    min_size: int | None = None
    max_size: int | None = None
    desired_capacity: int | None = None


class AsgCreate(BaseModel):
    name: str
    launch_template_name: str
    min_size: int
    max_size: int
    desired_capacity: int
    availability_zones: list[str]


class LaunchTemplateOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    name: str
    template_id: str


class AmiOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    image_id: str
    name: str | None
    state: str
    creation_date: str | None
    source_instance_id: str | None


class AmiCreate(BaseModel):
    instance_id: str
    name: str
    description: str | None = None


class SnapshotOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    snapshot_id: str
    volume_id: str | None
    state: str
    progress: str | None
    start_time: str | None
    volume_size: int | None
    description: str | None


class SnapshotCreate(BaseModel):
    volume_id: str
    description: str | None = None


class DlmPolicyOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    policy_id: str
    description: str | None
    state: str
    target_tags: dict[str, str]


class DlmPolicyCreate(BaseModel):
    description: str
    resource_type: str = "VOLUME"
    target_tag_key: str
    target_tag_value: str
    schedule_name: str = "Default schedule"
    interval_hours: int = 24
    retain_count: int = 7
    iam_role_arn: str


class DlmPolicyStateUpdate(BaseModel):
    state: str  # "ENABLED" or "DISABLED"


class KeyPairOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    key_name: str
    key_pair_id: str
    fingerprint: str | None
    type: str | None
    created: str | None


class KeyPairCreate(BaseModel):
    key_name: str


class KeyPairCreateResult(BaseModel):
    key_name: str
    key_pair_id: str
    fingerprint: str | None
    private_key: str


class KeyPairImport(BaseModel):
    key_name: str
    public_key_material: str


# --- RDS ---


class RdsInstanceOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    db_instance_identifier: str
    engine: str
    engine_version: str | None
    instance_class: str
    status: str
    allocated_storage: int | None
    multi_az: bool
    publicly_accessible: bool
    endpoint_address: str | None
    endpoint_port: int | None
    is_replica: bool
    source_db_instance_identifier: str | None
    estimated_hourly_cost: float = 0.0
    estimated_monthly_cost: float = 0.0


class RdsInstanceCreate(BaseModel):
    db_instance_identifier: str
    engine: str
    engine_version: str | None = None
    instance_class: str
    allocated_storage: int
    master_username: str
    master_password: str
    db_name: str | None = None
    multi_az: bool = False
    publicly_accessible: bool = False
    vpc_security_group_ids: list[str] = []


class RdsInstanceModify(BaseModel):
    instance_class: str | None = None
    allocated_storage: int | None = None
    multi_az: bool | None = None
    apply_immediately: bool = True


class RdsInstanceDelete(BaseModel):
    skip_final_snapshot: bool
    final_snapshot_identifier: str | None = None


class RdsClusterOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    cluster_identifier: str
    engine: str
    status: str
    member_identifiers: list[str]


class RdsSnapshotOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    snapshot_id: str
    db_instance_identifier: str
    status: str
    engine: str | None
    snapshot_type: str | None
    created_at: str | None
    allocated_storage: int | None


class RdsSnapshotCreate(BaseModel):
    db_instance_identifier: str
    snapshot_id: str


class RdsRestoreFromSnapshot(BaseModel):
    snapshot_id: str
    new_db_instance_identifier: str
    instance_class: str | None = None
    multi_az: bool | None = None


class RdsReplicaCreate(BaseModel):
    source_db_instance_identifier: str
    replica_identifier: str
    instance_class: str | None = None


# --- security groups (IP whitelisting) ---


class SgRule(BaseModel):
    protocol: str
    from_port: int | None
    to_port: int | None
    cidr: str | None
    description: str | None


class SecurityGroupOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    group_id: str
    group_name: str
    description: str | None
    vpc_id: str | None
    inbound_rules: list[SgRule]
    outbound_rules: list[SgRule]


class SgRuleChange(BaseModel):
    direction: str  # "ingress" or "egress"
    protocol: str  # "tcp", "udp", "icmp", or "-1" for all
    from_port: int | None = None
    to_port: int | None = None
    cidr: str
    description: str | None = None


# --- billing ---


class ServiceCost(BaseModel):
    service: str
    cost: float


class BillingOut(BaseModel):
    account_id: int
    account_name: str
    fetched_at: datetime
    period_start: str
    period_end: str
    total_cost: float
    currency: str
    by_service: list[ServiceCost]
    from_cache: bool


class InvoiceOut(BaseModel):
    account_id: int
    account_name: str
    aws_account_id: str
    invoice_id: str
    billing_month: int | None
    billing_year: int | None
    issued_date: datetime
    due_date: datetime | None
    invoice_type: str | None
    bill_type: str | None
    total_amount: float | None
    currency: str | None
    tax_authority_status: str | None


class InvoiceSupplementalDocument(BaseModel):
    document_type: str | None
    document_id: str | None
    document_url: str | None
    expires: datetime | None


class InvoicePdfOut(BaseModel):
    invoice_id: str
    document_url: str | None
    expires: datetime | None
    supplemental_documents: list[InvoiceSupplementalDocument]


class BillingMonthlyOut(BaseModel):
    account_id: int
    account_name: str
    month: str
    fetched_at: datetime
    total_cost: float
    currency: str
    by_service: list[ServiceCost]
    from_cache: bool


# --- IAM ---


class IamAttachedPolicy(BaseModel):
    policy_name: str
    policy_arn: str


class IamAccessKeyOut(BaseModel):
    access_key_id: str
    status: str  # "Active" or "Inactive"
    created: datetime


class IamAccessKeyStatusUpdate(BaseModel):
    status: str  # "Active" or "Inactive"


class IamAccessKeyCreateResult(BaseModel):
    access_key_id: str
    secret_access_key: str
    status: str
    created: datetime


class IamUserOut(BaseModel):
    account_id: int
    account_name: str
    user_name: str
    user_id: str
    arn: str
    created: datetime
    password_last_used: datetime | None
    groups: list[str]
    attached_policies: list[IamAttachedPolicy]
    access_keys: list[IamAccessKeyOut]


class IamUserCreate(BaseModel):
    user_name: str
    groups: list[str] = []


class IamGroupOut(BaseModel):
    account_id: int
    account_name: str
    group_name: str
    group_id: str
    arn: str
    created: datetime
    members: list[str]
    attached_policies: list[IamAttachedPolicy]


class IamGroupCreate(BaseModel):
    group_name: str


class IamRoleOut(BaseModel):
    account_id: int
    account_name: str
    role_name: str
    role_id: str
    arn: str
    created: datetime
    description: str | None
    trust_policy: dict[str, Any]
    attached_policies: list[IamAttachedPolicy]


class IamRoleCreate(BaseModel):
    role_name: str
    trust_policy: dict[str, Any]
    description: str | None = None


class IamPolicyOut(BaseModel):
    account_id: int
    account_name: str
    policy_name: str
    arn: str
    description: str | None
    attachment_count: int
    created: datetime
    updated: datetime
    document: dict[str, Any]


class IamPolicyCreate(BaseModel):
    policy_name: str
    document: dict[str, Any]
    description: str | None = None


class IamManagedPolicySummary(BaseModel):
    policy_name: str
    arn: str
    description: str | None


class IamPolicyAttach(BaseModel):
    policy_arn: str


class IamGroupMembership(BaseModel):
    group_name: str


class ResourceBillingOut(BaseModel):
    account_id: int
    account_name: str
    service: str
    fetched_at: datetime
    period_start: str
    period_end: str
    currency: str
    available: bool
    note: str | None
    by_resource: dict[str, float]
    from_cache: bool


class EcsClusterOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    cluster_name: str
    cluster_arn: str
    status: str
    active_services: int
    running_tasks: int
    pending_tasks: int
    container_instances: int
    capacity_providers: list[str]


class EcsServiceOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    cluster_name: str
    service_name: str
    service_arn: str
    status: str
    desired_count: int
    running_count: int
    pending_count: int
    launch_type: str | None
    task_definition: str | None
    rollout_state: str | None
    target_group_arns: list[str]
    security_group_ids: list[str]
    subnet_ids: list[str]
    created_at: datetime | None


class EksClusterOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    cluster_name: str
    arn: str
    status: str
    version: str | None
    platform_version: str | None
    endpoint: str | None
    endpoint_public_access: bool
    vpc_id: str | None
    cluster_security_group_id: str | None
    security_group_ids: list[str]
    nodegroup_names: list[str]
    created_at: datetime | None


class EksNodegroupOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    cluster_name: str
    nodegroup_name: str
    status: str
    version: str | None
    instance_types: list[str]
    capacity_type: str | None
    ami_type: str | None
    min_size: int
    max_size: int
    desired_size: int
    asg_names: list[str]


class TopologyNode(BaseModel):
    id: str
    kind: str
    column: str  # dns | entry | target_group | compute | database
    label: str
    sublabel: str
    meta: dict[str, str]


class TopologyEdge(BaseModel):
    source: str
    target: str
    kind: str  # dns | listener | registers | target | network (inferred from security groups)
    label: str


class RegionTopology(BaseModel):
    account_id: int
    account_name: str
    region: str
    error: str | None
    nodes: list[TopologyNode]
    edges: list[TopologyEdge]


class TopologyOut(BaseModel):
    generated_at: datetime
    from_cache: bool
    regions: list[RegionTopology]


class AuditEventOut(BaseModel):
    model_config = {"from_attributes": True}

    id: int
    at: datetime
    request_id: str
    username: str | None
    role_name: str | None
    action: str
    method: str
    path: str
    account_id: int | None
    account_name: str | None
    aws_account_id: str | None
    region: str | None
    resource: str | None
    request_json: str | None
    outcome: str
    status_code: int
    error: str | None
    ip: str | None
    user_agent: str | None
    duration_ms: int


class AuditEventPage(BaseModel):
    total: int
    items: list[AuditEventOut]


class AuditFacets(BaseModel):
    usernames: list[str]
    actions: list[str]
    last_24h: dict[str, Any]
    recording_since: datetime | None
    retention_days: int


class CloudTrailEvent(BaseModel):
    event_id: str | None
    at: datetime | None
    event_name: str | None
    event_source: str | None
    region: str | None
    read_only: bool
    source_ip: str | None
    user_agent: str
    error_code: str | None
    error_message: str | None
    resources: list[str]
    origin: str  # app | app_system | outside
    app_user: str | None
    request_id: str | None


class CloudTrailCrossCheck(BaseModel):
    account_id: int
    account_name: str
    aws_account_id: str
    access_key_id: str
    start: datetime
    end: datetime
    regions: list[str]
    errors: list[dict[str, str]]
    truncated: bool
    attribution_since: datetime | None
    summary: dict[str, Any]
    events: list[CloudTrailEvent]


class EcrRepositoryOut(BaseModel):
    account_id: int
    account_name: str
    region: str
    repository_name: str
    repository_uri: str
    arn: str
    created_at: datetime | None
    tag_mutability: str | None
    scan_on_push: bool
    encryption: str | None


class EcrImageOut(BaseModel):
    digest: str
    tags: list[str]
    pushed_at: datetime | None
    size_bytes: int | None
    last_pulled_at: datetime | None
    media_type: str | None
    scan_status: str | None
    finding_counts: dict[str, int]


class EcrImagePage(BaseModel):
    truncated: bool
    images: list[EcrImageOut]


class Route53ZoneOut(BaseModel):
    account_id: int
    account_name: str
    zone_id: str
    name: str
    private: bool
    comment: str | None
    record_count: int
    vpcs: list[str]


class Route53RecordOut(BaseModel):
    account_id: int
    account_name: str
    zone_id: str
    zone_name: str
    name: str
    type: str
    ttl: int | None
    values: list[str]
    alias_target: str | None
    evaluate_target_health: bool | None
    set_identifier: str | None
    routing: str | None
    health_check_id: str | None


class Route53RecordPage(BaseModel):
    truncated: bool
    records: list[Route53RecordOut]


class S3BucketOut(BaseModel):
    account_id: int
    account_name: str
    name: str
    region: str
    created_at: datetime | None
    public_status: str  # public | not_public | blocked | unknown
    public_reasons: list[str]
    block_public_access: dict[str, bool]  # effective: account OR bucket setting
    account_fully_blocked: bool
    policy_public: bool
    acl_public_to: list[str]
    acls_disabled: bool
    object_ownership: str | None
    website_enabled: bool
    versioning: str
    encryption: str | None
    kms_key: str | None
    bucket_key_enabled: bool
    lifecycle_rules: int
    check_errors: list[str]
    size_bytes: float | None
    object_count: int | None
    storage_by_class: dict[str, float]
    metrics_as_of: datetime | None
    est_monthly_storage_cost: float | None


class S3BucketList(BaseModel):
    generated_at: datetime
    from_cache: bool
    buckets: list[S3BucketOut]
