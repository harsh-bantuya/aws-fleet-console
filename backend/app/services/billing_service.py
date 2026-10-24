import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal

from botocore.exceptions import ClientError
from sqlalchemy.orm import Session
from .. import models
from ..aws_client import get_client
from ..database import SessionLocal

BILLING_REFRESH_HOURS = int(os.getenv("BILLING_REFRESH_HOURS", "24"))
MONTHLY_HISTORY_MONTHS = int(os.getenv("BILLING_MONTHLY_HISTORY_MONTHS", "12"))
# Background sync keeps every account's 30-day + monthly cache filled and at most
# BILLING_REFRESH_HOURS old, so new accounts appear without anyone clicking refresh.
# Cost: at most 2 Cost Explorer calls ($0.02) per account per refresh window.
BILLING_AUTO_REFRESH = os.getenv("BILLING_AUTO_REFRESH", "true").lower() not in ("0", "false", "no")
SYNC_CHECK_SECONDS = 3600

log = logging.getLogger(__name__)

# GetCostAndUsageWithResources only accepts one SERVICE filter value at a time,
# and only recognizes AWS's official service display names, not "EC2"/"RDS".
RESOURCE_SERVICE_FILTERS = {
    "EC2": "Amazon Elastic Compute Cloud - Compute",
    "RDS": "Amazon Relational Database Service",
}


def _client(account: models.Account):
    # Cost Explorer has no regional concept — its endpoint always lives in us-east-1
    # regardless of which regions this account has enabled.
    return get_client(account, "us-east-1", "ce")


def _fetch_from_aws(account: models.Account) -> dict:
    """The one AWS call in this app that costs money ($0.01/request) — every caller
    must go through get_or_refresh's cache check, never call this directly."""
    client = _client(account)
    end = datetime.now(timezone.utc).date()
    start = end - timedelta(days=30)
    resp = client.get_cost_and_usage(
        TimePeriod={"Start": start.isoformat(), "End": end.isoformat()},
        Granularity="MONTHLY",
        Metrics=["UnblendedCost"],
        GroupBy=[{"Type": "DIMENSION", "Key": "SERVICE"}],
    )
    totals: dict[str, Decimal] = {}
    currency = "USD"
    for bucket in resp.get("ResultsByTime", []):
        for group in bucket.get("Groups", []):
            service = group["Keys"][0]
            metric = group["Metrics"]["UnblendedCost"]
            currency = metric["Unit"]
            totals[service] = totals.get(service, Decimal("0")) + Decimal(metric["Amount"])

    by_service = sorted(
        ({"service": s, "cost": float(c)} for s, c in totals.items()),
        key=lambda row: row["cost"],
        reverse=True,
    )
    return {
        "period_start": start.isoformat(),
        "period_end": end.isoformat(),
        "total_cost": float(sum(totals.values())),
        "currency": currency,
        "by_service": by_service,
    }


def _row_to_dict(account: models.Account, row: models.BillingSnapshot, from_cache: bool) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "fetched_at": row.fetched_at,
        "period_start": row.period_start,
        "period_end": row.period_end,
        "total_cost": float(row.total_cost),
        "currency": row.currency,
        "by_service": json.loads(row.by_service_json),
        "from_cache": from_cache,
    }


def get_or_refresh(db: Session, account: models.Account, force: bool = False) -> dict:
    row = db.query(models.BillingSnapshot).filter_by(account_id=account.id).first()
    now = datetime.now(timezone.utc)

    if row is None:
        stale = True
    else:
        last_fetched = row.fetched_at if row.fetched_at.tzinfo else row.fetched_at.replace(tzinfo=timezone.utc)
        stale = (now - last_fetched) > timedelta(hours=BILLING_REFRESH_HOURS)

    if force or stale:
        data = _fetch_from_aws(account)
        if row is None:
            row = models.BillingSnapshot(account_id=account.id)
            db.add(row)
        row.fetched_at = now
        row.period_start = data["period_start"]
        row.period_end = data["period_end"]
        row.total_cost = str(data["total_cost"])
        row.currency = data["currency"]
        row.by_service_json = json.dumps(data["by_service"])
        db.commit()
        db.refresh(row)
        return _row_to_dict(account, row, from_cache=False)

    return _row_to_dict(account, row, from_cache=True)


