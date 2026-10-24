import contextvars
import csv
import io
import json
import os
import re
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from botocore.config import Config
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from .. import models
from ..audit_context import USER_AGENT_PREFIX
from ..aws_client import get_client

RETENTION_DAYS = int(os.getenv("AUDIT_RETENTION_DAYS", "400"))

# CloudTrail LookupEvents is free but throttled to 2 calls/sec per account per region,
# so cap how far back one cross-check pages.
_MAX_PAGES_PER_REGION = 10
# IAM, STS, and other global-service events are recorded in us-east-1 regardless of
# which region the call targeted.
_GLOBAL_EVENTS_REGION = "us-east-1"
_APP_UA = re.compile(re.escape(USER_AGENT_PREFIX) + r"/([0-9a-f]{16}) by/(\S+)")
_APP_SYSTEM_UA = f"{USER_AGENT_PREFIX}/system"


def _filtered(db: Session, *, username=None, account_id=None, action=None, outcome=None, q=None, since=None, until=None):
    query = db.query(models.AuditEvent)
    if username:
        query = query.filter(models.AuditEvent.username == username)
    if account_id is not None:
        query = query.filter(models.AuditEvent.account_id == account_id)
    if action:
        # "ec2" matches every ec2.* action; "ec2.stop_instance" matches just that one.
        query = query.filter(or_(models.AuditEvent.action == action, models.AuditEvent.action.like(f"{action}.%")))
    if outcome:
        query = query.filter(models.AuditEvent.outcome == outcome)
    if since:
        query = query.filter(models.AuditEvent.at >= since)
    if until:
        query = query.filter(models.AuditEvent.at <= until)
    if q:
        like = f"%{q}%"
        query = query.filter(or_(
            models.AuditEvent.resource.ilike(like),
            models.AuditEvent.path.ilike(like),
            models.AuditEvent.request_json.ilike(like),
            models.AuditEvent.error.ilike(like),
            models.AuditEvent.request_id == q,
            models.AuditEvent.ip.ilike(like),
            models.AuditEvent.account_name.ilike(like),
        ))
    return query


def list_events(db: Session, limit: int = 100, offset: int = 0, **filters) -> dict:
    query = _filtered(db, **filters)
    total = query.count()
    items = query.order_by(models.AuditEvent.at.desc(), models.AuditEvent.id.desc()).offset(offset).limit(limit).all()
    return {"total": total, "items": items}


def facets(db: Session) -> dict:
    """Values for the filter dropdowns, plus a last-24h summary for the page header."""
    day_ago = datetime.now(timezone.utc) - timedelta(days=1)
    recent = db.query(models.AuditEvent.outcome, func.count()).filter(models.AuditEvent.at >= day_ago).group_by(models.AuditEvent.outcome).all()
    recent_users = db.query(func.count(func.distinct(models.AuditEvent.username))).filter(models.AuditEvent.at >= day_ago).scalar()
    first = db.query(func.min(models.AuditEvent.at)).scalar()
    return {
        "usernames": sorted(u for (u,) in db.query(models.AuditEvent.username).distinct() if u),
        "actions": sorted(a for (a,) in db.query(models.AuditEvent.action).distinct()),
        "last_24h": {"by_outcome": dict(recent), "users": recent_users or 0},
        "recording_since": first,
        "retention_days": RETENTION_DAYS,
    }


def export_csv(db: Session, **filters) -> str:
    buf = io.StringIO()
    cols = ["at", "username", "role_name", "action", "outcome", "status_code", "account_name", "aws_account_id", "region",
            "resource", "method", "path", "request_json", "error", "ip", "user_agent", "duration_ms", "request_id"]
    writer = csv.writer(buf)
    writer.writerow(cols)
    for e in _filtered(db, **filters).order_by(models.AuditEvent.at.desc()).limit(50_000):
        writer.writerow([getattr(e, c) for c in cols])
    return buf.getvalue()


def prune(db: Session) -> int:
    cutoff = datetime.now(timezone.utc) - timedelta(days=RETENTION_DAYS)
    deleted = db.query(models.AuditEvent).filter(models.AuditEvent.at < cutoff).delete()
    db.commit()
    return deleted


# --- CloudTrail cross-check -------------------------------------------------------


