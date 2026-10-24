"""Read-only tools the cost agent (services/cost_agent.py) calls to investigate spend.

Nothing in here changes anything in AWS — every call is a List/Describe/Get. Two kinds of
call cost money and are capped per run by the agent loop: Cost Explorer queries ($0.01
each) and CloudWatch GetMetricData (fractions of a cent). Everything else is free or
reads data this app already cached.

Each tool returns a JSON-serialisable dict. Results are kept compact (top rows by cost,
with totals for what was cut) because every byte goes back into the model's context.
"""

import contextvars
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from typing import Callable

from botocore.exceptions import ClientError
from sqlalchemy.orm import Session

from .. import aws_service, models
from ..aws_client import enabled_region_jobs, get_client
from . import billing_service, ecs_service, eks_service, optimizer_service, rds_service, s3_service, snapshot_service, topology_service

MAX_ROWS = 60
MAX_RESULT_CHARS = 40_000

# Approximate us-east-1 list prices, used only to rank and size findings. The agent is
# told these are estimates; Cost Explorer is the source of truth for actual spend.
EBS_GB_MONTH = {"gp2": 0.10, "gp3": 0.08, "io1": 0.125, "io2": 0.125, "st1": 0.045, "sc1": 0.015, "standard": 0.05}
EBS_PIOPS_MONTH = 0.065  # io1/io2 per provisioned IOPS
GP3_EXTRA_IOPS_MONTH = 0.005  # per IOPS above the free 3000
GP3_EXTRA_THROUGHPUT_MONTH = 0.04  # per MB/s above the free 125
SNAPSHOT_GB_MONTH = 0.05
PUBLIC_IPV4_MONTH = 3.65  # every public IPv4 address, in use or not, since Feb 2024
NAT_GATEWAY_MONTH = 32.85  # hourly charge only; data processing is $0.045/GB on top
LB_MONTH = {"application": 16.43, "network": 16.43, "gateway": 9.13, "classic": 18.25}
LOG_STORAGE_GB_MONTH = 0.03


class ToolError(Exception):
    """A failure the model should see and work around (bad id, missing permission…)."""


class RunBudget:
    """Per-run counters for the calls that cost money."""

    def __init__(self, max_cost_explorer_calls: int):
        self.max_cost_explorer_calls = max_cost_explorer_calls
        self.cost_explorer_calls = 0

    def charge_cost_explorer(self) -> None:
        if self.cost_explorer_calls >= self.max_cost_explorer_calls:
            raise ToolError(
                f"Cost Explorer budget for this run is used up ({self.max_cost_explorer_calls} calls at $0.01). "
                "Work with the data already gathered."
            )
        self.cost_explorer_calls += 1


# --- helpers ---------------------------------------------------------------------------


def _account(db: Session, account_id: int) -> models.Account:
    account = db.get(models.Account, account_id)
    if account is None or account.credential is None:
        raise ToolError(f"No account with id {account_id}. Use the ids from get_spend_overview.")
    _ = account.regions  # load before any worker thread touches it (Session isn't thread-safe)
    return account


def _regional(db: Session, account_id: int | None, worker: Callable[[models.Account, str], list[dict]]) -> tuple[list[dict], list[str]]:
    """Run worker over every enabled (account, region), optionally one account only."""
    jobs = [(a, r) for a, r in enabled_region_jobs(db) if account_id is None or a.id == account_id]
    if account_id is not None and not jobs:
        _account(db, account_id)  # raises a clear error for a bad id
    rows: list[dict] = []
    errors: list[str] = []
    with ThreadPoolExecutor(max_workers=min(10, max(1, len(jobs)))) as pool:
        futures = {pool.submit(contextvars.copy_context().run, worker, a, r): (a, r) for a, r in jobs}
        for future, (a, r) in futures.items():
            try:
                rows.extend(future.result())
            except Exception as exc:  # one unreachable region shouldn't hide the rest
                errors.append(f"{a.name} {r}: {_err(exc)}")
    return rows, errors


def _err(exc: Exception) -> str:
    if isinstance(exc, ClientError):
        e = exc.response.get("Error", {})
        return f"{e.get('Code')}: {e.get('Message')}"
    return str(exc)


def _tag(tags: list[dict] | None, key: str) -> str | None:
    return next((t["Value"] for t in tags or [] if t.get("Key") == key), None)


def _age_days(when) -> int | None:
    if not when:
        return None
    if isinstance(when, str):
        when = datetime.fromisoformat(when.replace("Z", "+00:00"))
    if when.tzinfo is None:
        when = when.replace(tzinfo=timezone.utc)
    return (datetime.now(timezone.utc) - when).days