def summary(db: Session) -> list[dict]:
    """Cache-only aggregate — never calls Cost Explorer, so opening the billing nav
    page is always free regardless of how stale some account's cache is. Accounts
    with no cached snapshot yet are skipped — the background sync fills them."""
    results = []
    for account in db.query(models.Account).all():
        row = db.query(models.BillingSnapshot).filter_by(account_id=account.id).first()
        if row is not None:
            results.append(_row_to_dict(account, row, from_cache=True))
    return results


def _month_start(months_ago: int, from_date):
    """First-of-month date `months_ago` months before `from_date`'s month."""
    year = from_date.year
    month = from_date.month - months_ago
    while month <= 0:
        month += 12
        year -= 1
    return from_date.replace(year=year, month=month, day=1)


def _fetch_monthly_from_aws(account: models.Account) -> list[dict]:
    """One GetCostAndUsage call, MONTHLY granularity, covering the trailing
    MONTHLY_HISTORY_MONTHS months — Cost Explorer returns one ResultsByTime bucket
    per month for the whole range in a single $0.01 request, same cost as fetching
    just the latest month. Every caller must go through get_or_refresh_monthly,
    never call this directly."""
    client = _client(account)
    end = datetime.now(timezone.utc).date()
    start = _month_start(MONTHLY_HISTORY_MONTHS - 1, end)
    resp = client.get_cost_and_usage(
        TimePeriod={"Start": start.isoformat(), "End": end.isoformat()},
        Granularity="MONTHLY",
        Metrics=["UnblendedCost"],
        GroupBy=[{"Type": "DIMENSION", "Key": "SERVICE"}],
    )

    months = []
    for bucket in resp.get("ResultsByTime", []):
        month = bucket["TimePeriod"]["Start"][:7]
        totals: dict[str, Decimal] = {}
        currency = "USD"
        for group in bucket.get("Groups", []):
            service = group["Keys"][0]
            metric = group["Metrics"]["UnblendedCost"]
            currency = metric["Unit"]
            totals[service] = totals.get(service, Decimal("0")) + Decimal(metric["Amount"])
        by_service = sorted(
            ({"service": s, "cost": float(c)} for s, c in totals.items()),
            key=lambda row: row["cost"],
            reverse=True,
        )
        months.append(
            {
                "month": month,
                "total_cost": float(sum(totals.values())),
                "currency": currency,
                "by_service": by_service,
            }
        )
    return months


def _monthly_row_to_dict(account: models.Account, row: models.BillingMonthlySnapshot, from_cache: bool) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "month": row.month,
        "fetched_at": row.fetched_at,
        "total_cost": float(row.total_cost),
        "currency": row.currency,
        "by_service": json.loads(row.by_service_json),
        "from_cache": from_cache,
    }


def get_or_refresh_monthly(db: Session, account: models.Account, force: bool = False) -> list[dict]:
    """Same daily-cache bound as get_or_refresh, keyed off the newest cached month
    row for this account rather than a single snapshot."""
    existing = db.query(models.BillingMonthlySnapshot).filter_by(account_id=account.id).all()
    now = datetime.now(timezone.utc)

    if not existing:
        stale = True
    else:
        newest_fetch = max(
            (r.fetched_at if r.fetched_at.tzinfo else r.fetched_at.replace(tzinfo=timezone.utc)) for r in existing
        )
        stale = (now - newest_fetch) > timedelta(hours=BILLING_REFRESH_HOURS)

    if not (force or stale):
        return [_monthly_row_to_dict(account, r, from_cache=True) for r in sorted(existing, key=lambda r: r.month)]

    months = _fetch_monthly_from_aws(account)
    by_month = {r.month: r for r in existing}
    rows = []
    for data in months:
        row = by_month.get(data["month"])
        if row is None:
            row = models.BillingMonthlySnapshot(account_id=account.id, month=data["month"])
            db.add(row)
        row.fetched_at = now
        row.total_cost = str(data["total_cost"])
        row.currency = data["currency"]
        row.by_service_json = json.dumps(data["by_service"])
        rows.append(row)
    db.commit()
    for row in rows:
        db.refresh(row)
    return [_monthly_row_to_dict(account, r, from_cache=False) for r in sorted(rows, key=lambda r: r.month)]


