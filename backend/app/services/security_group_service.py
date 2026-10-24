from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def _flatten_rules(permissions: list[dict]) -> list[dict]:
    rules = []
    for perm in permissions or []:
        protocol = perm.get("IpProtocol", "-1")
        from_port = perm.get("FromPort")
        to_port = perm.get("ToPort")
        for r in perm.get("IpRanges", []):
            rules.append({
                "protocol": protocol,
                "from_port": from_port,
                "to_port": to_port,
                "cidr": r.get("CidrIp"),
                "description": r.get("Description"),
            })
        for r in perm.get("Ipv6Ranges", []):
            rules.append({
                "protocol": protocol,
                "from_port": from_port,
                "to_port": to_port,
                "cidr": r.get("CidrIpv6"),
                "description": r.get("Description"),
            })
        # Rules that reference another security group rather than a CIDR — surfaced
        # read-only (cidr: null) so nothing is hidden, but this simplified IP-rule
        # view only edits CIDR-based rules.
        for r in perm.get("UserIdGroupPairs", []):
            rules.append({
                "protocol": protocol,
                "from_port": from_port,
                "to_port": to_port,
                "cidr": None,
                "description": r.get("Description") or f"references security group {r.get('GroupId')}",
            })
    return rules


def list_security_groups_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_security_groups")
    results = []
    for page in paginator.paginate():
        for sg in page["SecurityGroups"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "group_id": sg["GroupId"],
                "group_name": sg.get("GroupName", ""),
                "description": sg.get("Description"),
                "vpc_id": sg.get("VpcId"),
                "inbound_rules": _flatten_rules(sg.get("IpPermissions")),
                "outbound_rules": _flatten_rules(sg.get("IpPermissionsEgress")),
            })
    return results


def _sg_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "group_id": "ERROR",
        "group_name": str(exc),
        "description": None,
        "vpc_id": None,
        "inbound_rules": [],
        "outbound_rules": [],
    }


def list_all_security_groups(db: Session) -> list[dict]:
    return fan_out(db, list_security_groups_for, _sg_error_row)


def _permission_dict(payload: schemas.SgRuleChange) -> dict:
    perm = {"IpProtocol": payload.protocol, "IpRanges": [{"CidrIp": payload.cidr, "Description": payload.description or ""}]}
    if payload.protocol != "-1":
        perm["FromPort"] = payload.from_port
        perm["ToPort"] = payload.to_port
    return perm


def add_rule(account: models.Account, region: str, group_id: str, payload: schemas.SgRuleChange) -> None:
    client = _client(account, region)
    permission = _permission_dict(payload)
    if payload.direction == "egress":
        client.authorize_security_group_egress(GroupId=group_id, IpPermissions=[permission])
    else:
        client.authorize_security_group_ingress(GroupId=group_id, IpPermissions=[permission])


def remove_rule(account: models.Account, region: str, group_id: str, payload: schemas.SgRuleChange) -> None:
    client = _client(account, region)
    permission = _permission_dict(payload)
    if payload.direction == "egress":
        client.revoke_security_group_egress(GroupId=group_id, IpPermissions=[permission])
    else:
        client.revoke_security_group_ingress(GroupId=group_id, IpPermissions=[permission])
