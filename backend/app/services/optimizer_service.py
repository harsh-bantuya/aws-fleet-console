"""AWS's own free cost optimizers, across every account: Cost Optimization Hub and Compute
Optimizer. Turns them on/off per account and lists what they find.

* Cost Optimization Hub (global, us-east-1) is the better source when it's on: it gathers
  rightsizing, idle resources, Graviton, gp3, and Savings Plan/RI recommendations in one
  place, and reports a total with overlaps removed.
* Compute Optimizer (regional) is the fallback: idle resources plus EC2/EBS rightsizing.

Enrollment is the only write here. Both services need to create a service-linked role the
first time, so the account's key needs iam:CreateServiceLinkedRole for them. Neither has
findings straight away — Compute Optimizer needs ~30 hours of metrics, the Hub refreshes daily.

Findings take many calls (paged, per region), so they're cached for a few minutes and the
cache is dropped whenever an enrollment changes.
"""

import contextvars
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone

from botocore.exceptions import ClientError
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import account_fan_out, get_client

CACHE_TTL_SECONDS = 900
MAX_HUB_RECOMMENDATIONS = 1000  # per account
SERVICES = ("cost_optimization_hub", "compute_optimizer")

_ACTION_LABELS = {
    "Rightsize": "Rightsize", "Stop": "Stop", "Delete": "Delete", "Upgrade": "Upgrade",
    "PurchaseSavingsPlans": "Buy Savings Plans", "PurchaseReservedInstances": "Buy Reserved Instances",
    "MigrateToGraviton": "Move to Graviton", "ScaleIn": "Scale in",
}

_cache_lock = threading.Lock()
_cache: dict = {"at": 0.0, "generated_at": None, "accounts": None}


def _err(exc: Exception) -> str:
    if isinstance(exc, ClientError):
        e = exc.response.get("Error", {})
        return f"{e.get('Code')}: {e.get('Message')}"
    return str(exc)


def _savings(opportunity: dict | None) -> float | None:
    value = ((opportunity or {}).get("estimatedMonthlySavings") or {}).get("value")
    return round(float(value), 2) if value is not None else None


# --- enrollment -------------------------------------------------------------------------------


def _hub_status(account: models.Account) -> dict:
    try:
        hub = get_client(account, "us-east-1", "cost-optimization-hub")
        items = hub.list_enrollment_statuses().get("items", [])
        own = next((i for i in items if i.get("accountId") == account.aws_account_id), items[0] if items else None)
        # No item at all means the account has never been enrolled.
        return {"status": (own or {}).get("status", "Inactive"), "updated_at": (own or {}).get("lastUpdatedTimestamp"), "error": None}
    except Exception as exc:
        return {"status": "Unknown", "updated_at": None, "error": _err(exc)}


def _co_status(account: models.Account) -> dict:
    try:
        co = get_client(account, "us-east-1", "compute-optimizer")
        resp = co.get_enrollment_status()
        return {"status": resp.get("status", "Inactive"), "reason": resp.get("statusReason"),
                "updated_at": resp.get("lastUpdatedTimestamp"), "error": None}
    except Exception as exc:
        return {"status": "Unknown", "reason": None, "updated_at": None, "error": _err(exc)}


def _status_row(account: models.Account) -> list[dict]:
    return [{
        "account_id": account.id,
        "account_name": account.name,
        "aws_account_id": account.aws_account_id,
        "cost_optimization_hub": _hub_status(account),
        "compute_optimizer": _co_status(account),
    }]


def _status_error_row(account: models.Account, exc: Exception) -> dict:
    unknown = {"status": "Unknown", "updated_at": None, "error": _err(exc)}
    return {"account_id": account.id, "account_name": account.name, "aws_account_id": account.aws_account_id,
            "cost_optimization_hub": unknown, "compute_optimizer": {**unknown, "reason": None}}


def list_statuses(db: Session) -> list[dict]:
    rows = account_fan_out(db, _status_row, _status_error_row)
    return sorted(rows, key=lambda r: r["account_name"].lower())


