"""Builds a per-(account, region) connection graph:

    DNS record --> load balancer --listener/rule--> target group --registers--> compute --network rule--> database

LB -> TG -> target edges are exact (they come straight from ELBv2). Compute -> database
edges are *inferred*: AWS has no API for "which instance talks to which DB", so an edge
means the database's security groups allow that resource in on the DB port — either by
referencing one of its security groups, or by a CIDR that contains its private IP. That's
"is allowed to connect", not "is connected"; the UI labels it that way.

Every LB/TG/ECS/EKS/RDS call is read-only. The graph is expensive to build (several API
calls per region, plus one per load balancer/listener/target group), so the assembled
result is cached in memory for a few minutes.
"""

import ipaddress
import threading
import time
from datetime import datetime, timezone

from botocore.exceptions import ClientError
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import get_client, fan_out
from . import ecs_service, eks_service, route53_service

CACHE_TTL_SECONDS = 300
# A rule allowing e.g. 10.0.0.0/8 technically admits every instance in it; past this
# width a CIDR match says nothing useful about who actually uses the DB, so skip it.
MIN_CIDR_PREFIX = 16

_LB_TYPES = {"application": "ALB", "network": "NLB", "gateway": "GWLB"}

_cache_lock = threading.Lock()
_cache: dict = {"at": 0.0, "generated_at": None, "regions": None}


def _name_tag(tags: list[dict] | None) -> str | None:
    return next((t["Value"] for t in tags or [] if t.get("Key") == "Name"), None)


def _tag(tags: list[dict] | None, key: str) -> str | None:
    return next((t["Value"] for t in tags or [] if t.get("Key") == key), None)


def _short(arn: str) -> str:
    return arn.rsplit("/", 1)[-1] if "/" in arn else arn.rsplit(":", 1)[-1]


class _Graph:
    def __init__(self):
        self.nodes: dict[str, dict] = {}
        self.edges: dict[tuple[str, str], dict] = {}

    def node(self, node_id: str, kind: str, column: str, label: str, sublabel: str = "", **meta) -> str:
        if node_id not in self.nodes:
            self.nodes[node_id] = {
                "id": node_id,
                "kind": kind,
                "column": column,
                "label": label,
                "sublabel": sublabel,
                "meta": {k: str(v) for k, v in meta.items() if v not in (None, "", [])},
            }
        return node_id

    def edge(self, source: str, target: str, kind: str, label: str) -> None:
        existing = self.edges.get((source, target))
        if existing is None:
            self.edges[(source, target)] = {"source": source, "target": target, "kind": kind, "labels": [label] if label else []}
        elif label and label not in existing["labels"]:
            existing["labels"].append(label)


def _paginate(client, op: str, key: str, **kwargs) -> list:
    out: list = []
    for page in client.get_paginator(op).paginate(**kwargs):
        out.extend(page[key])
    return out


def _port_allowed(perm: dict, port: int | None) -> bool:
    if perm.get("IpProtocol") == "-1":
        return True
    if perm.get("IpProtocol") not in ("tcp", "6") or port is None:
        return False
    return perm.get("FromPort", 0) <= port <= perm.get("ToPort", 65535)


