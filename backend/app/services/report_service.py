"""Full-estate XLSX report: every account, every enabled region, every service this
console knows about — plus a few read-only inventories that have no page of their
own yet (EBS volumes, VPC networking, load balancers, Lambda, S3) and a catch-all
sheet from the Resource Groups Tagging API for anything else that's tagged.

Generation takes a minute or more (hundreds of read-only AWS calls), so it runs as
a background job the frontend polls — see start_report / get_job. Jobs live in
process memory, which is fine for the single uvicorn worker this app runs.

Only read/describe/list calls are made. Cost data comes from the existing Cost
Explorer caches, never a fresh (billed) Cost Explorer call.
"""

import contextvars
import io
import json
import re
import threading
import uuid
from datetime import date, datetime, timedelta, timezone
from typing import Callable

from botocore.exceptions import ClientError
from openpyxl import Workbook
from openpyxl.styles import Alignment, Font, PatternFill
from openpyxl.utils import get_column_letter
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import account_fan_out, fan_out, get_client
from ..database import SessionLocal
from . import (
    ami_service,
    asg_service,
    billing_service,
    dlm_service,
    iam_service,
    invoicing_service,
    keypair_service,
    pricing_service,
    rds_service,
    security_group_service,
    snapshot_service,
)

# --- extra read-only collectors (no dedicated page in the console yet) ---------


def _tag(tags: list[dict] | None, key: str = "Name") -> str | None:
    return next((t["Value"] for t in tags or [] if t.get("Key") == key), None)


def _tags_str(tags: list[dict] | None) -> str:
    return "; ".join(f"{t['Key']}={t.get('Value', '')}" for t in tags or [])


def _base(account: models.Account, region: str | None) -> dict:
    row = {"account_id": account.id, "account_name": account.name}
    if region is not None:
        row["region"] = region
    return row


def _regional_error(id_key: str):
    def row(account: models.Account, region: str, exc: Exception) -> dict:
        return {**_base(account, region), id_key: "ERROR", "error": _message(exc)}

    return row


def _global_error(id_key: str):
    def row(account: models.Account, exc: Exception) -> dict:
        return {**_base(account, None), id_key: "ERROR", "error": _message(exc)}

    return row


def _message(exc: Exception) -> str:
    if isinstance(exc, ClientError):
        err = exc.response.get("Error", {})
        # AWS sometimes sends a code with no message (e.g. AccessDeniedException: None)
        return err.get("Message") or f"{err.get('Code', 'Error')} calling {exc.operation_name}"
    return str(exc)


def _ec2_detail_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    rows = []
    for page in client.get_paginator("describe_instances").paginate():
        for reservation in page["Reservations"]:
            for inst in reservation["Instances"]:
                state = inst["State"]["Name"]
                hourly, monthly = pricing_service.ec2_estimate(inst["InstanceType"], state)
                rows.append({
                    **_base(account, region),
                    "instance_id": inst["InstanceId"],
                    "name": _tag(inst.get("Tags")),
                    "state": state,
                    "instance_type": inst["InstanceType"],
                    "platform": inst.get("PlatformDetails"),
                    "architecture": inst.get("Architecture"),
                    "availability_zone": inst.get("Placement", {}).get("AvailabilityZone"),
                    "vpc_id": inst.get("VpcId"),
                    "subnet_id": inst.get("SubnetId"),
                    "private_ip": inst.get("PrivateIpAddress"),
                    "public_ip": inst.get("PublicIpAddress"),
                    "public_dns": inst.get("PublicDnsName") or None,
                    "key_name": inst.get("KeyName"),
                    "iam_instance_profile": (inst.get("IamInstanceProfile") or {}).get("Arn"),
                    "security_groups": [g["GroupName"] for g in inst.get("SecurityGroups", [])],
                    "launch_time": inst.get("LaunchTime"),
                    "ami_id": inst.get("ImageId"),
                    "root_device_type": inst.get("RootDeviceType"),
                    "volume_ids": [m["Ebs"]["VolumeId"] for m in inst.get("BlockDeviceMappings", []) if "Ebs" in m],
                    "ebs_optimized": inst.get("EbsOptimized"),
                    "detailed_monitoring": inst.get("Monitoring", {}).get("State"),
                    "imdsv2_required": inst.get("MetadataOptions", {}).get("HttpTokens") == "required",
                    "estimated_hourly_cost": hourly,
                    "estimated_monthly_cost": monthly,
                    "tags": _tags_str(inst.get("Tags")),
                })
    return rows