def _lookup_region(account: models.Account, region: str, access_key_id: str, start: datetime, end: datetime) -> list[dict]:
    # Adaptive retries absorb LookupEvents' 2 TPS throttle instead of failing the region.
    client = get_client(account, region, "cloudtrail", Config(retries={"mode": "adaptive", "max_attempts": 8}))
    events: list[dict] = []
    pages = client.get_paginator("lookup_events").paginate(
        LookupAttributes=[{"AttributeKey": "AccessKeyId", "AttributeValue": access_key_id}],
        StartTime=start,
        EndTime=end,
        PaginationConfig={"MaxItems": _MAX_PAGES_PER_REGION * 50, "PageSize": 50},
    )
    for page in pages:
        for ev in page.get("Events", []):
            detail = json.loads(ev.get("CloudTrailEvent") or "{}")
            ua = detail.get("userAgent") or ""
            m = _APP_UA.search(ua)
            if m:
                origin, app_user, request_id = "app", m.group(2), m.group(1)
            elif _APP_SYSTEM_UA in ua:
                origin, app_user, request_id = "app_system", None, None
            else:
                origin, app_user, request_id = "outside", None, None
            events.append({
                "event_id": ev.get("EventId"),
                "at": ev.get("EventTime"),
                "event_name": ev.get("EventName"),
                "event_source": ev.get("EventSource"),
                "region": detail.get("awsRegion") or region,
                "read_only": str(detail.get("readOnly", ev.get("ReadOnly", ""))).lower() == "true",
                "source_ip": detail.get("sourceIPAddress"),
                "user_agent": ua[:400],
                "error_code": detail.get("errorCode"),
                "error_message": (detail.get("errorMessage") or "")[:500] or None,
                "resources": [r.get("ResourceName") for r in ev.get("Resources", []) if r.get("ResourceName")][:10],
                "origin": origin,
                "app_user": app_user,
                "request_id": request_id,
            })
    return events


def cloudtrail_crosscheck(db: Session, account: models.Account, hours: int) -> dict:
    """Every CloudTrail event made with this account's stored access key in the window,
    each marked as made through this app (and by whom) or from somewhere else entirely."""
    _ = account.credential, account.regions  # load before the worker threads (see aws_client)
    access_key_id = account.credential.access_key_id
    end = datetime.now(timezone.utc)
    start = end - timedelta(hours=hours)
    regions = sorted({r.region_code for r in account.regions if r.enabled} | {_GLOBAL_EVENTS_REGION})

    events: list[dict] = []
    errors: list[dict] = []
    truncated = False
    with ThreadPoolExecutor(max_workers=min(4, len(regions))) as pool:
        futures = {
            region: pool.submit(contextvars.copy_context().run, _lookup_region, account, region, access_key_id, start, end)
            for region in regions
        }
        for region, future in futures.items():
            try:
                found = future.result()
                truncated = truncated or len(found) >= _MAX_PAGES_PER_REGION * 50
                events.extend(found)
            except Exception as exc:
                errors.append({"region": region, "message": str(exc)})

    # The same global event can surface from more than one region's history.
    unique = list({e["event_id"]: e for e in events}.values())
    unique.sort(key=lambda e: e["at"] or end, reverse=True)

    outside = [e for e in unique if e["origin"] == "outside"]
    first_recorded = db.query(func.min(models.AuditEvent.at)).scalar()
    return {
        "account_id": account.id,
        "account_name": account.name,
        "aws_account_id": account.aws_account_id,
        "access_key_id": access_key_id,
        "start": start,
        "end": end,
        "regions": regions,
        "errors": errors,
        "truncated": truncated,
        "attribution_since": first_recorded,
        "summary": {
            "total": len(unique),
            "via_app": sum(1 for e in unique if e["origin"] == "app"),
            "via_app_system": sum(1 for e in unique if e["origin"] == "app_system"),
            "outside": len(outside),
            "outside_writes": sum(1 for e in outside if not e["read_only"]),
            "by_app_user": dict(Counter(e["app_user"] for e in unique if e["app_user"])),
            "outside_sources": [
                {"source_ip": ip, "user_agent": ua, "count": n}
                for (ip, ua), n in Counter((e["source_ip"], e["user_agent"][:120]) for e in outside).most_common(10)
            ],
        },
        "events": unique[:1000],
    }
