from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out
from . import pricing_service


def _client(account: models.Account, region: str):
    return get_client(account, region, "rds")


def list_instances_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_db_instances")
    results = []
    for page in paginator.paginate():
        for db in page["DBInstances"]:
            endpoint = db.get("Endpoint") or {}
            hourly, monthly = pricing_service.rds_estimate(
                db["DBInstanceClass"], db.get("MultiAZ", False), db.get("AllocatedStorage"), db["DBInstanceStatus"]
            )
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "db_instance_identifier": db["DBInstanceIdentifier"],
                "engine": db["Engine"],
                "engine_version": db.get("EngineVersion"),
                "instance_class": db["DBInstanceClass"],
                "status": db["DBInstanceStatus"],
                "allocated_storage": db.get("AllocatedStorage"),
                "multi_az": db.get("MultiAZ", False),
                "publicly_accessible": db.get("PubliclyAccessible", False),
                "endpoint_address": endpoint.get("Address"),
                "endpoint_port": endpoint.get("Port"),
                "is_replica": bool(db.get("ReadReplicaSourceDBInstanceIdentifier")),
                "source_db_instance_identifier": db.get("ReadReplicaSourceDBInstanceIdentifier"),
                "estimated_hourly_cost": hourly,
                "estimated_monthly_cost": monthly,
            })
    return results


def _instance_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "db_instance_identifier": "ERROR",
        "engine": "-",
        "engine_version": None,
        "instance_class": "-",
        "status": "error",
        "allocated_storage": None,
        "multi_az": False,
        "publicly_accessible": False,
        "endpoint_address": None,
        "endpoint_port": None,
        "is_replica": False,
        "source_db_instance_identifier": str(exc),
        "estimated_hourly_cost": 0.0,
        "estimated_monthly_cost": 0.0,
    }


def list_all_instances(db: Session) -> list[dict]:
    return fan_out(db, list_instances_for, _instance_error_row)


def list_clusters_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_db_clusters")
    results = []
    for page in paginator.paginate():
        for cluster in page["DBClusters"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "cluster_identifier": cluster["DBClusterIdentifier"],
                "engine": cluster["Engine"],
                "status": cluster["Status"],
                "member_identifiers": [m["DBInstanceIdentifier"] for m in cluster.get("DBClusterMembers", [])],
            })
    return results


def _cluster_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "cluster_identifier": "ERROR",
        "engine": "-",
        "status": "error",
        "member_identifiers": [str(exc)],
    }


def list_all_clusters(db: Session) -> list[dict]:
    return fan_out(db, list_clusters_for, _cluster_error_row)


def create_instance(account: models.Account, region: str, payload: schemas.RdsInstanceCreate) -> None:
    client = _client(account, region)
    kwargs = dict(
        DBInstanceIdentifier=payload.db_instance_identifier,
        Engine=payload.engine,
        DBInstanceClass=payload.instance_class,
        AllocatedStorage=payload.allocated_storage,
        MasterUsername=payload.master_username,
        MasterUserPassword=payload.master_password,
        MultiAZ=payload.multi_az,
        PubliclyAccessible=payload.publicly_accessible,
    )
    if payload.engine_version:
        kwargs["EngineVersion"] = payload.engine_version
    if payload.db_name:
        kwargs["DBName"] = payload.db_name
    if payload.vpc_security_group_ids:
        kwargs["VpcSecurityGroupIds"] = payload.vpc_security_group_ids
    client.create_db_instance(**kwargs)


def modify_instance(account: models.Account, region: str, identifier: str, payload: schemas.RdsInstanceModify) -> None:
    client = _client(account, region)
    kwargs = {"DBInstanceIdentifier": identifier, "ApplyImmediately": payload.apply_immediately}
    if payload.instance_class is not None:
        kwargs["DBInstanceClass"] = payload.instance_class
    if payload.allocated_storage is not None:
        kwargs["AllocatedStorage"] = payload.allocated_storage
    if payload.multi_az is not None:
        kwargs["MultiAZ"] = payload.multi_az
    client.modify_db_instance(**kwargs)


def start_instance(account: models.Account, region: str, identifier: str) -> None:
    _client(account, region).start_db_instance(DBInstanceIdentifier=identifier)


def stop_instance(account: models.Account, region: str, identifier: str) -> None:
    _client(account, region).stop_db_instance(DBInstanceIdentifier=identifier)


def reboot_instance(account: models.Account, region: str, identifier: str) -> None:
    _client(account, region).reboot_db_instance(DBInstanceIdentifier=identifier)


def delete_instance(account: models.Account, region: str, identifier: str, payload: schemas.RdsInstanceDelete) -> None:
    client = _client(account, region)
    kwargs = {"DBInstanceIdentifier": identifier, "SkipFinalSnapshot": payload.skip_final_snapshot}
    if not payload.skip_final_snapshot:
        kwargs["FinalDBSnapshotIdentifier"] = payload.final_snapshot_identifier
    client.delete_db_instance(**kwargs)


def list_snapshots_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_db_snapshots")
    results = []
    for page in paginator.paginate():
        for snap in page["DBSnapshots"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "snapshot_id": snap["DBSnapshotIdentifier"],
                "db_instance_identifier": snap["DBInstanceIdentifier"],
                "status": snap["Status"],
                "engine": snap.get("Engine"),
                "snapshot_type": snap.get("SnapshotType"),
                "created_at": snap["SnapshotCreateTime"].isoformat() if snap.get("SnapshotCreateTime") else None,
                "allocated_storage": snap.get("AllocatedStorage"),
            })
    return results


def _snapshot_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "snapshot_id": "ERROR",
        "db_instance_identifier": "-",
        "status": "error",
        "engine": None,
        "snapshot_type": None,
        "created_at": None,
        "allocated_storage": None,
    }


def list_all_snapshots(db: Session) -> list[dict]:
    return fan_out(db, list_snapshots_for, _snapshot_error_row)


def create_snapshot(account: models.Account, region: str, payload: schemas.RdsSnapshotCreate) -> None:
    _client(account, region).create_db_snapshot(
        DBInstanceIdentifier=payload.db_instance_identifier,
        DBSnapshotIdentifier=payload.snapshot_id,
    )


def delete_snapshot(account: models.Account, region: str, snapshot_id: str) -> None:
    _client(account, region).delete_db_snapshot(DBSnapshotIdentifier=snapshot_id)


def restore_from_snapshot(account: models.Account, region: str, payload: schemas.RdsRestoreFromSnapshot) -> None:
    client = _client(account, region)
    kwargs = {
        "DBInstanceIdentifier": payload.new_db_instance_identifier,
        "DBSnapshotIdentifier": payload.snapshot_id,
    }
    if payload.instance_class:
        kwargs["DBInstanceClass"] = payload.instance_class
    if payload.multi_az is not None:
        kwargs["MultiAZ"] = payload.multi_az
    client.restore_db_instance_from_db_snapshot(**kwargs)


def create_read_replica(account: models.Account, region: str, payload: schemas.RdsReplicaCreate) -> None:
    client = _client(account, region)
    kwargs = {
        "DBInstanceIdentifier": payload.replica_identifier,
        "SourceDBInstanceIdentifier": payload.source_db_instance_identifier,
    }
    if payload.instance_class:
        kwargs["DBInstanceClass"] = payload.instance_class
    client.create_db_instance_read_replica(**kwargs)


def promote_read_replica(account: models.Account, region: str, identifier: str) -> None:
    _client(account, region).promote_read_replica(DBInstanceIdentifier=identifier)