def _volumes_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    rows = []
    for page in client.get_paginator("describe_volumes").paginate():
        for v in page["Volumes"]:
            rows.append({
                **_base(account, region),
                "volume_id": v["VolumeId"],
                "name": _tag(v.get("Tags")),
                "state": v["State"],
                "attached_to": [a["InstanceId"] for a in v.get("Attachments", [])],
                "size_gib": v["Size"],
                "volume_type": v["VolumeType"],
                "iops": v.get("Iops"),
                "throughput": v.get("Throughput"),
                "encrypted": v.get("Encrypted"),
                "availability_zone": v.get("AvailabilityZone"),
                "snapshot_id": v.get("SnapshotId") or None,
                "created": v.get("CreateTime"),
                "tags": _tags_str(v.get("Tags")),
            })
    return rows


def _vpcs_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    return [
        {
            **_base(account, region),
            "vpc_id": v["VpcId"],
            "name": _tag(v.get("Tags")),
            "cidr_block": v.get("CidrBlock"),
            "is_default": v.get("IsDefault"),
            "state": v.get("State"),
            "tags": _tags_str(v.get("Tags")),
        }
        for page in client.get_paginator("describe_vpcs").paginate()
        for v in page["Vpcs"]
    ]


def _subnets_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    return [
        {
            **_base(account, region),
            "subnet_id": s["SubnetId"],
            "name": _tag(s.get("Tags")),
            "vpc_id": s.get("VpcId"),
            "cidr_block": s.get("CidrBlock"),
            "availability_zone": s.get("AvailabilityZone"),
            "available_ips": s.get("AvailableIpAddressCount"),
            "public_ip_on_launch": s.get("MapPublicIpOnLaunch"),
            "tags": _tags_str(s.get("Tags")),
        }
        for page in client.get_paginator("describe_subnets").paginate()
        for s in page["Subnets"]
    ]


def _addresses_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    return [
        {
            **_base(account, region),
            "public_ip": a.get("PublicIp"),
            "allocation_id": a.get("AllocationId"),
            "name": _tag(a.get("Tags")),
            "associated_instance": a.get("InstanceId"),
            "network_interface": a.get("NetworkInterfaceId"),
            "private_ip": a.get("PrivateIpAddress"),
            "in_use": bool(a.get("AssociationId")),
            "tags": _tags_str(a.get("Tags")),
        }
        for a in client.describe_addresses().get("Addresses", [])
    ]


def _nat_gateways_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "ec2")
    return [
        {
            **_base(account, region),
            "nat_gateway_id": n["NatGatewayId"],
            "name": _tag(n.get("Tags")),
            "state": n.get("State"),
            "connectivity": n.get("ConnectivityType"),
            "vpc_id": n.get("VpcId"),
            "subnet_id": n.get("SubnetId"),
            "public_ips": [a.get("PublicIp") for a in n.get("NatGatewayAddresses", []) if a.get("PublicIp")],
            "created": n.get("CreateTime"),
        }
        for page in client.get_paginator("describe_nat_gateways").paginate()
        for n in page["NatGateways"]
    ]


def _load_balancers_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "elbv2")
    return [
        {
            **_base(account, region),
            "load_balancer_name": lb["LoadBalancerName"],
            "type": lb.get("Type"),
            "scheme": lb.get("Scheme"),
            "state": lb.get("State", {}).get("Code"),
            "dns_name": lb.get("DNSName"),
            "vpc_id": lb.get("VpcId"),
            "availability_zones": [z["ZoneName"] for z in lb.get("AvailabilityZones", [])],
            "security_groups": lb.get("SecurityGroups", []),
            "created": lb.get("CreatedTime"),
            "arn": lb["LoadBalancerArn"],
        }
        for page in client.get_paginator("describe_load_balancers").paginate()
        for lb in page["LoadBalancers"]
    ]


def _lambdas_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "lambda")
    return [
        {
            **_base(account, region),
            "function_name": f["FunctionName"],
            "runtime": f.get("Runtime") or f.get("PackageType"),
            "architecture": f.get("Architectures", []),
            "memory_mb": f.get("MemorySize"),
            "timeout_s": f.get("Timeout"),
            "code_size_bytes": f.get("CodeSize"),
            "handler": f.get("Handler"),
            "role": f.get("Role"),
            "last_modified": f.get("LastModified"),
            "description": f.get("Description") or None,
        }
        for page in client.get_paginator("list_functions").paginate()
        for f in page["Functions"]
    ]