def _ranked(rows: list[dict], cost_key: str | None, offset: int, note: str | None = None, errors: list[str] | None = None) -> dict:
    if cost_key:
        rows.sort(key=lambda r: r.get(cost_key) or 0, reverse=True)
    page = rows[offset:offset + MAX_ROWS]
    out: dict = {"total_rows": len(rows), "offset": offset, "rows": page}
    if cost_key:
        out["total_est_monthly_cost"] = round(sum(r.get(cost_key) or 0 for r in rows), 2)
    if len(rows) > offset + MAX_ROWS:
        out["more"] = f"{len(rows) - offset - MAX_ROWS} more rows — call again with offset={offset + MAX_ROWS}"
    if note:
        out["note"] = note
    if errors:
        out["errors"] = errors[:20]
    return out


def compact(result: dict) -> str:
    """Serialise a tool result, trimming row lists until it fits the per-result budget."""
    text = json.dumps(result, default=str, separators=(",", ":"))
    while len(text) > MAX_RESULT_CHARS and isinstance(result.get("rows"), list) and len(result["rows"]) > 5:
        result["rows"] = result["rows"][: len(result["rows"]) // 2]
        result["more"] = "result trimmed to fit — narrow the query (account_id, service) or page with offset"
        text = json.dumps(result, default=str, separators=(",", ":"))
    return text[:MAX_RESULT_CHARS]


# --- spend (cached, free) ------------------------------------------------------------------


def get_spend_overview(db: Session) -> dict:
    accounts = db.query(models.Account).all()
    monthly = billing_service.monthly_summary(db)
    recent = {r["account_id"]: r for r in billing_service.summary(db)}
    months = sorted({m["month"] for m in monthly})[-6:]
    out_accounts = []
    for a in accounts:
        r = recent.get(a.id)
        out_accounts.append({
            "account_id": a.id,
            "name": a.name,
            "aws_account_id": a.aws_account_id,
            "regions": [x.region_code for x in a.regions if x.enabled],
            "last_30_days": round(r["total_cost"], 2) if r else None,
            "last_30_days_top_services": [{"service": s["service"], "cost": round(s["cost"], 2)} for s in (r["by_service"][:8] if r else [])],
            "by_month": {m["month"]: round(m["total_cost"], 2) for m in monthly if m["account_id"] == a.id and m["month"] in months},
        })
    estate_by_month = {mo: round(sum(m["total_cost"] for m in monthly if m["month"] == mo), 2) for mo in months}
    return {
        "currency": "USD",
        "note": "Cached Cost Explorer data (unblended cost). The current month is partial. Accounts without data haven't synced yet.",
        "estate_total_by_month": estate_by_month,
        "estate_last_30_days": round(sum(a["last_30_days"] or 0 for a in out_accounts), 2),
        "accounts": sorted(out_accounts, key=lambda a: a["last_30_days"] or 0, reverse=True),
    }


def get_service_spend(db: Session, account_id: int | None, months: int) -> dict:
    """Spend per service per month (cached), with the change over the window."""
    monthly = billing_service.monthly_summary(db, account_id)
    keep = sorted({m["month"] for m in monthly})[-max(2, min(months, 12)):]
    table: dict[str, dict[str, float]] = {}
    for m in monthly:
        if m["month"] not in keep:
            continue
        for s in m["by_service"]:
            table.setdefault(s["service"], {}).setdefault(m["month"], 0.0)
            table[s["service"]][m["month"]] += s["cost"]
    rows = []
    for service, by_month in table.items():
        series = [round(by_month.get(mo, 0.0), 2) for mo in keep]
        complete = series[:-1] if len(series) > 1 else series  # last month is partial
        rows.append({
            "service": service,
            "by_month": dict(zip(keep, series)),
            "last_complete_month": complete[-1] if complete else 0,
            "change_vs_previous_month": round(complete[-1] - complete[-2], 2) if len(complete) >= 2 else None,
        })
    rows.sort(key=lambda r: r["last_complete_month"], reverse=True)
    return {"scope": "all accounts" if account_id is None else f"account {account_id}", "months": keep,
            "note": f"The last month ({keep[-1] if keep else '-'}) is partial.", "rows": rows[:MAX_ROWS]}


# --- Cost Explorer (billed $0.01/call) -----------------------------------------------------


def query_cost_explorer(db: Session, budget: RunBudget, account_id: int, group_by: str, service: str | None, days: int) -> dict:
    account = _account(db, account_id)
    budget.charge_cost_explorer()
    ce = get_client(account, "us-east-1", "ce")
    end = date.today()
    start = end - timedelta(days=max(7, min(days, 365)))
    kwargs = {
        "TimePeriod": {"Start": start.isoformat(), "End": end.isoformat()},
        "Granularity": "MONTHLY",
        "Metrics": ["UnblendedCost", "UsageQuantity"],
        "GroupBy": [{"Type": "DIMENSION", "Key": group_by}],
    }
    if service:
        kwargs["Filter"] = {"Dimensions": {"Key": "SERVICE", "Values": [service]}}
    try:
        resp = ce.get_cost_and_usage(**kwargs)
    except ClientError as exc:
        raise ToolError(_err(exc))
    totals: dict[str, dict] = {}
    for bucket in resp.get("ResultsByTime", []):
        for g in bucket.get("Groups", []):
            key = g["Keys"][0]
            t = totals.setdefault(key, {"cost": Decimal("0"), "usage": Decimal("0"), "unit": g["Metrics"]["UsageQuantity"].get("Unit")})
            t["cost"] += Decimal(g["Metrics"]["UnblendedCost"]["Amount"])
            t["usage"] += Decimal(g["Metrics"]["UsageQuantity"]["Amount"])
    period_days = (end - start).days
    rows = [{
        group_by.lower(): k,
        "cost": round(float(v["cost"]), 2),
        "est_per_30_days": round(float(v["cost"]) * 30 / period_days, 2),
        "usage": round(float(v["usage"]), 2),
        "usage_unit": v["unit"],
    } for k, v in totals.items() if abs(v["cost"]) >= Decimal("0.01")]
    rows.sort(key=lambda r: r["cost"], reverse=True)
    return {
        "account": account.name, "period": f"{start} to {end} ({period_days} days)", "group_by": group_by,
        "service_filter": service, "total": round(sum(r["cost"] for r in rows), 2), "rows": rows[:40],
        "cut": max(0, len(rows) - 40),
    }


_SP_TYPES = {"compute_savings_plan": "COMPUTE_SP", "ec2_instance_savings_plan": "EC2_INSTANCE_SP", "sagemaker_savings_plan": "SAGEMAKER_SP"}
_RI_SERVICES = {
    "rds_reserved_instances": "Amazon Relational Database Service",
    "elasticache_reserved_nodes": "Amazon ElastiCache",
    "opensearch_reserved_instances": "Amazon OpenSearch Service",
    "redshift_reserved_nodes": "Amazon Redshift",
    "ec2_reserved_instances": "Amazon Elastic Compute Cloud - Compute",
}


def get_commitment_recommendation(db: Session, budget: RunBudget, account_id: int, kind: str, term: str, payment: str) -> dict:
    """AWS's own Savings Plan / Reserved Instance purchase recommendation for an account."""
    account = _account(db, account_id)
    budget.charge_cost_explorer()
    ce = get_client(account, "us-east-1", "ce")
    term_v = "ONE_YEAR" if term == "1_year" else "THREE_YEARS"
    pay_v = {"no_upfront": "NO_UPFRONT", "partial_upfront": "PARTIAL_UPFRONT", "all_upfront": "ALL_UPFRONT"}[payment]
    try:
        if kind in _SP_TYPES:
            resp = ce.get_savings_plans_purchase_recommendation(
                SavingsPlansType=_SP_TYPES[kind], TermInYears=term_v, PaymentOption=pay_v,
                LookbackPeriodInDays="THIRTY_DAYS", AccountScope="LINKED",
            )
            rec = resp.get("SavingsPlansPurchaseRecommendation") or {}
            summary = rec.get("SavingsPlansPurchaseRecommendationSummary") or {}
            return {
                "account": account.name, "kind": kind, "term": term, "payment": payment,
                "hourly_commitment": summary.get("HourlyCommitmentToPurchase"),
                "estimated_monthly_savings": summary.get("EstimatedMonthlySavingsAmount"),
                "estimated_savings_percent": summary.get("EstimatedSavingsPercentage"),
                "current_on_demand_spend_monthly": summary.get("CurrentOnDemandSpend"),
                "estimated_utilization_percent": summary.get("EstimatedAverageUtilization"),
                "note": "Empty fields mean AWS sees nothing worth committing to. In an AWS Organization, commitments are often bought in the payer account and shared.",
            }
        resp = ce.get_reservation_purchase_recommendation(
            Service=_RI_SERVICES[kind], TermInYears=term_v, PaymentOption=pay_v,
            LookbackPeriodInDays="THIRTY_DAYS", AccountScope="LINKED",
        )
    except ClientError as exc:
        raise ToolError(_err(exc))
    out = {"account": account.name, "kind": kind, "term": term, "payment": payment, "recommendations": []}
    for rec in resp.get("Recommendations", []):
        out["total_estimated_monthly_savings"] = (rec.get("RecommendationSummary") or {}).get("TotalEstimatedMonthlySavingsAmount")
        for d in rec.get("RecommendationDetails", [])[:15]:
            details = d.get("InstanceDetails") or {}
            inner = next(iter(details.values()), {}) if details else {}
            out["recommendations"].append({
                "instance": {k: inner.get(k) for k in ("InstanceType", "NodeType", "DatabaseEngine", "Region", "DeploymentOption") if inner.get(k)},
                "count": d.get("RecommendedNumberOfInstancesToPurchase"),
                "estimated_monthly_savings": d.get("EstimatedMonthlySavingsAmount"),
                "upfront_cost": d.get("UpfrontCost"),
                "break_even_months": d.get("EstimatedBreakEvenInMonths"),
            })
    return out


# --- AWS-native optimizer recommendations (free) -------------------------------------------


def get_aws_optimizer_recommendations(db: Session, account_id: int) -> dict:
    """Cost Optimization Hub findings (preferred — every recommendation type, with a total that
    removes overlaps), falling back to Compute Optimizer. Shared with the AWS Optimizers page."""
    account = _account(db, account_id)
    data = optimizer_service.findings_for_account(account)
    if data["source"] is None:
        raise ToolError(
            f"Neither Cost Optimization Hub nor Compute Optimizer is turned on for {account.name}. Both are free; "
            "turning them on (AWS Optimizers page) is itself worth recommending."
        )
    rows = [{k: r[k] for k in ("action", "resource_type", "resource_id", "region", "current", "recommended",
                               "est_monthly_savings", "savings_percent", "effort", "restart_needed")} for r in data["rows"]]
    out = _ranked(rows, "est_monthly_savings", 0, note=f"{data['source']} for {account.name}", errors=data["errors"])
    if data["deduped_monthly_savings"] is not None:
        out["deduplicated_total_monthly_savings"] = data["deduped_monthly_savings"]
        out["note"] += " — use deduplicated_total_monthly_savings, not the row sum, as the overall figure (rows overlap)."
    return out


# --- inventory (free) ----------------------------------------------------------------------


def _ec2_instances(a: models.Account, region: str) -> list[dict]:
    return [{
        "account": r["account_name"], "account_id": r["account_id"], "region": region, "id": r["instance_id"], "name": r["name"],
        "type": r["instance_type"], "state": r["state"], "est_monthly": r["estimated_monthly_cost"],
    } for r in aws_service.list_instances_for(a, region)]


def _ebs_volumes(a: models.Account, region: str) -> list[dict]:
    ec2 = get_client(a, region, "ec2")
    rows = []
    for page in ec2.get_paginator("describe_volumes").paginate():
        for v in page["Volumes"]:
            vtype, size = v["VolumeType"], v["Size"]
            cost = size * EBS_GB_MONTH.get(vtype, 0.10)
            if vtype in ("io1", "io2"):
                cost += (v.get("Iops") or 0) * EBS_PIOPS_MONTH
            if vtype == "gp3":
                cost += max(0, (v.get("Iops") or 3000) - 3000) * GP3_EXTRA_IOPS_MONTH
                cost += max(0, (v.get("Throughput") or 125) - 125) * GP3_EXTRA_THROUGHPUT_MONTH
            attached = [x["InstanceId"] for x in v.get("Attachments", [])]
            rows.append({
                "account": a.name, "account_id": a.id, "region": region, "id": v["VolumeId"], "name": _tag(v.get("Tags"), "Name"),
                "type": vtype, "size_gb": size, "iops": v.get("Iops"), "state": v["State"],
                "attached_to": attached, "age_days": _age_days(v.get("CreateTime")), "est_monthly": round(cost, 2),
            })
    return rows


def _ebs_snapshots(a: models.Account, region: str) -> list[dict]:
    return [{
        "account": s["account_name"], "account_id": s["account_id"], "region": region, "id": s["snapshot_id"],
        "volume": s["volume_id"], "size_gb": s["volume_size"], "age_days": _age_days(s["start_time"]),
        "description": (s["description"] or "")[:80],
        "est_monthly_upper_bound": round((s["volume_size"] or 0) * SNAPSHOT_GB_MONTH, 2),
    } for s in snapshot_service.list_snapshots_for(a, region)]


def _public_ips(a: models.Account, region: str) -> list[dict]:
    ec2 = get_client(a, region, "ec2")
    return [{
        "account": a.name, "account_id": a.id, "region": region, "ip": addr.get("PublicIp"), "allocation_id": addr.get("AllocationId"),
        "associated_with": addr.get("InstanceId") or addr.get("NetworkInterfaceId"), "est_monthly": PUBLIC_IPV4_MONTH,
    } for addr in ec2.describe_addresses().get("Addresses", [])]


def _nat_gateways(a: models.Account, region: str) -> list[dict]:
    ec2 = get_client(a, region, "ec2")
    rows = []
    for page in ec2.get_paginator("describe_nat_gateways").paginate(Filter=[{"Name": "state", "Values": ["available", "pending"]}]):
        for n in page["NatGateways"]:
            rows.append({
                "account": a.name, "account_id": a.id, "region": region, "id": n["NatGatewayId"], "name": _tag(n.get("Tags"), "Name"),
                "vpc": n.get("VpcId"), "subnet": n.get("SubnetId"), "connectivity": n.get("ConnectivityType"),
                "age_days": _age_days(n.get("CreateTime")), "est_monthly_hourly_charge_only": NAT_GATEWAY_MONTH,
            })
    return rows


def _rds_instances(a: models.Account, region: str) -> list[dict]:
    return [{
        "account": r["account_name"], "account_id": r["account_id"], "region": region, "id": r["db_instance_identifier"],
        "engine": r["engine"], "class": r["instance_class"], "status": r["status"], "storage_gb": r["allocated_storage"],
        "multi_az": r["multi_az"], "replica_of": r["source_db_instance_identifier"], "est_monthly": r["estimated_monthly_cost"],
    } for r in rds_service.list_instances_for(a, region)]


def _log_groups(a: models.Account, region: str) -> list[dict]:
    logs = get_client(a, region, "logs")
    rows = []
    for page in logs.get_paginator("describe_log_groups").paginate():
        for g in page["logGroups"]:
            gb = (g.get("storedBytes") or 0) / 1024 ** 3
            rows.append({
                "account": a.name, "account_id": a.id, "region": region, "name": g["logGroupName"],
                "stored_gb": round(gb, 2), "retention_days": g.get("retentionInDays") or "never expires",
                "est_monthly_storage": round(gb * LOG_STORAGE_GB_MONTH, 2),
            })
    return rows


def _elasticache(a: models.Account, region: str) -> list[dict]:
    ec = get_client(a, region, "elasticache")
    rows = []
    for page in ec.get_paginator("describe_cache_clusters").paginate():
        for c in page["CacheClusters"]:
            rows.append({
                "account": a.name, "account_id": a.id, "region": region, "id": c["CacheClusterId"], "engine": c.get("Engine"),
                "node_type": c.get("CacheNodeType"), "nodes": c.get("NumCacheNodes"), "status": c.get("CacheClusterStatus"),
                "replication_group": c.get("ReplicationGroupId"), "age_days": _age_days(c.get("CacheClusterCreateTime")),
            })
    return rows


def _ecs_services(a: models.Account, region: str) -> list[dict]:
    return [{
        "account": s["account_name"], "account_id": s["account_id"], "region": region, "cluster": s["cluster_name"],
        "service": s["service_name"], "desired": s["desired_count"], "running": s["running_count"], "launch_type": s["launch_type"],
        "task_definition": s["task_definition"], "has_load_balancer": bool(s["target_group_arns"]),
    } for s in ecs_service.list_services_for(a, region)]


def _eks(a: models.Account, region: str) -> list[dict]:
    rows = [{
        "account": c["account_name"], "account_id": c["account_id"], "region": region, "kind": "cluster", "id": c["cluster_name"],
        "version": c["version"], "status": c["status"], "nodegroups": c["nodegroup_names"],
        "note": "Control plane costs $73/month per cluster ($438 on extended-support versions).",
    } for c in eks_service.list_clusters_for(a, region)]
    rows += [{
        "account": n["account_name"], "account_id": n["account_id"], "region": region, "kind": "nodegroup",
        "id": f"{n['cluster_name']}/{n['nodegroup_name']}", "instance_types": n["instance_types"], "capacity": n["capacity_type"],
        "desired": n["desired_size"], "min": n["min_size"], "max": n["max_size"],
    } for n in eks_service.list_nodegroups_for(a, region)]
    return rows


_REGIONAL = {
    "ec2_instances": (_ec2_instances, "est_monthly"),
    "ebs_volumes": (_ebs_volumes, "est_monthly"),
    "ebs_snapshots": (_ebs_snapshots, "est_monthly_upper_bound"),
    "public_ips": (_public_ips, None),
    "nat_gateways": (_nat_gateways, None),
    "rds_instances": (_rds_instances, "est_monthly"),
    "log_groups": (_log_groups, "est_monthly_storage"),
    "elasticache_clusters": (_elasticache, None),
    "ecs_services": (_ecs_services, None),
    "eks": (_eks, None),
}
RESOURCE_TYPES = [*_REGIONAL, "load_balancers", "s3_buckets"]


def list_resources(db: Session, resource_type: str, account_id: int | None, offset: int) -> dict:
    if account_id is not None:
        _account(db, account_id)
    if resource_type in _REGIONAL:
        worker, cost_key = _REGIONAL[resource_type]
        rows, errors = _regional(db, account_id, worker)
        rows = [r for r in rows if not any(v == "ERROR" for v in r.values() if isinstance(v, str))]
        note = None
        if resource_type == "ebs_snapshots":
            note = "Snapshot cost is an upper bound (snapshots are incremental). Check for snapshots of deleted volumes and very old ones."
        if resource_type == "public_ips":
            unassociated = sum(1 for r in rows if not r["associated_with"])
            note = f"{unassociated} unassociated Elastic IPs. Every public IPv4 costs ~$3.65/month, in use or not."
        if resource_type == "ec2_instances":
            note = "est_monthly is an on-demand list-price estimate for running instances; stopped instances still pay for their EBS volumes."
        return _ranked(rows, cost_key, offset, note=note, errors=errors)

    if resource_type == "s3_buckets":
        data = s3_service.get_buckets(db)
        rows = [{
            "account": b["account_name"], "account_id": b["account_id"], "bucket": b["name"], "region": b["region"],
            "size_gb": round((b["size_bytes"] or 0) / 1024 ** 3, 1), "objects": b["object_count"],
            "est_monthly_storage": b["est_monthly_storage_cost"], "versioning": b["versioning"],
            "lifecycle_rules": b["lifecycle_rules"],
            "storage_classes_gb": {k: round(v / 1024 ** 3, 1) for k, v in b["storage_by_class"].items()},
        } for b in data["buckets"] if b["name"] != "ERROR" and (account_id is None or b["account_id"] == account_id)]
        return _ranked(rows, "est_monthly_storage", offset, note="Storage only — requests and transfer aren't included. Size metrics lag ~1 day.")

    if resource_type == "load_balancers":
        topo = topology_service.get_topology(db)
        rows = []
        for region in topo["regions"]:
            if account_id is not None and region["account_id"] != account_id:
                continue
            nodes = {n["id"]: n for n in region["nodes"]}
            for n in region["nodes"]:
                if n["kind"] != "load_balancer":
                    continue
                tgs = [e["target"] for e in region["edges"] if e["source"] == n["id"]]
                targets = [e for e in region["edges"] if e["source"] in tgs]
                lb_type = "application" if n["sublabel"].startswith("ALB") else "network" if n["sublabel"].startswith("NLB") else "gateway"
                rows.append({
                    "account": region["account_name"], "account_id": region["account_id"], "region": region["region"],
                    "name": n["label"], "type": n["sublabel"], "target_groups": [nodes[t]["label"] for t in tgs if t in nodes],
                    "registered_targets": len(targets), "target_groups_detail": [nodes[t]["sublabel"] for t in tgs if t in nodes],
                    "est_monthly_base": LB_MONTH.get(lb_type),
                })
        return _ranked(rows, "est_monthly_base", offset, note="Base hourly charge only; LCU/data charges come on top. 0 registered targets usually means idle.")

    raise ToolError(f"Unknown resource_type {resource_type}. Choose one of {RESOURCE_TYPES}.")


# --- utilization (CloudWatch) ----------------------------------------------------------------

_METRICS = {
    "ec2": ("AWS/EC2", "InstanceId", [("CPUUtilization", "Average"), ("CPUUtilization", "Maximum"), ("NetworkOut", "Sum")]),
    "rds": ("AWS/RDS", "DBInstanceIdentifier", [("CPUUtilization", "Average"), ("CPUUtilization", "Maximum"), ("DatabaseConnections", "Maximum")]),
    "nat_gateway": ("AWS/NATGateway", "NatGatewayId", [("BytesOutToDestination", "Sum"), ("ActiveConnectionCount", "Maximum")]),
}


def get_utilization(db: Session, account_id: int, region: str, resource_type: str, resource_ids: list[str], days: int) -> dict:
    account = _account(db, account_id)
    if region not in [r.region_code for r in account.regions]:
        raise ToolError(f"{account.name} has no enabled region {region}.")
    namespace, dim, metrics = _METRICS[resource_type]
    ids = resource_ids[:50]
    cw = get_client(account, region, "cloudwatch")
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=max(1, min(days, 63)))
    queries, keys = [], []
    for i, rid in enumerate(ids):
        for j, (metric, stat) in enumerate(metrics):
            queries.append({
                "Id": f"q{i}_{j}",
                "MetricStat": {"Metric": {"Namespace": namespace, "MetricName": metric, "Dimensions": [{"Name": dim, "Value": rid}]},
                               "Period": 3600, "Stat": stat},
            })
            keys.append((rid, metric, stat))
    results: dict[str, dict] = {rid: {} for rid in ids}
    try:
        for k in range(0, len(queries), 500):
            batch = queries[k:k + 500]
            for page in cw.get_paginator("get_metric_data").paginate(MetricDataQueries=batch, StartTime=start, EndTime=end):
                for res in page["MetricDataResults"]:
                    i, j = (int(x) for x in res["Id"][1:].split("_"))
                    rid, metric, stat = keys[i * len(metrics) + j]
                    vals = sorted(res["Values"])
                    if not vals:
                        continue
                    label = f"{metric}_{stat.lower()}"
                    if stat == "Average":
                        results[rid][label] = round(sum(vals) / len(vals), 2)
                        results[rid][f"{metric}_p95_hourly"] = round(vals[int(len(vals) * 0.95) - 1 if len(vals) > 1 else 0], 2)
                    elif stat == "Maximum":
                        results[rid][label] = round(vals[-1], 2)
                    else:  # Sum -> per day
                        results[rid][f"{metric}_per_day_gb"] = round(sum(vals) / max(1, days) / 1024 ** 3, 3)
    except ClientError as exc:
        raise ToolError(_err(exc))
    rows = [{"id": rid, **(m or {"no_data": "no datapoints — stopped, deleted, or no traffic"})} for rid, m in results.items()]
    return {"account": account.name, "region": region, "resource_type": resource_type, "days": days, "rows": rows,
            "note": "Hourly datapoints. CPU in percent; NAT bytes are data processed (billed $0.045/GB)."}