def set_enrollment(account: models.Account, service: str, active: bool) -> dict:
    """Turns one optimizer on or off for one account; returns its new status (or the error)."""
    status = "Active" if active else "Inactive"
    try:
        if service == "cost_optimization_hub":
            get_client(account, "us-east-1", "cost-optimization-hub").update_enrollment_status(status=status)
            result = _hub_status(account)
        elif service == "compute_optimizer":
            get_client(account, "us-east-1", "compute-optimizer").update_enrollment_status(status=status)
            result = _co_status(account)
        else:
            raise ValueError(f"unknown service {service}")
    except ClientError as exc:
        return {"account_id": account.id, "account_name": account.name, "service": service, "ok": False, "error": _err(exc)}
    invalidate_cache()
    return {"account_id": account.id, "account_name": account.name, "service": service, "ok": True, **result}


# --- findings -------------------------------------------------------------------------------------


def _hub_findings(account: models.Account) -> tuple[list[dict], float | None]:
    hub = get_client(account, "us-east-1", "cost-optimization-hub")
    rows = []
    pages = hub.get_paginator("list_recommendations").paginate(
        orderBy={"dimension": "EstimatedMonthlySavings", "order": "Desc"},
        PaginationConfig={"MaxItems": MAX_HUB_RECOMMENDATIONS},
    )
    for page in pages:
        for r in page.get("items", []):
            rows.append({
                "source": "Cost Optimization Hub",
                "action": _ACTION_LABELS.get(r.get("actionType"), r.get("actionType")),
                "resource_type": r.get("currentResourceType"),
                "resource_id": r.get("resourceId"),
                "region": r.get("region"),
                "current": r.get("currentResourceSummary"),
                "recommended": r.get("recommendedResourceSummary"),
                "est_monthly_savings": r.get("estimatedMonthlySavings"),
                "savings_percent": r.get("estimatedSavingsPercentage"),
                "est_monthly_cost": r.get("estimatedMonthlyCost"),
                "effort": r.get("implementationEffort"),
                "restart_needed": r.get("restartNeeded"),
                "rollback_possible": r.get("rollbackPossible"),
                "refreshed_at": r.get("lastRefreshTimestamp"),
            })
    # The Hub's own total removes overlaps (e.g. rightsizing an instance a Savings Plan would also cover).
    try:
        deduped = hub.list_recommendation_summaries(groupBy="ActionType").get("estimatedTotalDedupedSavings")
    except ClientError:
        deduped = None
    return rows, deduped


def _co_region_findings(account: models.Account, region: str) -> list[dict]:
    co = get_client(account, region, "compute-optimizer")
    rows = []

    def pages(op: str, key: str):
        token = None
        while True:
            resp = getattr(co, op)(**({"nextToken": token} if token else {}))
            yield from resp.get(key, [])
            token = resp.get("nextToken")
            if not token:
                break

    try:
        for r in pages("get_idle_recommendations", "idleRecommendations"):
            rows.append({
                "source": "Compute Optimizer", "action": "Stop" if r.get("finding") == "Idle" else "Delete",
                "resource_type": r.get("resourceType"), "resource_id": r.get("resourceId"), "region": region,
                "current": r.get("findingDescription") or r.get("finding"), "recommended": None,
                "est_monthly_savings": _savings(r.get("savingsOpportunity")), "savings_percent": None, "est_monthly_cost": None,
                "effort": None, "restart_needed": None, "rollback_possible": None, "refreshed_at": r.get("lastRefreshTimestamp"),
            })
    except ClientError:
        pass  # idle recommendations aren't available in every region/account; the rest still count
    for r in pages("get_ec2_instance_recommendations", "instanceRecommendations"):
        if r.get("finding") == "Optimized":
            continue
        opt = (r.get("recommendationOptions") or [{}])[0]
        rows.append({
            "source": "Compute Optimizer", "action": "Rightsize", "resource_type": "Ec2Instance",
            "resource_id": r.get("instanceArn", "").rsplit("/", 1)[-1], "region": region,
            "current": f"{r.get('currentInstanceType')} ({(r.get('finding') or '').lower().replace('_', ' ')})",
            "recommended": opt.get("instanceType"), "est_monthly_savings": _savings(opt.get("savingsOpportunity")),
            "savings_percent": (opt.get("savingsOpportunity") or {}).get("savingsOpportunityPercentage"),
            "est_monthly_cost": None, "effort": None, "restart_needed": True, "rollback_possible": True,
            "refreshed_at": r.get("lastRefreshTimestamp"),
        })
    for r in pages("get_ebs_volume_recommendations", "volumeRecommendations"):
        if r.get("finding") == "Optimized":
            continue
        opt = (r.get("volumeRecommendationOptions") or [{}])[0]
        cur, rec = r.get("currentConfiguration") or {}, opt.get("configuration") or {}
        rows.append({
            "source": "Compute Optimizer", "action": "Rightsize", "resource_type": "EbsVolume",
            "resource_id": r.get("volumeArn", "").rsplit("/", 1)[-1], "region": region,
            "current": f"{cur.get('volumeType')} {cur.get('volumeSize')} GiB", "recommended": f"{rec.get('volumeType')} {rec.get('volumeSize')} GiB",
            "est_monthly_savings": _savings(opt.get("savingsOpportunity")),
            "savings_percent": (opt.get("savingsOpportunity") or {}).get("savingsOpportunityPercentage"),
            "est_monthly_cost": None, "effort": None, "restart_needed": False, "rollback_possible": True,
            "refreshed_at": r.get("lastRefreshTimestamp"),
        })
    return rows