def _buckets_for(account: models.Account) -> list[dict]:
    client = get_client(account, "us-east-1", "s3")
    rows = []
    for b in client.list_buckets().get("Buckets", []):
        name = b["Name"]

        def attempt(fn: Callable[[], str | None]) -> str | None:
            try:
                return fn()
            except ClientError as exc:
                code = exc.response.get("Error", {}).get("Code", "")
                return "not configured" if code.startswith("NoSuch") else f"unknown ({code})"

        pab = attempt(lambda: "blocked" if all(
            client.get_public_access_block(Bucket=name)["PublicAccessBlockConfiguration"].values()
        ) else "partially blocked")
        rows.append({
            **_base(account, None),
            "bucket_name": name,
            "region": attempt(lambda: client.get_bucket_location(Bucket=name).get("LocationConstraint") or "us-east-1"),
            "created": b.get("CreationDate"),
            "versioning": attempt(lambda: client.get_bucket_versioning(Bucket=name).get("Status") or "disabled"),
            "public_access_block": pab,
        })
    return rows


def _tagged_resources_for(account: models.Account, region: str) -> list[dict]:
    client = get_client(account, region, "resourcegroupstaggingapi")
    rows = []
    for page in client.get_paginator("get_resources").paginate():
        for r in page.get("ResourceTagMappingList", []):
            arn = r["ResourceARN"]
            parts = arn.split(":", 5)
            service = parts[2] if len(parts) > 2 else ""
            resource = parts[5] if len(parts) > 5 else ""
            rows.append({
                **_base(account, region),
                "service": service,
                "resource_type": re.split(r"[/:]", resource, 1)[0] if ("/" in resource or ":" in resource) else service,
                "name": _tag(r.get("Tags")),
                "arn": arn,
                "tags": _tags_str(r.get("Tags")),
            })
    return rows


# --- cost data, flattened from the existing caches (never calls Cost Explorer) --


def _cost_by_service(db: Session) -> list[dict]:
    return [
        {"account_id": r["account_id"], "account_name": r["account_name"], "period_start": r["period_start"],
         "period_end": r["period_end"], "service": s["service"], "cost": s["cost"], "currency": r["currency"]}
        for r in billing_service.summary(db)
        for s in sorted(r["by_service"], key=lambda s: -s["cost"])
    ]


def _monthly_cost(db: Session) -> list[dict]:
    return [
        {"account_id": r["account_id"], "account_name": r["account_name"], "month": r["month"],
         "service": s["service"], "cost": s["cost"], "currency": r["currency"]}
        for r in billing_service.monthly_summary(db)
        for s in r["by_service"]
    ]


def _resource_costs(db: Session) -> list[dict]:
    return [
        {"account_id": r["account_id"], "account_name": r["account_name"], "service": r["service"],
         "period_start": r["period_start"], "period_end": r["period_end"], "resource_id": rid,
         "cost": cost, "currency": r["currency"]}
        for r in billing_service.resource_summary(db)
        for rid, cost in sorted(r["by_resource"].items(), key=lambda kv: -kv[1])
    ]


def _invoices(db: Session) -> list[dict]:
    today = date.today()
    start = date(today.year - 1, today.month, 1)
    return invoicing_service.list_invoices(db, start, today + timedelta(days=1))


def _sg_rules(db: Session, groups: list[dict]) -> list[dict]:
    rows = []
    for g in groups:
        if g.get("group_id") == "ERROR":
            continue
        for direction, key in (("inbound", "inbound_rules"), ("outbound", "outbound_rules")):
            for r in g.get(key) or []:
                rows.append({
                    "account_id": g["account_id"], "account_name": g["account_name"], "region": g["region"],
                    "group_id": g["group_id"], "group_name": g["group_name"], "direction": direction, **r,
                })
    return rows


def _iam_access_keys(users: list[dict]) -> list[dict]:
    now = datetime.now(timezone.utc)
    rows = []
    for u in users:
        if u.get("user_name") == "ERROR":
            continue
        for k in u.get("access_keys") or []:
            created = k["created"]
            rows.append({
                "account_id": u["account_id"], "account_name": u["account_name"], "user_name": u["user_name"],
                "access_key_id": k["access_key_id"], "status": k["status"], "created": created,
                "age_days": (now - created).days if isinstance(created, datetime) else None,
            })
    return rows


# --- sheet catalogue ---------------------------------------------------------
# (sheet title, what it shows, collector). Collectors take the job's own Session.
# Derived sheets (SG rules, access keys) are built from their parent sheet's rows.