# --- memory (free) -------------------------------------------------------------------------


def save_note(db: Session, topic: str, note: str) -> dict:
    topic = topic.strip()[:120]
    row = db.query(models.CostAgentNote).filter_by(topic=topic).first()
    if row and row.source.startswith("team"):
        # The team's word outranks the agent's: never overwrite a human-written note.
        return {"saved": False, "reason": "A team-written note already exists for this topic; save under a different topic."}
    if row is None:
        row = models.CostAgentNote(topic=topic, source="agent")
        db.add(row)
    row.content = note.strip()[:2000]
    row.source = "agent"
    row.updated_at = datetime.now(timezone.utc)
    db.commit()
    return {"saved": True, "topic": topic}


def delete_note(db: Session, topic: str) -> dict:
    row = db.query(models.CostAgentNote).filter_by(topic=topic.strip()).first()
    if row is None:
        return {"deleted": False, "reason": "no such topic"}
    if row.source.startswith("team"):
        return {"deleted": False, "reason": "team-written notes can only be removed by the team"}
    db.delete(row)
    db.commit()
    return {"deleted": True}


# --- tool definitions sent to the model ------------------------------------------------------
# strict: true makes the API guarantee inputs match these schemas, so the handlers can trust
# them. Optional arguments are nullable rather than omitted (strict mode needs every key).

