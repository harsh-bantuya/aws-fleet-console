from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _asg_client(account: models.Account, region: str):
    return get_client(account, region, "autoscaling")


def _ec2_client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def list_asgs_for(account: models.Account, region: str) -> list[dict]:
    client = _asg_client(account, region)
    paginator = client.get_paginator("describe_auto_scaling_groups")
    results = []
    for page in paginator.paginate():
        for group in page["AutoScalingGroups"]:
            lt = group.get("LaunchTemplate")
            if not lt:
                mip = group.get("MixedInstancesPolicy") or {}
                lt = (mip.get("LaunchTemplate") or {}).get("LaunchTemplateSpecification")
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "name": group["AutoScalingGroupName"],
                "min_size": group["MinSize"],
                "max_size": group["MaxSize"],
                "desired_capacity": group["DesiredCapacity"],
                "instance_count": len(group.get("Instances", [])),
                "launch_template_name": lt.get("LaunchTemplateName") if lt else None,
            })
    return results


def _asg_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "name": "ERROR",
        "min_size": 0,
        "max_size": 0,
        "desired_capacity": 0,
        "instance_count": 0,
        "launch_template_name": str(exc),
    }


def list_all_asgs(db: Session) -> list[dict]:
    return fan_out(db, list_asgs_for, _asg_error_row)


def list_launch_templates_for(account: models.Account, region: str) -> list[dict]:
    client = _ec2_client(account, region)
    paginator = client.get_paginator("describe_launch_templates")
    results = []
    for page in paginator.paginate():
        for lt in page["LaunchTemplates"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "name": lt["LaunchTemplateName"],
                "template_id": lt["LaunchTemplateId"],
            })
    return results


def _lt_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "name": "ERROR",
        "template_id": str(exc),
    }


def list_all_launch_templates(db: Session) -> list[dict]:
    return fan_out(db, list_launch_templates_for, _lt_error_row)


def create_asg(account: models.Account, region: str, payload: schemas.AsgCreate) -> None:
    client = _asg_client(account, region)
    client.create_auto_scaling_group(
        AutoScalingGroupName=payload.name,
        LaunchTemplate={"LaunchTemplateName": payload.launch_template_name, "Version": "$Latest"},
        MinSize=payload.min_size,
        MaxSize=payload.max_size,
        DesiredCapacity=payload.desired_capacity,
        AvailabilityZones=payload.availability_zones,
    )


def update_capacity(account: models.Account, region: str, name: str, payload: schemas.AsgCapacityUpdate) -> None:
    client = _asg_client(account, region)
    kwargs = {}
    if payload.min_size is not None:
        kwargs["MinSize"] = payload.min_size
    if payload.max_size is not None:
        kwargs["MaxSize"] = payload.max_size
    if payload.desired_capacity is not None:
        kwargs["DesiredCapacity"] = payload.desired_capacity
    if kwargs:
        client.update_auto_scaling_group(AutoScalingGroupName=name, **kwargs)


def delete_asg(account: models.Account, region: str, name: str) -> None:
    client = _asg_client(account, region)
    # No ForceDelete: AWS refuses if the group still has instances, which is the
    # safe default — scale to 0 first if you actually want them terminated.
    client.delete_auto_scaling_group(AutoScalingGroupName=name)