SHEETS: list[tuple[str, str, Callable[[Session], list[dict]]]] = [
    ("EC2 Instances", "Every EC2 instance with network, security, storage and estimated cost details",
     lambda db: fan_out(db, _ec2_detail_for, _regional_error("instance_id"))),
    ("EBS Volumes", "Every block storage volume — unattached ('available') volumes still cost money",
     lambda db: fan_out(db, _volumes_for, _regional_error("volume_id"))),
    ("EBS Snapshots", "EBS snapshots owned by each account", snapshot_service.list_all_snapshots),
    ("AMIs", "Machine images owned by each account", ami_service.list_all_amis),
    ("Auto Scaling Groups", "Auto Scaling groups and their capacity", asg_service.list_all_asgs),
    ("Launch Templates", "EC2 launch templates", asg_service.list_all_launch_templates),
    ("Lifecycle Policies", "Data Lifecycle Manager (automated snapshot) policies", dlm_service.list_all_policies),
    ("Key Pairs", "EC2 SSH key pairs", keypair_service.list_all_keypairs),
    ("RDS Instances", "Relational database instances", rds_service.list_all_instances),
    ("RDS Clusters", "Aurora / multi-AZ DB clusters", rds_service.list_all_clusters),
    ("RDS Snapshots", "Database snapshots", rds_service.list_all_snapshots),
    ("Lambda Functions", "Serverless functions",
     lambda db: fan_out(db, _lambdas_for, _regional_error("function_name"))),
    ("S3 Buckets", "Object storage buckets (global — listed once per account)",
     lambda db: account_fan_out(db, _buckets_for, _global_error("bucket_name"))),
    ("Load Balancers", "Application / network / gateway load balancers",
     lambda db: fan_out(db, _load_balancers_for, _regional_error("load_balancer_name"))),
    ("VPCs", "Virtual private networks", lambda db: fan_out(db, _vpcs_for, _regional_error("vpc_id"))),
    ("Subnets", "Subnets inside each VPC", lambda db: fan_out(db, _subnets_for, _regional_error("subnet_id"))),
    ("Elastic IPs", "Static public IPs — ones not in use are billed hourly",
     lambda db: fan_out(db, _addresses_for, _regional_error("public_ip"))),
    ("NAT Gateways", "NAT gateways — a common hidden cost",
     lambda db: fan_out(db, _nat_gateways_for, _regional_error("nat_gateway_id"))),
    ("Security Groups", "Firewall groups (rule-level detail on the next sheet)", security_group_service.list_all_security_groups),
    ("IAM Users", "IAM users with groups, policies and keys", iam_service.list_all_users),
    ("IAM Groups", "IAM groups", iam_service.list_all_groups),
    ("IAM Roles", "IAM roles", iam_service.list_all_roles),
    ("IAM Policies", "Customer-managed IAM policies", iam_service.list_all_customer_policies),
    ("All Tagged Resources", "Every tagged resource in every AWS service (catch-all beyond the sheets above)",
     lambda db: fan_out(db, _tagged_resources_for, _regional_error("arn"))),
    ("Cost by Service (30d)", "Cached last-30-day cost per account and AWS service", _cost_by_service),
    ("Monthly Cost", "Cached monthly cost history per account and AWS service", _monthly_cost),
    ("Resource Costs", "Cached per-resource cost (EC2 / RDS, where enabled)", _resource_costs),
    ("Invoices (12 months)", "AWS-issued invoices for the last 12 months", _invoices),
]

DERIVED = {
    "Security Groups": ("Security Group Rules", "One row per firewall rule", _sg_rules),
    "IAM Users": ("IAM Access Keys", "Every access key with its age", lambda db, users: _iam_access_keys(users)),
}


# --- workbook ------------------------------------------------------------------

LEADING = ["account_name", "aws_account_id", "region"]
ACRONYMS = {"Id": "ID", "Ip": "IP", "Ips": "IPs", "Aws": "AWS", "Arn": "ARN", "Vpc": "VPC", "Cidr": "CIDR", "Az": "AZ",
            "Iops": "IOPS", "Dns": "DNS", "Iam": "IAM", "Ami": "AMI", "Mb": "MB", "Gib": "GiB", "Imdsv2": "IMDSv2", "Db": "DB",
            "Ids": "IDs", "Ec2": "EC2", "Ebs": "EBS", "Rds": "RDS", "S3": "S3", "30D": "(30d)"}
ISO_RE = re.compile(r"^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}")
HEADER_FILL = PatternFill("solid", fgColor="1F3A5F")
HEADER_FONT = Font(bold=True, color="FFFFFF")
TITLE_FONT = Font(bold=True, size=14)
SECTION_FONT = Font(bold=True, size=11)


def _label(key: str) -> str:
    return " ".join(ACRONYMS.get(w, w) for w in key.replace("_", " ").title().split())


def _cell(value):
    if isinstance(value, datetime):
        return value.astimezone(timezone.utc).replace(tzinfo=None) if value.tzinfo else value
    if isinstance(value, str) and ISO_RE.match(value):
        try:
            return _cell(datetime.fromisoformat(value.replace("Z", "+00:00")))
        except ValueError:
            return value
    if isinstance(value, list):
        return ", ".join(_flat(v) for v in value)
    if isinstance(value, dict):
        return _flat(value)
    return value