_ACCOUNT = {"type": "integer", "description": "The app's account id (from get_spend_overview), not the 12-digit AWS id."}
_ACCOUNT_OR_ALL = {"anyOf": [{"type": "integer"}, {"type": "null"}], "description": "The app's account id, or null for every account."}


def _tool(name: str, description: str, properties: dict) -> dict:
    return {
        "name": name,
        "description": description,
        "strict": True,
        "input_schema": {"type": "object", "properties": properties, "required": list(properties), "additionalProperties": False},
    }


TOOLS = [
    _tool("get_spend_overview",
          "Every account with its last-30-day spend, top services, and monthly totals for the last 6 months, plus the estate "
          "total per month. Free (cached). Start here.", {}),
    _tool("get_service_spend",
          "Spend per AWS service per month (cached, free) for one account or all, with the change versus the previous month. "
          "Use to find which services drive the bill and which are growing.",
          {"account_id": _ACCOUNT_OR_ALL, "months": {"type": "integer", "description": "How many months, 2-12."}}),
    _tool("query_cost_explorer",
          "Live Cost Explorer breakdown for one account, grouped by a dimension, optionally filtered to one service (exact name "
          "as returned by get_service_spend). USAGE_TYPE reveals what inside a service costs money (e.g. NatGateway-Bytes, "
          "EBS:VolumeUsage.gp2, DataTransfer-Out); PURCHASE_TYPE shows On Demand vs Savings Plans/Reserved coverage. "
          "Costs $0.01 per call and is capped per run — use it where the cached data can't answer.",
          {"account_id": _ACCOUNT,
           "group_by": {"type": "string", "enum": ["SERVICE", "USAGE_TYPE", "REGION", "INSTANCE_TYPE", "OPERATION", "PURCHASE_TYPE"]},
           "service": {"anyOf": [{"type": "string"}, {"type": "null"}], "description": "Exact service name, or null for all services."},
           "days": {"type": "integer", "description": "Lookback, 7-365."}}),
    _tool("get_commitment_recommendation",
          "AWS's own Savings Plans / Reserved Instances purchase recommendation for an account, based on the last 30 days: "
          "commitment size and estimated monthly savings. Costs $0.01 per call (same cap as query_cost_explorer).",
          {"account_id": _ACCOUNT,
           "kind": {"type": "string", "enum": [*_SP_TYPES, *_RI_SERVICES]},
           "term": {"type": "string", "enum": ["1_year", "3_year"]},
           "payment": {"type": "string", "enum": ["no_upfront", "partial_upfront", "all_upfront"]}}),
    _tool("get_aws_optimizer_recommendations",
          "AWS Cost Optimization Hub recommendations for an account (rightsizing, idle resources, Graviton, gp3, commitments) "
          "with AWS's savings estimates; falls back to Compute Optimizer. Free. If the account isn't opted in, says so.",
          {"account_id": _ACCOUNT}),
    _tool("list_resources",
          "Inventory of one resource type across all enabled regions (one account or all), sorted by estimated monthly cost, "
          f"{MAX_ROWS} rows per page. Free. Types: " + ", ".join(RESOURCE_TYPES) + ".",
          {"resource_type": {"type": "string", "enum": RESOURCE_TYPES}, "account_id": _ACCOUNT_OR_ALL,
           "offset": {"type": "integer", "description": "Row offset for paging; 0 for the first page."}}),
    _tool("get_utilization",
          "CloudWatch utilization over the last N days for up to 50 resources of one type in one account+region: CPU average/"
          "p95/max and network for EC2; CPU and max connections for RDS; data processed for NAT gateways. Use to prove a "
          "resource is idle or oversized before recommending a change.",
          {"account_id": _ACCOUNT, "region": {"type": "string"},
           "resource_type": {"type": "string", "enum": list(_METRICS)},
           "resource_ids": {"type": "array", "items": {"type": "string"}},
           "days": {"type": "integer", "description": "1-63; 14 is a good default."}}),
    _tool("save_note",
          "Remember a durable fact about this estate for future runs (e.g. 'Account Acme-DR is a warm standby; low CPU is "
          "expected', 'Payer account buys the Savings Plans'). Same topic overwrites. Keep notes short and factual.",
          {"topic": {"type": "string"}, "note": {"type": "string"}}),
    _tool("delete_note", "Forget a note you saved earlier that turned out to be wrong or stale.", {"topic": {"type": "string"}}),
]


