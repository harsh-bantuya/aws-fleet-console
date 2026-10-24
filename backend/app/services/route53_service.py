"""Route 53 is a global service: zones belong to the account, not a region, so this fans
out per account (like IAM) and always talks to the us-east-1 endpoint."""

from sqlalchemy.orm import Session
from .. import models
from ..aws_client import get_client, account_fan_out

_REGION = "us-east-1"
# Per zone. Keeps a zone with tens of thousands of records from stalling the page/search.
MAX_RECORDS_PER_ZONE = 2000


def _client(account: models.Account):
    return get_client(account, _REGION, "route53")


def _clean_name(name: str) -> str:
    # Route 53 returns FQDNs with a trailing dot and escapes "*" as \052.
    return name.rstrip(".").replace("\\052", "*")


def _zone_row(account: models.Account, z: dict, vpcs: list[str]) -> dict:
    config = z.get("Config") or {}
    return {
        "account_id": account.id,
        "account_name": account.name,
        "zone_id": z["Id"].rsplit("/", 1)[-1],
        "name": _clean_name(z["Name"]),
        "private": config.get("PrivateZone", False),
        "comment": config.get("Comment") or None,
        "record_count": z.get("ResourceRecordSetCount", 0),
        "vpcs": vpcs,
    }


def list_zones_for(account: models.Account) -> list[dict]:
    client = _client(account)
    results = []
    for page in client.get_paginator("list_hosted_zones").paginate():
        for z in page["HostedZones"]:
            vpcs: list[str] = []
            if (z.get("Config") or {}).get("PrivateZone"):
                detail = client.get_hosted_zone(Id=z["Id"])
                vpcs = [f"{v['VPCId']} ({v['VPCRegion']})" for v in detail.get("VPCs", [])]
            results.append(_zone_row(account, z, vpcs))
    return results


def _routing(r: dict) -> str | None:
    if "Weight" in r:
        return f"weighted {r['Weight']}"
    if "Region" in r:
        return f"latency {r['Region']}"
    if "Failover" in r:
        return f"failover {r['Failover'].lower()}"
    if "GeoLocation" in r:
        geo = r["GeoLocation"]
        return "geo " + "/".join(v for k, v in geo.items() if v)
    if r.get("MultiValueAnswer"):
        return "multivalue"
    if "CidrRoutingConfig" in r:
        return "ip-based"
    return None


def _record_row(account: models.Account, zone_id: str, zone_name: str, r: dict) -> dict:
    alias = r.get("AliasTarget") or {}
    return {
        "account_id": account.id,
        "account_name": account.name,
        "zone_id": zone_id,
        "zone_name": zone_name,
        "name": _clean_name(r["Name"]),
        "type": r["Type"],
        "ttl": r.get("TTL"),
        "values": [rr["Value"] for rr in r.get("ResourceRecords", [])],
        "alias_target": _clean_name(alias["DNSName"]) if alias.get("DNSName") else None,
        "evaluate_target_health": alias.get("EvaluateTargetHealth"),
        "set_identifier": r.get("SetIdentifier"),
        "routing": _routing(r),
        "health_check_id": r.get("HealthCheckId"),
    }


def list_records(account: models.Account, zone_id: str, zone_name: str | None = None) -> dict:
    client = _client(account)
    if zone_name is None:
        zone_name = _clean_name(client.get_hosted_zone(Id=zone_id)["HostedZone"]["Name"])
    records = []
    pages = client.get_paginator("list_resource_record_sets").paginate(
        HostedZoneId=zone_id, PaginationConfig={"MaxItems": MAX_RECORDS_PER_ZONE}
    )
    for page in pages:
        records.extend(_record_row(account, zone_id, zone_name, r) for r in page["ResourceRecordSets"])
    return {"truncated": len(records) >= MAX_RECORDS_PER_ZONE, "records": records}


def _records_for_account(account: models.Account) -> list[dict]:
    rows = []
    for zone in list_zones_for(account):
        rows.extend(list_records(account, zone["zone_id"], zone["name"])["records"])
    return rows


def _zone_error_row(account: models.Account, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "zone_id": "ERROR",
        "name": str(exc),
        "private": False,
        "comment": None,
        "record_count": 0,
        "vpcs": [],
    }


def _record_error_row(account: models.Account, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "zone_id": "ERROR",
        "zone_name": "",
        "name": str(exc),
        "type": "ERROR",
        "ttl": None,
        "values": [],
        "alias_target": None,
        "evaluate_target_health": None,
        "set_identifier": None,
        "routing": None,
        "health_check_id": None,
    }


def list_all_zones(db: Session) -> list[dict]:
    return account_fan_out(db, list_zones_for, _zone_error_row)


def list_all_records(db: Session) -> list[dict]:
    """Every record in every zone of every account — for search and the connections map."""
    return account_fan_out(db, _records_for_account, _record_error_row)