def _flat(value) -> str:
    if isinstance(value, dict):
        return " ".join(f"{k}={_flat(v)}" for k, v in value.items() if v not in (None, "", []))
    if isinstance(value, datetime):
        return value.strftime("%Y-%m-%d")
    return "" if value is None else str(value)


def _is_error(row: dict) -> bool:
    # Every service's error row puts the sentinel "ERROR" in its id column; free-text
    # fields are excluded so a resource literally named "ERROR" isn't misread.
    return any(v == "ERROR" for k, v in row.items() if k not in ("name", "description", "tags"))


def _error_message(row: dict) -> str:
    if row.get("error"):
        return str(row["error"])
    candidates = [_flat(v) if not isinstance(v, list) else ", ".join(map(str, v)) for k, v in row.items()
                  if k not in ("account_name", "region") and v not in ("ERROR", None, "")]
    return max(candidates, key=len, default="unknown error")


def _write_table(ws, rows: list[dict], start_row: int = 1) -> None:
    keys: list[str] = []
    for r in rows:
        keys.extend(k for k in r if k not in keys and k != "account_id")
    keys = [k for k in LEADING if k in keys] + [k for k in keys if k not in LEADING]
    for col, key in enumerate(keys, 1):
        c = ws.cell(row=start_row, column=col, value=_label(key))
        c.fill, c.font = HEADER_FILL, HEADER_FONT
    widths = [len(_label(k)) for k in keys]
    for i, r in enumerate(rows, start_row + 1):
        for col, key in enumerate(keys, 1):
            v = _cell(r.get(key))
            c = ws.cell(row=i, column=col, value=v)
            if isinstance(v, datetime):
                c.number_format = "yyyy-mm-dd hh:mm"
            elif isinstance(v, float) and "cost" in key:
                c.number_format = "#,##0.00"
            widths[col - 1] = max(widths[col - 1], min(60, len(str(v)) if v is not None else 0))
    for col, w in enumerate(widths, 1):
        ws.column_dimensions[get_column_letter(col)].width = max(10, w + 2)
    if keys:
        ws.freeze_panes = ws.cell(row=start_row + 1, column=1)
        ws.auto_filter.ref = f"A{start_row}:{get_column_letter(len(keys))}{start_row + max(1, len(rows))}"


# Rough list prices for the "est. monthly waste" column — deliberately labelled
# approximate on every surface that shows them (region and volume type vary).
EIP_IDLE_MONTHLY = 3.65      # $0.005/hr for a public IPv4 address not in use
EBS_GB_MONTHLY = 0.08        # gp3-ish $/GB-month
MAX_FINDING_ITEMS = 1000     # per finding, stored for the dashboard's drill-down