def monthly_summary(db: Session, account_id: int | None = None) -> list[dict]:
    """Cache-only — never calls Cost Explorer. Accounts with no cached monthly
    history yet are skipped — the background sync fills them."""
    query = db.query(models.BillingMonthlySnapshot)
    if account_id is not None:
        query = query.filter_by(account_id=account_id)
    results = []
    for row in query.order_by(models.BillingMonthlySnapshot.month).all():
        results.append(_monthly_row_to_dict(row.account, row, from_cache=True))
    return results


def _fetch_resource_costs_from_aws(account: models.Account, service: str) -> dict:
    """GetCostAndUsageWithResources — real per-resource-id cost, capped to the last 14
    days by AWS. Requires the account to have opted into resource-level data via its
    Billing console preferences; accounts that haven't return everything bucketed
    under "NoResourceId", which we surface as `available=False` rather than a wrong
    per-instance number. Costs $0.01/request, same as _fetch_from_aws."""
    client = _client(account)
    end = datetime.now(timezone.utc).date()
    start = end - timedelta(days=14)
    service_name = RESOURCE_SERVICE_FILTERS[service]

    totals: dict[str, Decimal] = {}
    currency = "USD"
    no_resource_id_cost = Decimal("0")
    error: str | None = None

    # No paginator config exists for this operation in botocore, so page manually.
    try:
        kwargs = {
            "TimePeriod": {"Start": start.isoformat(), "End": end.isoformat()},
            "Granularity": "DAILY",
            "Metrics": ["UnblendedCost"],
            "Filter": {"Dimensions": {"Key": "SERVICE", "Values": [service_name]}},
            "GroupBy": [{"Type": "DIMENSION", "Key": "RESOURCE_ID"}],
        }
        next_token = None
        while True:
            if next_token:
                kwargs["NextPageToken"] = next_token
            resp = client.get_cost_and_usage_with_resources(**kwargs)
            for bucket in resp.get("ResultsByTime", []):
                for group in bucket.get("Groups", []):
                    resource_id = group["Keys"][0]
                    metric = group["Metrics"]["UnblendedCost"]
                    currency = metric["Unit"]
                    amount = Decimal(metric["Amount"])
                    if resource_id in ("NoResourceId", ""):
                        no_resource_id_cost += amount
                    else:
                        totals[resource_id] = totals.get(resource_id, Decimal("0")) + amount
            next_token = resp.get("NextPageToken")
            if not next_token:
                break
    except ClientError as exc:
        error = exc.response.get("Error", {}).get("Message", str(exc))

    if error is not None:
        available = False
        note = f"AWS rejected the resource-level cost request: {error}"
    elif not totals and no_resource_id_cost > 0:
        available = False
        note = "Resource-level data isn't enabled for this account — enable it under Billing → Cost Management Preferences in the AWS console, then refresh again."
    else:
        available = True
        note = None

    return {
        "period_start": start.isoformat(),
        "period_end": end.isoformat(),
        "currency": currency,
        "available": available,
        "note": note,
        "by_resource": {rid: float(cost) for rid, cost in totals.items()},
    }


def _resource_row_to_dict(account: models.Account, row: models.ResourceBillingSnapshot, from_cache: bool) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "service": row.service,
        "fetched_at": row.fetched_at,
        "period_start": row.period_start,
        "period_end": row.period_end,
        "currency": row.currency,
        "available": row.available,
        "note": row.note,
        "by_resource": json.loads(row.by_resource_json),
        "from_cache": from_cache,
    }


def get_or_refresh_resource_costs(db: Session, account: models.Account, service: str, force: bool = False) -> dict:
    row = (
        db.query(models.ResourceBillingSnapshot)
        .filter_by(account_id=account.id, service=service)
        .first()
    )
    now = datetime.now(timezone.utc)

    if row is None:
        stale = True
    else:
        last_fetched = row.fetched_at if row.fetched_at.tzinfo else row.fetched_at.replace(tzinfo=timezone.utc)
        stale = (now - last_fetched) > timedelta(hours=BILLING_REFRESH_HOURS)

    if force or stale:
        data = _fetch_resource_costs_from_aws(account, service)
        if row is None:
            row = models.ResourceBillingSnapshot(account_id=account.id, service=service)
            db.add(row)
        row.fetched_at = now
        row.period_start = data["period_start"]
        row.period_end = data["period_end"]
        row.currency = data["currency"]
        row.available = data["available"]
        row.note = data["note"]
        row.by_resource_json = json.dumps(data["by_resource"])
        db.commit()
        db.refresh(row)
        return _resource_row_to_dict(account, row, from_cache=False)

    return _resource_row_to_dict(account, row, from_cache=True)