def topology_for(account: models.Account, region: str) -> list[dict]:
    ec2 = get_client(account, region, "ec2")
    elb = get_client(account, region, "elbv2")
    rds = get_client(account, region, "rds")
    g = _Graph()

    # --- EC2 instances & security groups ---
    instances: dict[str, dict] = {}
    ip_to_instance: dict[str, str] = {}
    for res in _paginate(ec2, "describe_instances", "Reservations"):
        for inst in res["Instances"]:
            if inst["State"]["Name"] in ("terminated", "shutting-down"):
                continue
            instances[inst["InstanceId"]] = inst
            if inst.get("PrivateIpAddress"):
                ip_to_instance[inst["PrivateIpAddress"]] = inst["InstanceId"]

    security_groups = _paginate(ec2, "describe_security_groups", "SecurityGroups")
    sg_names = {sg["GroupId"]: sg.get("GroupName", "") for sg in security_groups}
    sg_rules = {sg["GroupId"]: sg.get("IpPermissions", []) for sg in security_groups}

    def ec2_node(instance_id: str) -> str:
        inst = instances.get(instance_id)
        if inst is None:  # registered in a TG but not visible (terminated / other account)
            return g.node(f"ec2:{instance_id}", "ec2", "compute", instance_id, "instance not found")
        tags = inst.get("Tags")
        eks_cluster = _tag(tags, "eks:cluster-name")
        return g.node(
            f"ec2:{instance_id}",
            "ec2",
            "compute",
            _name_tag(tags) or instance_id,
            " · ".join(filter(None, [instance_id if _name_tag(tags) else None, inst["InstanceType"], inst["State"]["Name"]])),
            instance_id=instance_id,
            private_ip=inst.get("PrivateIpAddress"),
            public_ip=inst.get("PublicIpAddress"),
            asg=_tag(tags, "aws:autoscaling:groupName"),
            eks_cluster=eks_cluster,
            security_groups=", ".join(s["GroupId"] for s in inst.get("SecurityGroups", [])),
        )

    # --- ECS services & EKS clusters (compute that isn't a plain instance) ---
    try:
        ecs_services = ecs_service.list_services_for(account, region)
    except ClientError:
        ecs_services = []  # no ECS permission or not enabled here — the rest of the graph still stands
    try:
        eks_clusters = eks_service.list_clusters_for(account, region)
    except ClientError:
        eks_clusters = []

    tg_owner: dict[str, str] = {}  # TG ARN -> compute node that registers its IP targets
    for s in ecs_services:
        nid = g.node(
            f"ecs:{s['service_arn']}",
            "ecs_service",
            "compute",
            s["service_name"],
            f"ECS · {s['cluster_name']} · {s['running_count']}/{s['desired_count']} tasks",
            cluster=s["cluster_name"],
            task_definition=s["task_definition"],
            launch_type=s["launch_type"],
            security_groups=", ".join(s["security_group_ids"]),
        )
        for tg_arn in s["target_group_arns"]:
            tg_owner[tg_arn] = nid
    for c in eks_clusters:
        g.node(
            f"eks:{c['cluster_name']}",
            "eks_cluster",
            "compute",
            c["cluster_name"],
            f"EKS {c['version'] or ''} · {len(c['nodegroup_names'])} node group{'' if len(c['nodegroup_names']) == 1 else 's'}",
            status=c["status"],
            vpc=c["vpc_id"],
            security_groups=", ".join(filter(None, [c["cluster_security_group_id"], *c["security_group_ids"]])),
        )

    # --- Load balancers, listeners & rules ---
    lbs = _paginate(elb, "describe_load_balancers", "LoadBalancers")
    lb_by_arn = {}
    for lb in lbs:
        lb_by_arn[lb["LoadBalancerArn"]] = g.node(
            f"lb:{lb['LoadBalancerArn']}",
            "load_balancer",
            "entry",
            lb["LoadBalancerName"],
            f"{_LB_TYPES.get(lb['Type'], lb['Type'])} · {lb['Scheme']}",
            dns_name=lb.get("DNSName"),
            state=(lb.get("State") or {}).get("Code"),
            vpc=lb.get("VpcId"),
        )

    def forward_targets(actions: list[dict]) -> list[str]:
        arns = []
        for a in actions:
            if a.get("Type") != "forward":
                continue
            if a.get("TargetGroupArn"):
                arns.append(a["TargetGroupArn"])
            for t in (a.get("ForwardConfig") or {}).get("TargetGroups", []):
                arns.append(t["TargetGroupArn"])
        return list(dict.fromkeys(arns))

    def rule_label(rule: dict) -> str:
        parts = []
        for cond in rule.get("Conditions", []):
            field = cond.get("Field")
            values = cond.get("Values") or (cond.get("HostHeaderConfig") or cond.get("PathPatternConfig") or {}).get("Values", [])
            if field in ("host-header", "path-pattern") and values:
                parts.append(", ".join(values))
        return " ".join(parts) or "rule"

    for lb in lbs:
        lb_id = lb_by_arn[lb["LoadBalancerArn"]]
        for listener in _paginate(elb, "describe_listeners", "Listeners", LoadBalancerArn=lb["LoadBalancerArn"]):
            listener_label = f"{listener.get('Protocol', '')}:{listener.get('Port', '')}"
            for tg_arn in forward_targets(listener.get("DefaultActions", [])):
                g.edge(lb_id, f"tg:{tg_arn}", "listener", listener_label)
            if lb["Type"] == "application":
                for rule in elb.describe_rules(ListenerArn=listener["ListenerArn"])["Rules"]:
                    if rule.get("IsDefault"):
                        continue
                    for tg_arn in forward_targets(rule.get("Actions", [])):
                        g.edge(lb_id, f"tg:{tg_arn}", "listener", f"{listener_label} {rule_label(rule)}")

    # --- Target groups & their registered targets ---
    tgs = _paginate(elb, "describe_target_groups", "TargetGroups")
    tg_tags: dict[str, list[dict]] = {}
    tg_arns = [tg["TargetGroupArn"] for tg in tgs]
    for i in range(0, len(tg_arns), 20):  # describe_tags takes at most 20 ARNs
        for d in elb.describe_tags(ResourceArns=tg_arns[i:i + 20])["TagDescriptions"]:
            tg_tags[d["ResourceArn"]] = d.get("Tags", [])

    for tg in tgs:
        arn = tg["TargetGroupArn"]
        # Target groups created by the AWS Load Balancer Controller belong to an EKS cluster.
        eks_owner = _tag(tg_tags.get(arn), "elbv2.k8s.aws/cluster")
        if eks_owner and f"eks:{eks_owner}" in g.nodes:
            tg_owner.setdefault(arn, f"eks:{eks_owner}")

        health = elb.describe_target_health(TargetGroupArn=arn)["TargetHealthDescriptions"]
        healthy = sum(1 for h in health if (h.get("TargetHealth") or {}).get("State") == "healthy")
        tg_id = g.node(
            f"tg:{arn}",
            "target_group",
            "target_group",
            tg["TargetGroupName"],
            f"{tg.get('Protocol') or tg.get('TargetType')}:{tg.get('Port', '')} · {healthy}/{len(health)} healthy",
            target_type=tg.get("TargetType"),
            health_check_path=tg.get("HealthCheckPath"),
            vpc=tg.get("VpcId"),
        )
        owner = tg_owner.get(arn)
        if owner:
            g.edge(tg_id, owner, "registers", f"{healthy}/{len(health)} healthy")

        for h in health:
            target = h["Target"]
            target_id = target["Id"]
            state = (h.get("TargetHealth") or {}).get("State", "unknown")
            label = f"{target.get('Port', '')} · {state}".strip(" ·")
            ttype = tg.get("TargetType")
            if ttype == "instance":
                g.edge(tg_id, ec2_node(target_id), "target", label)
            elif ttype == "ip":
                if target_id in ip_to_instance:
                    g.edge(tg_id, ec2_node(ip_to_instance[target_id]), "target", label)
                elif owner:
                    continue  # an ECS task / EKS pod IP — the owner edge above already covers it
                else:
                    g.edge(tg_id, g.node(f"ip:{target_id}", "ip", "compute", target_id, "IP target"), "target", label)
            elif ttype == "lambda":
                g.edge(tg_id, g.node(f"lambda:{target_id}", "lambda", "compute", _short(target_id), "Lambda"), "target", state)
            elif ttype == "alb":
                g.edge(tg_id, g.node(f"alb:{target_id}", "alb", "compute", _short(target_id.split("/app/")[-1].split("/")[0]), "forwards to ALB"), "target", label)

    # --- Databases, and which compute their security groups let in ---
    compute_sgs: dict[str, set[str]] = {}
    for inst_id, inst in instances.items():
        compute_sgs[f"ec2:{inst_id}"] = {s["GroupId"] for s in inst.get("SecurityGroups", [])}
    for s in ecs_services:
        compute_sgs[f"ecs:{s['service_arn']}"] = set(s["security_group_ids"])
    for c in eks_clusters:
        compute_sgs[f"eks:{c['cluster_name']}"] = set(filter(None, [c["cluster_security_group_id"], *c["security_group_ids"]]))

    for dbi in _paginate(rds, "describe_db_instances", "DBInstances"):
        endpoint = dbi.get("Endpoint") or {}
        port = endpoint.get("Port")
        db_sgs = [s["VpcSecurityGroupId"] for s in dbi.get("VpcSecurityGroups", []) if s.get("Status") == "active"]
        open_to_world = False

        sources: dict[str, str] = {}
        for sg_id in db_sgs:
            for perm in sg_rules.get(sg_id, []):
                if not _port_allowed(perm, port):
                    continue
                for pair in perm.get("UserIdGroupPairs", []):
                    src = pair.get("GroupId")
                    for compute_id, sgs in compute_sgs.items():
                        if src in sgs:
                            sources.setdefault(compute_id, f"{port} via {src} ({sg_names.get(src, '?')})")
                for rng in perm.get("IpRanges", []):
                    cidr = rng.get("CidrIp")
                    try:
                        net = ipaddress.ip_network(cidr, strict=False)
                    except (TypeError, ValueError):
                        continue
                    if net.prefixlen == 0:
                        open_to_world = True
                        continue
                    if net.prefixlen < MIN_CIDR_PREFIX:
                        continue
                    for ip, inst_id in ip_to_instance.items():
                        if ipaddress.ip_address(ip) in net:
                            sources.setdefault(f"ec2:{inst_id}", f"{port} via CIDR {cidr}")

        db_id = g.node(
            f"rds:{dbi['DBInstanceIdentifier']}",
            "rds",
            "database",
            dbi["DBInstanceIdentifier"],
            f"{dbi['Engine']} · {dbi['DBInstanceClass']} · {dbi['DBInstanceStatus']}",
            endpoint=endpoint.get("Address"),
            port=port,
            cluster=dbi.get("DBClusterIdentifier"),
            security_groups=", ".join(db_sgs),
            publicly_accessible="yes" if dbi.get("PubliclyAccessible") else None,
            open_to_internet="yes — a rule allows 0.0.0.0/0" if open_to_world else None,
        )
        for compute_id, reason in sources.items():
            if compute_id.startswith("ec2:"):
                ec2_node(compute_id[4:])
            g.edge(compute_id, db_id, "network", reason)

    return [{
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "error": None,
        "nodes": list(g.nodes.values()),
        "edges": [{"source": e["source"], "target": e["target"], "kind": e["kind"], "label": "; ".join(e["labels"])} for e in g.edges.values()],
    }]