def _findings(data: dict[str, list[dict]]) -> list[dict]:
    """Plain-language 'worth a look' items, most severe first. Each carries a count, a
    per-account breakdown and (for waste items) an approximate monthly cost."""
    open_world = {"0.0.0.0/0", "::/0"}

    def rows(sheet: str, pred) -> list[dict]:
        return [r for r in data.get(sheet, []) if not _is_error(r) and pred(r)]

    def gb(r: dict) -> str:
        return f"{r.get('size_gib')} GiB {r.get('volume_type') or ''}".strip()

    def named(name, rid) -> str:
        return f"{name} ({rid})" if name else str(rid)

    def ports(r: dict) -> str:
        lo, hi = r.get("from_port"), r.get("to_port")
        if lo in (None, -1):
            return "all ports"
        return f"port {lo}" if lo == hi else f"ports {lo}-{hi}"

    def traffic(r: dict) -> str:
        # AWS writes "-1" for a rule that allows every protocol and port
        return "all traffic" if str(r.get("protocol")) in ("-1", "all") else f"{r.get('protocol')} {ports(r)}"

    # (key, severity, category, title, sheet, matched rows, waste fn, describe fn → (resource, detail))
    specs = [
        ("public_rds", "critical", "security", "Publicly accessible RDS databases", "RDS Instances",
         rows("RDS Instances", lambda r: r.get("publicly_accessible") is True), None,
         lambda r: (r.get("db_instance_identifier"), f"{r.get('engine')} · {r.get('endpoint_address') or 'no endpoint'}")),
        ("open_sg_rules", "critical", "security", "Firewall rules open to the whole internet on ports other than 80/443", "Security Group Rules",
         rows("Security Group Rules", lambda r: r["direction"] == "inbound" and r.get("cidr") in open_world
              and not (r.get("from_port") in (80, 443) and r.get("to_port") == r.get("from_port"))), None,
         lambda r: (named(r.get("group_name"), r.get("group_id")), f"{traffic(r)} from {r.get('cidr')}")),
        ("old_access_keys", "high", "security", "Active IAM access keys older than 90 days", "IAM Access Keys",
         rows("IAM Access Keys", lambda r: r["status"] == "Active" and (r["age_days"] or 0) > 90), None,
         lambda r: (f"{r.get('user_name')} · {r.get('access_key_id')}", f"{r.get('age_days')} days old")),
        ("no_imdsv2", "high", "security", "Running EC2 instances not enforcing IMDSv2", "EC2 Instances",
         rows("EC2 Instances", lambda r: r["state"] == "running" and not r["imdsv2_required"]), None,
         lambda r: (named(r.get("name"), r.get("instance_id")), r.get("instance_type"))),
        ("unencrypted_ebs", "medium", "security", "Unencrypted EBS volumes", "EBS Volumes",
         rows("EBS Volumes", lambda r: r["encrypted"] is False), None,
         lambda r: (named(r.get("name"), r.get("volume_id")), f"{gb(r)} · {r.get('state')}")),
        ("idle_eips", "high", "cost", "Elastic IPs not attached to anything (billed hourly)", "Elastic IPs",
         rows("Elastic IPs", lambda r: not r["in_use"]), lambda rs: len(rs) * EIP_IDLE_MONTHLY,
         lambda r: (named(r.get("name"), r.get("public_ip")), f"{r.get('allocation_id')} · ~${EIP_IDLE_MONTHLY:.2f}/mo")),
        ("unattached_ebs", "high", "cost", "Unattached EBS volumes (billed but not used by any server)", "EBS Volumes",
         rows("EBS Volumes", lambda r: r["state"] == "available"), lambda rs: sum((r["size_gib"] or 0) for r in rs) * EBS_GB_MONTHLY,
         lambda r: (named(r.get("name"), r.get("volume_id")), f"{gb(r)} · ~${(r.get('size_gib') or 0) * EBS_GB_MONTHLY:.2f}/mo")),
        ("stopped_ec2", "medium", "cost", "Stopped EC2 instances (their disks are still billed)", "EC2 Instances",
         rows("EC2 Instances", lambda r: r["state"] == "stopped"), None,
         lambda r: (named(r.get("name"), r.get("instance_id")), f"{r.get('instance_type')} · {len(r.get('volume_ids') or [])} volume(s)")),
    ]
    findings = []
    for key, severity, category, title, sheet, matched, waste, describe in specs:
        by_account: dict[str, int] = {}
        for r in matched:
            by_account[r["account_name"]] = by_account.get(r["account_name"], 0) + 1
        items = []
        for r in sorted(matched, key=lambda r: (r["account_name"], r.get("region") or ""))[:MAX_FINDING_ITEMS]:
            resource, detail = describe(r)
            items.append({"account_name": r["account_name"], "region": r.get("region") or "global",
                          "resource": str(resource), "detail": detail})
        findings.append({
            "key": key, "severity": severity, "category": category, "title": title, "sheet": sheet,
            "count": len(matched),
            "by_account": sorted(({"account_name": k, "count": v} for k, v in by_account.items()), key=lambda x: -x["count"]),
            "est_monthly_waste": round(waste(matched), 2) if waste and matched else None,
            "items": items,
        })
    return findings


def _totals(accounts: list[models.Account], data: dict[str, list[dict]], errors: list[dict]) -> dict:
    def ok(sheet: str) -> list[dict]:
        return [r for r in data.get(sheet, []) if not _is_error(r)]

    return {
        "accounts": len(accounts),
        "ec2_total": len(ok("EC2 Instances")),
        "ec2_running": sum(1 for r in ok("EC2 Instances") if r["state"] == "running"),
        "rds_instances": len(ok("RDS Instances")),
        "s3_buckets": len(ok("S3 Buckets")),
        "lambda_functions": len(ok("Lambda Functions")),
        "iam_users": len(ok("IAM Users")),
        "tagged_resources": len(ok("All Tagged Resources")),
        "errors": len(errors),
    }