def findings_for_account(account: models.Account) -> dict:
    """Findings from the Hub if it's on, else Compute Optimizer across enabled regions."""
    hub_status = _hub_status(account)["status"]
    if hub_status == "Active":
        rows, deduped = _hub_findings(account)
        return {"source": "Cost Optimization Hub", "rows": rows, "deduped_monthly_savings": deduped, "errors": []}
    if _co_status(account)["status"] != "Active":
        return {"source": None, "rows": [], "deduped_monthly_savings": None, "errors": []}
    rows, errors = [], []
    regions = [r.region_code for r in account.regions if r.enabled]
    with ThreadPoolExecutor(max_workers=min(5, max(1, len(regions)))) as pool:
        futures = {r: pool.submit(contextvars.copy_context().run, _co_region_findings, account, r) for r in regions}
        for region, future in futures.items():
            try:
                rows.extend(future.result())
            except Exception as exc:
                errors.append(f"{region}: {_err(exc)}")
    return {"source": "Compute Optimizer", "rows": rows, "deduped_monthly_savings": None, "errors": errors}


def _findings_row(account: models.Account) -> list[dict]:
    data = findings_for_account(account)
    return [{
        "account_id": account.id, "account_name": account.name, "source": data["source"],
        "deduped_monthly_savings": data["deduped_monthly_savings"], "errors": data["errors"],
        "findings": [{"account_id": account.id, "account_name": account.name, **r} for r in data["rows"]],
    }]


def _findings_error_row(account: models.Account, exc: Exception) -> dict:
    return {"account_id": account.id, "account_name": account.name, "source": None, "deduped_monthly_savings": None,
            "errors": [_err(exc)], "findings": []}


def invalidate_cache() -> None:
    with _cache_lock:
        _cache.update(at=0.0, generated_at=None, accounts=None)


def get_findings(db: Session, refresh: bool = False) -> dict:
    with _cache_lock:
        fresh = _cache["accounts"] is not None and time.time() - _cache["at"] < CACHE_TTL_SECONDS
        if fresh and not refresh:
            return {"generated_at": _cache["generated_at"], "from_cache": True, "accounts": _cache["accounts"]}
    accounts = sorted(account_fan_out(db, _findings_row, _findings_error_row), key=lambda a: a["account_name"].lower())
    generated_at = datetime.now(timezone.utc)
    with _cache_lock:
        _cache.update(at=time.time(), generated_at=generated_at, accounts=accounts)
    return {"generated_at": generated_at, "from_cache": False, "accounts": accounts}
