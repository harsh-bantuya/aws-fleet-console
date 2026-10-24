from sqlalchemy.orm import Session
from .. import models
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "eks")


def _cluster_names(client) -> list[str]:
    names: list[str] = []
    for page in client.get_paginator("list_clusters").paginate():
        names.extend(page["clusters"])
    return names


def list_clusters_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    results = []
    for name in _cluster_names(client):
        c = client.describe_cluster(name=name)["cluster"]
        vpc = c.get("resourcesVpcConfig") or {}
        nodegroups: list[str] = []
        for page in client.get_paginator("list_nodegroups").paginate(clusterName=name):
            nodegroups.extend(page["nodegroups"])
        results.append({
            "account_id": account.id,
            "account_name": account.name,
            "region": region,
            "cluster_name": name,
            "arn": c.get("arn", ""),
            "status": c.get("status", "UNKNOWN"),
            "version": c.get("version"),
            "platform_version": c.get("platformVersion"),
            "endpoint": c.get("endpoint"),
            "endpoint_public_access": vpc.get("endpointPublicAccess", False),
            "vpc_id": vpc.get("vpcId"),
            "cluster_security_group_id": vpc.get("clusterSecurityGroupId"),
            "security_group_ids": vpc.get("securityGroupIds", []),
            "nodegroup_names": nodegroups,
            "created_at": c.get("createdAt"),
        })
    return results


def list_nodegroups_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    results = []
    for cluster in _cluster_names(client):
        for page in client.get_paginator("list_nodegroups").paginate(clusterName=cluster):
            for ng_name in page["nodegroups"]:
                ng = client.describe_nodegroup(clusterName=cluster, nodegroupName=ng_name)["nodegroup"]
                scaling = ng.get("scalingConfig") or {}
                results.append({
                    "account_id": account.id,
                    "account_name": account.name,
                    "region": region,
                    "cluster_name": cluster,
                    "nodegroup_name": ng_name,
                    "status": ng.get("status", "UNKNOWN"),
                    "version": ng.get("version"),
                    "instance_types": ng.get("instanceTypes") or [],
                    "capacity_type": ng.get("capacityType"),
                    "ami_type": ng.get("amiType"),
                    "min_size": scaling.get("minSize", 0),
                    "max_size": scaling.get("maxSize", 0),
                    "desired_size": scaling.get("desiredSize", 0),
                    "asg_names": [a["name"] for a in (ng.get("resources") or {}).get("autoScalingGroups", [])],
                })
    return results


def _cluster_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_name": "ERROR",
        "arn": str(exc),
        "status": "error",
        "version": None,
        "platform_version": None,
        "endpoint": None,
        "endpoint_public_access": False,
        "vpc_id": None,
        "cluster_security_group_id": None,
        "security_group_ids": [],
        "nodegroup_names": [],
        "created_at": None,
    }


def _nodegroup_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_name": "-",
        "nodegroup_name": "ERROR",
        "status": str(exc),
        "version": None,
        "instance_types": [],
        "capacity_type": None,
        "ami_type": None,
        "min_size": 0,
        "max_size": 0,
        "desired_size": 0,
        "asg_names": [],
    }


def list_all_clusters(db: Session) -> list[dict]:
    return fan_out(db, list_clusters_for, _cluster_error_row)


def list_all_nodegroups(db: Session) -> list[dict]:
    return fan_out(db, list_nodegroups_for, _nodegroup_error_row)