def _write_summary(ws, accounts: list[models.Account], data: dict[str, list[dict]], errors: list[dict], generated: datetime,
                   findings: list[dict]) -> None:
    ws.column_dimensions["A"].width = 64
    for col in "BCDEFGHIJKL":
        ws.column_dimensions[col].width = 16
    ws["A1"] = "AWS estate report — all accounts"
    ws["A1"].font = TITLE_FONT
    ws["A2"] = f"Generated {generated:%d %b %Y %H:%M} UTC · {len(accounts)} accounts · read-only snapshot"

    def ok(sheet: str) -> list[dict]:
        return [r for r in data.get(sheet, []) if not _is_error(r)]

    cost_30d = {r["account_id"]: r for r in _cost_30d_totals(data)}
    total_cost = sum(r["cost"] for r in ok("Cost by Service (30d)"))
    running = sum(1 for r in ok("EC2 Instances") if r["state"] == "running")
    ws["A4"] = (
        f"Across {len(accounts)} accounts there are {len(ok('EC2 Instances'))} EC2 servers ({running} running), "
        f"{len(ok('RDS Instances'))} databases, {len(ok('S3 Buckets'))} S3 buckets and {len(ok('Lambda Functions'))} Lambda functions. "
        f"Cached spend over the last 30 days is about USD {total_cost:,.2f}."
        + (f" {len(errors)} collection problems are listed on the Errors sheet." if errors else "")
    )
    ws["A4"].alignment = Alignment(wrap_text=True, vertical="top")
    ws.merge_cells("A4:H4")
    ws.row_dimensions[4].height = 48

    row = 6
    ws.cell(row=row, column=1, value="Worth a look").font = SECTION_FONT
    row += 1
    for c, h in enumerate(["Finding", "Count", "Severity", "Est. monthly waste (approx.)", "See sheet"], 1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.fill, cell.font = HEADER_FILL, HEADER_FONT
    for f in findings:
        row += 1
        n = f["count"]
        ws.cell(row=row, column=1, value=f["title"])
        ws.cell(row=row, column=2, value=n).font = Font(bold=n > 0, color="C00000" if n else "000000")
        ws.cell(row=row, column=3, value=f["severity"].title())
        waste = ws.cell(row=row, column=4, value=f["est_monthly_waste"])
        waste.number_format = '"USD "#,##0.00'
        ws.cell(row=row, column=5, value=f["sheet"])

    row += 2
    ws.cell(row=row, column=1, value="By account").font = SECTION_FONT
    row += 1
    per_account = []
    for a in accounts:
        def n(sheet: str, pred=lambda r: True) -> int:
            return sum(1 for r in ok(sheet) if r["account_id"] == a.id and pred(r))

        snap = cost_30d.get(a.id)
        per_account.append({
            "account_name": a.name,
            "aws_account_id": a.aws_account_id,
            "regions": [r.region_code for r in a.regions if r.enabled],
            "ec2_running": n("EC2 Instances", lambda r: r["state"] == "running"),
            "ec2_total": n("EC2 Instances"),
            "ebs_volumes": n("EBS Volumes"),
            "rds_instances": n("RDS Instances"),
            "lambda_functions": n("Lambda Functions"),
            "s3_buckets": n("S3 Buckets"),
            "load_balancers": n("Load Balancers"),
            "iam_users": n("IAM Users"),
            "tagged_resources": n("All Tagged Resources"),
            "cost_30d": snap["total"] if snap else None,
            "errors": sum(1 for e in errors if e["account_name"] == a.name),
        })
    _write_table(ws, per_account, start_row=row)
    ws.freeze_panes = None
    ws.auto_filter.ref = None

    row += len(per_account) + 3
    ws.cell(row=row, column=1, value="Sheets in this workbook").font = SECTION_FONT
    row += 1
    for c, h in enumerate(["Sheet", "Rows", "What it shows"], 1):
        cell = ws.cell(row=row, column=c, value=h)
        cell.fill, cell.font = HEADER_FILL, HEADER_FONT
    for title, description in SHEET_DESCRIPTIONS:
        row += 1
        ws.cell(row=row, column=1, value=title)
        ws.cell(row=row, column=2, value=len(ok(title)))
        ws.cell(row=row, column=3, value=description)


def _cost_30d_totals(data: dict[str, list[dict]]) -> list[dict]:
    totals: dict[int, float] = {}
    for r in data.get("Cost by Service (30d)", []):
        totals[r["account_id"]] = totals.get(r["account_id"], 0.0) + r["cost"]
    return [{"account_id": k, "total": round(v, 2)} for k, v in totals.items()]


SHEET_DESCRIPTIONS: list[tuple[str, str]] = []
for _title, _desc, _ in SHEETS:
    SHEET_DESCRIPTIONS.append((_title, _desc))
    if _title in DERIVED:
        SHEET_DESCRIPTIONS.append(DERIVED[_title][:2])


def build_report(db: Session, progress: Callable[[str, int, int], None] = lambda *_: None) -> bytes:
    accounts = db.query(models.Account).all()
    for a in accounts:
        _ = a.credential, a.regions  # eager-load before any fan-out — see aws_client
    aws_ids = {a.id: a.aws_account_id for a in accounts}

    data: dict[str, list[dict]] = {}
    total = len(SHEETS)
    for i, (title, _, collect) in enumerate(SHEETS):
        progress(title, i, total)
        try:
            rows = collect(db)
        except Exception as exc:  # a whole collector failing is still just one Errors row
            rows = [{"account_id": None, "account_name": "(all accounts)", "error": _message(exc), "_sheet_failed": "ERROR"}]
        data[title] = rows
        if title in DERIVED:
            derived_title, _, derive = DERIVED[title]
            data[derived_title] = derive(db, rows)
    progress("Writing workbook", total, total)

    errors: list[dict] = []
    for title, rows in data.items():
        for r in rows:
            if _is_error(r):
                errors.append({"sheet": title, "account_name": r.get("account_name"),
                               "aws_account_id": aws_ids.get(r.get("account_id")), "region": r.get("region"),
                               "message": _error_message(r)})
            elif r.get("account_id") in aws_ids:
                r.setdefault("aws_account_id", aws_ids[r["account_id"]])

    wb = Workbook()
    generated = datetime.now(timezone.utc)
    findings = _findings(data)
    _write_summary(wb.active, accounts, data, errors, generated, findings)
    db.add(models.EstateScan(generated_at=generated, findings_json=json.dumps(findings),
                             totals_json=json.dumps(_totals(accounts, data, errors))))
    db.commit()
    wb.active.title = "Summary"

    accounts_ws = wb.create_sheet("Accounts")
    _write_table(accounts_ws, [
        {"account_name": a.name, "aws_account_id": a.aws_account_id,
         "regions": [r.region_code for r in a.regions if r.enabled],
         "credential_last_rotated": a.credential.last_rotated if a.credential else None,
         "added": a.created_at}
        for a in accounts
    ])

    for title, _ in SHEET_DESCRIPTIONS:
        ws = wb.create_sheet(title[:31])
        rows = [r for r in data.get(title, []) if not _is_error(r)]
        if rows:
            _write_table(ws, rows)
        else:
            ws["A1"] = "No resources found."

    errors_ws = wb.create_sheet("Errors")
    if errors:
        _write_table(errors_ws, errors)
    else:
        errors_ws["A1"] = "No errors — every account and region was read successfully."

    buf = io.BytesIO()
    wb.save(buf)
    return buf.getvalue()


# --- background jobs -------------------------------------------------------------

_jobs: dict[str, dict] = {}
_lock = threading.Lock()
JOB_TTL = timedelta(hours=6)
MAX_JOBS = 10


def _public(job: dict) -> dict:
    return {k: v for k, v in job.items() if k != "content"} | {"size_bytes": len(job["content"]) if job.get("content") else None}


def _prune() -> None:
    cutoff = datetime.now(timezone.utc) - JOB_TTL
    finished = sorted((j for j in _jobs.values() if j["status"] != "running"), key=lambda j: j["started_at"])
    for j in finished:
        if j["started_at"] < cutoff or len(_jobs) > MAX_JOBS:
            _jobs.pop(j["id"], None)


def start_report(requested_by: str) -> dict:
    with _lock:
        running = next((j for j in _jobs.values() if j["status"] == "running"), None)
        if running:
            return _public(running)  # one at a time — they all hit the same accounts
        _prune()
        job = {
            "id": uuid.uuid4().hex,
            "status": "running",
            "step": "Starting",
            "done": 0,
            "total": len(SHEETS),
            "started_at": datetime.now(timezone.utc),
            "finished_at": None,
            "requested_by": requested_by,
            "error": None,
            "filename": None,
            "content": None,
        }
        _jobs[job["id"]] = job

    def run() -> None:
        db = SessionLocal()  # the job's own session — never the request's
        try:
            def progress(step: str, done: int, total: int) -> None:
                job.update(step=step, done=done, total=total)

            content = build_report(db, progress)
            job.update(content=content, filename=f"aws-estate-report_{job['started_at']:%Y-%m-%d_%H%M}.xlsx", status="done")
        except Exception as exc:
            job.update(status="failed", error=str(exc))
        finally:
            job["finished_at"] = datetime.now(timezone.utc)
            db.close()

    # Run in a copy of the request's context so the report's AWS calls are attributed to its requester.
    threading.Thread(target=contextvars.copy_context().run, args=(run,), daemon=True, name=f"report-{job['id'][:8]}").start()
    return _public(job)


def list_jobs() -> list[dict]:
    with _lock:
        return [_public(j) for j in sorted(_jobs.values(), key=lambda j: j["started_at"], reverse=True)]


def get_job(job_id: str) -> dict | None:
    job = _jobs.get(job_id)
    return _public(job) if job else None


def get_job_file(job_id: str) -> tuple[str, bytes] | None:
    job = _jobs.get(job_id)
    if not job or job["status"] != "done":
        return None
    return job["filename"], job["content"]


def latest_findings(db: Session) -> dict | None:
    scan = db.query(models.EstateScan).order_by(models.EstateScan.generated_at.desc()).first()
    if scan is None:
        return None
    return {"generated_at": scan.generated_at, "findings": json.loads(scan.findings_json), "totals": json.loads(scan.totals_json)}
