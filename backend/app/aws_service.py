from sqlalchemy.orm import Session
from . import models
from .aws_client import get_client, fan_out
from .services import pricing_service


def _client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def _instance_name(tags: list[dict] | None) -> str | None:
    for tag in tags or []:
        if tag.get("Key") == "Name":
            return tag.get("Value")
    return None


def list_instances_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_instances")
    results = []
    for page in paginator.paginate():
        for reservation in page["Reservations"]:
            for inst in reservation["Instances"]:
                hourly, monthly = pricing_service.ec2_estimate(inst["InstanceType"], inst["State"]["Name"])
                results.append({
                    "account_id": account.id,
                    "account_name": account.name,
                    "region": region,
                    "instance_id": inst["InstanceId"],
                    "name": _instance_name(inst.get("Tags")),
                    "instance_type": inst["InstanceType"],
                    "state": inst["State"]["Name"],
                    "private_ip": inst.get("PrivateIpAddress"),
                    "public_ip": inst.get("PublicIpAddress"),
                    "key_name": inst.get("KeyName"),
                    "estimated_hourly_cost": hourly,
                    "estimated_monthly_cost": monthly,
                })
    return results


def _instance_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "instance_id": "ERROR",
        "name": str(exc),
        "instance_type": "-",
        "state": "error",
        "private_ip": None,
        "public_ip": None,
        "key_name": None,
        "estimated_hourly_cost": 0.0,
        "estimated_monthly_cost": 0.0,
    }


def list_all_instances(db: Session) -> list[dict]:
    """Fan out describe_instances across every enabled (account, region) pair in parallel."""
    return fan_out(db, list_instances_for, _instance_error_row)


def start_instance(account: models.Account, region: str, instance_id: str) -> str:
    client = _client(account, region)
    client.start_instances(InstanceIds=[instance_id])
    return "pending"


def stop_instance(account: models.Account, region: str, instance_id: str) -> str:
    client = _client(account, region)
    client.stop_instances(InstanceIds=[instance_id])
    return "stopping"