def resource_summary(db: Session) -> list[dict]:
    """Cache-only — every (account, service) pair that's been refreshed at least once,
    across every account. Never calls Cost Explorer."""
    results = []
    for row in db.query(models.ResourceBillingSnapshot).all():
        account = row.account
        results.append(_resource_row_to_dict(account, row, from_cache=True))
    return results


# --- background cache sync -----------------------------------------------------

_sync_lock = threading.Lock()
_sync = {"running": False, "pending": set(), "failed": {}, "last_completed_at": None}


def _is_stale(fetched_at: datetime | None, now: datetime) -> bool:
    if fetched_at is None:
        return True
    fetched_at = fetched_at if fetched_at.tzinfo else fetched_at.replace(tzinfo=timezone.utc)
    return (now - fetched_at) > timedelta(hours=BILLING_REFRESH_HOURS)


def _needs_sync(db: Session, account: models.Account, now: datetime) -> bool:
    failed = _sync["failed"].get(account.id)
    if failed and not _is_stale(failed["at"], now):
        return False  # don't hammer an account that just failed — retry next window
    snap = db.query(models.BillingSnapshot).filter_by(account_id=account.id).first()
    monthly = db.query(models.BillingMonthlySnapshot).filter_by(account_id=account.id).all()
    newest_monthly = max((r.fetched_at for r in monthly), default=None,
                         key=lambda d: d if d.tzinfo else d.replace(tzinfo=timezone.utc))
    return _is_stale(snap.fetched_at if snap else None, now) or _is_stale(newest_monthly, now)


def _sync_worker() -> None:
    db = SessionLocal()  # the worker's own session — never a request's
    try:
        while True:
            with _sync_lock:
                if not _sync["pending"]:
                    _sync["running"] = False
                    _sync["last_completed_at"] = datetime.now(timezone.utc)
                    return
                account_id = _sync["pending"].pop()
            account = db.query(models.Account).get(account_id)
            if account is None or account.credential is None:
                continue
            try:
                # force=False: each call only hits Cost Explorer if its own cache is
                # missing or stale, so re-queuing an up-to-date account costs nothing.
                get_or_refresh(db, account)
                get_or_refresh_monthly(db, account)
                _sync["failed"].pop(account_id, None)
            except Exception as exc:
                db.rollback()
                message = exc.response.get("Error", {}).get("Message") if isinstance(exc, ClientError) else None
                _sync["failed"][account_id] = {"message": message or str(exc), "at": datetime.now(timezone.utc)}
                log.warning("billing sync failed for account %s: %s", account_id, exc)
    finally:
        db.close()


def request_sync(account_ids: list[int] | None = None, clear_failures: bool = False) -> None:
    """Queue accounts for a cache fill (all stale/missing accounts when None). Safe to
    call from request handlers — returns immediately, work happens on a thread."""
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        accounts = db.query(models.Account).all() if account_ids is None else \
            db.query(models.Account).filter(models.Account.id.in_(account_ids)).all()
        if clear_failures:
            for a in accounts:
                _sync["failed"].pop(a.id, None)
        due = [a.id for a in accounts if _needs_sync(db, a, now)]
    with _sync_lock:
        _sync["pending"].update(due)
        if not _sync["pending"] or _sync["running"]:
            return
        _sync["running"] = True
    threading.Thread(target=_sync_worker, daemon=True, name="billing-sync").start()


def sync_status() -> dict:
    with _sync_lock:
        return {
            "running": _sync["running"],
            "pending_account_ids": sorted(_sync["pending"]),
            "failed": [{"account_id": k, "message": v["message"], "at": v["at"]} for k, v in _sync["failed"].items()],
            "last_completed_at": _sync["last_completed_at"],
            "auto_refresh": BILLING_AUTO_REFRESH,
        }


def start_auto_refresh() -> None:
    """Called once at app startup: fills any missing caches immediately, then checks
    hourly for anything older than BILLING_REFRESH_HOURS."""
    if not BILLING_AUTO_REFRESH:
        return

    def loop() -> None:
        while True:
            try:
                request_sync()
            except Exception:
                log.exception("billing auto-refresh check failed")
            time.sleep(SYNC_CHECK_SECONDS)

    threading.Thread(target=loop, daemon=True, name="billing-auto-refresh").start()
