from sqlalchemy.orm import Session
from .. import models
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "ecs")


def _chunks(items: list, size: int):
    for i in range(0, len(items), size):
        yield items[i:i + size]


def _short_arn(arn: str | None) -> str | None:
    # arn:aws:ecs:region:acct:task-definition/web:42 -> web:42
    return arn.rsplit("/", 1)[-1] if arn else None


def _cluster_arns(client) -> list[str]:
    arns: list[str] = []
    for page in client.get_paginator("list_clusters").paginate():
        arns.extend(page["clusterArns"])
    return arns


def list_clusters_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    results = []
    for batch in _chunks(_cluster_arns(client), 100):
        for c in client.describe_clusters(clusters=batch)["clusters"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "cluster_name": c["clusterName"],
                "cluster_arn": c["clusterArn"],
                "status": c.get("status", "UNKNOWN"),
                "active_services": c.get("activeServicesCount", 0),
                "running_tasks": c.get("runningTasksCount", 0),
                "pending_tasks": c.get("pendingTasksCount", 0),
                "container_instances": c.get("registeredContainerInstancesCount", 0),
                "capacity_providers": c.get("capacityProviders", []),
            })
    return results


def _service_row(account: models.Account, region: str, cluster_name: str, s: dict) -> dict:
    primary = next((d for d in s.get("deployments", []) if d.get("status") == "PRIMARY"), {})
    awsvpc = (s.get("networkConfiguration") or {}).get("awsvpcConfiguration") or {}
    strategy = s.get("capacityProviderStrategy") or []
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_name": cluster_name,
        "service_name": s["serviceName"],
        "service_arn": s["serviceArn"],
        "status": s.get("status", "UNKNOWN"),
        "desired_count": s.get("desiredCount", 0),
        "running_count": s.get("runningCount", 0),
        "pending_count": s.get("pendingCount", 0),
        # Services on a capacity provider strategy report no launchType.
        "launch_type": s.get("launchType") or ", ".join(p["capacityProvider"] for p in strategy) or None,
        "task_definition": _short_arn(s.get("taskDefinition")),
        "rollout_state": primary.get("rolloutState"),
        "target_group_arns": [lb["targetGroupArn"] for lb in s.get("loadBalancers", []) if lb.get("targetGroupArn")],
        "security_group_ids": awsvpc.get("securityGroups", []),
        "subnet_ids": awsvpc.get("subnets", []),
        "created_at": s.get("createdAt"),
    }


def list_services_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    results = []
    for cluster_arn in _cluster_arns(client):
        cluster_name = cluster_arn.rsplit("/", 1)[-1]
        service_arns: list[str] = []
        for page in client.get_paginator("list_services").paginate(cluster=cluster_arn):
            service_arns.extend(page["serviceArns"])
        for batch in _chunks(service_arns, 10):  # describe_services takes at most 10
            for s in client.describe_services(cluster=cluster_arn, services=batch)["services"]:
                results.append(_service_row(account, region, cluster_name, s))
    return results


def _cluster_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_name": "ERROR",
        "cluster_arn": str(exc),
        "status": "error",
        "active_services": 0,
        "running_tasks": 0,
        "pending_tasks": 0,
        "container_instances": 0,
        "capacity_providers": [],
    }


def _service_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_name": "-",
        "service_name": "ERROR",
        "service_arn": str(exc),
        "status": "error",
        "desired_count": 0,
        "running_count": 0,
        "pending_count": 0,
        "launch_type": None,
        "task_definition": None,
        "rollout_state": None,
        "target_group_arns": [],
        "security_group_ids": [],
        "subnet_ids": [],
        "created_at": None,
    }


def list_all_clusters(db: Session) -> list[dict]:
    return fan_out(db, list_clusters_for, _cluster_error_row)


def list_all_services(db: Session) -> list[dict]:
    return fan_out(db, list_services_for, _service_error_row)
