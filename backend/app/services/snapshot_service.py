from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def list_snapshots_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    paginator = client.get_paginator("describe_snapshots")
    results = []
    for page in paginator.paginate(OwnerIds=["self"]):
        for snap in page["Snapshots"]:
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "snapshot_id": snap["SnapshotId"],
                "volume_id": snap.get("VolumeId"),
                "state": snap["State"],
                "progress": snap.get("Progress"),
                "start_time": snap["StartTime"].isoformat() if snap.get("StartTime") else None,
                "volume_size": snap.get("VolumeSize"),
                "description": snap.get("Description"),
            })
    return results


def _snapshot_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "snapshot_id": "ERROR",
        "volume_id": None,
        "state": "error",
        "progress": None,
        "start_time": None,
        "volume_size": None,
        "description": str(exc),
    }


def list_all_snapshots(db: Session) -> list[dict]:
    return fan_out(db, list_snapshots_for, _snapshot_error_row)


def create_snapshot(account: models.Account, region: str, payload: schemas.SnapshotCreate) -> str:
    client = _client(account, region)
    resp = client.create_snapshot(VolumeId=payload.volume_id, Description=payload.description or "")
    return resp["SnapshotId"]


def delete_snapshot(account: models.Account, region: str, snapshot_id: str) -> None:
    client = _client(account, region)
    client.delete_snapshot(SnapshotId=snapshot_id)