def _error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "error": str(exc),
        "nodes": [],
        "edges": [],
    }


def _norm_host(value: str | None) -> str:
    # ELB alias targets come back as "dualstack.<lb dns>." — strip both decorations.
    v = (value or "").strip().lower().rstrip(".")
    return v[len("dualstack."):] if v.startswith("dualstack.") else v


def _attach_dns(db: Session, regions: list[dict]) -> None:
    """Add Route 53 records as a leading "dns" column, pointing at the load balancers,
    database endpoints, and public instance IPs they resolve to. Route 53 is global, so
    this runs once over the finished regional graphs; a record that targets LBs in several
    regions (latency/failover routing) shows up in each of those regions' graphs."""
    try:
        records = route53_service.list_all_records(db)
    except Exception:
        return  # no Route 53 access shouldn't cost anyone the rest of the map

    targets: dict[str, list[tuple[dict, str]]] = {}
    for region in regions:
        for node in region["nodes"]:
            host = {"load_balancer": "dns_name", "rds": "endpoint", "ec2": "public_ip"}.get(node["kind"])
            if host and node["meta"].get(host):
                targets.setdefault(_norm_host(node["meta"][host]), []).append((region, node["id"]))

    for rec in records:
        if rec["type"] not in ("A", "AAAA", "CNAME"):
            continue
        pointed_at = [rec["alias_target"]] if rec["alias_target"] else rec["values"]
        for value in pointed_at:
            for region, target_id in targets.get(_norm_host(value), []):
                node_id = f"dns:{rec['zone_id']}:{rec['name']}:{rec['type']}:{rec['set_identifier'] or ''}"
                if not any(n["id"] == node_id for n in region["nodes"]):
                    region["nodes"].append({
                        "id": node_id,
                        "kind": "dns_record",
                        "column": "dns",
                        "label": rec["name"],
                        "sublabel": " · ".join(filter(None, [rec["type"] + (" alias" if rec["alias_target"] else ""), rec["routing"], rec["zone_name"]])),
                        "meta": {k: str(v) for k, v in {
                            "zone": f"{rec['zone_name']} ({rec['zone_id']})",
                            "points_to": value,
                            "routing": rec["routing"],
                            "set_identifier": rec["set_identifier"],
                            "health_check": rec["health_check_id"],
                            "zone_account": rec["account_name"] if rec["account_id"] != region["account_id"] else None,
                        }.items() if v},
                    })
                if not any(e["source"] == node_id and e["target"] == target_id for e in region["edges"]):
                    region["edges"].append({"source": node_id, "target": target_id, "kind": "dns", "label": rec["routing"] or rec["type"]})


def invalidate_cache() -> None:
    """Called when accounts change, so a removed account's resources don't linger."""
    with _cache_lock:
        _cache.update(at=0.0, generated_at=None, regions=None)


def get_topology(db: Session, refresh: bool = False) -> dict:
    with _cache_lock:
        fresh = _cache["regions"] is not None and time.time() - _cache["at"] < CACHE_TTL_SECONDS
        if fresh and not refresh:
            return {"generated_at": _cache["generated_at"], "from_cache": True, "regions": _cache["regions"]}
    regions = fan_out(db, topology_for, _error_row)
    _attach_dns(db, regions)
    regions.sort(key=lambda r: (r["account_name"].lower(), r["region"]))
    generated_at = datetime.now(timezone.utc)
    with _cache_lock:
        _cache.update(at=time.time(), generated_at=generated_at, regions=regions)
    return {"generated_at": generated_at, "from_cache": False, "regions": regions}