def describe_call(name: str, args: dict, account_names: dict[int, str]) -> str:
    """A plain-language progress line for the UI while the agent works."""
    who = account_names.get(args.get("account_id"), "all accounts") if "account_id" in args else ""
    return {
        "get_spend_overview": "Reading spend for every account",
        "get_service_spend": f"Comparing month-by-month spend per service ({who})",
        "query_cost_explorer": f"Cost Explorer: {who} by {str(args.get('group_by', '')).lower().replace('_', ' ')}"
                               + (f" in {args['service']}" if args.get("service") else ""),
        "get_commitment_recommendation": f"Checking {str(args.get('kind', '')).replace('_', ' ')} savings for {who}",
        "get_aws_optimizer_recommendations": f"Reading AWS optimizer recommendations for {who}",
        "list_resources": f"Listing {str(args.get('resource_type', '')).replace('_', ' ')} ({who})",
        "get_utilization": f"Checking {args.get('resource_type')} utilization for {len(args.get('resource_ids') or [])} resources in {who} {args.get('region', '')}",
        "save_note": f"Remembering: {args.get('topic')}",
        "delete_note": f"Forgetting: {args.get('topic')}",
    }.get(name, name)


def run_tool(db: Session, budget: RunBudget, name: str, args: dict) -> dict:
    handlers = {
        "get_spend_overview": lambda: get_spend_overview(db),
        "get_service_spend": lambda: get_service_spend(db, args["account_id"], args["months"]),
        "query_cost_explorer": lambda: query_cost_explorer(db, budget, args["account_id"], args["group_by"], args["service"], args["days"]),
        "get_commitment_recommendation": lambda: get_commitment_recommendation(db, budget, args["account_id"], args["kind"], args["term"], args["payment"]),
        "get_aws_optimizer_recommendations": lambda: get_aws_optimizer_recommendations(db, args["account_id"]),
        "list_resources": lambda: list_resources(db, args["resource_type"], args["account_id"], max(0, args["offset"])),
        "get_utilization": lambda: get_utilization(db, args["account_id"], args["region"], args["resource_type"], args["resource_ids"], args["days"]),
        "save_note": lambda: save_note(db, args["topic"], args["note"]),
        "delete_note": lambda: delete_note(db, args["topic"]),
    }
    if name not in handlers:
        raise ToolError(f"Unknown tool {name}")
    return handlers[name]()
