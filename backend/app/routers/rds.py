from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import rds_service
from ._common import get_account_or_404

router = APIRouter(prefix="/rds", tags=["rds"], dependencies=[CurrentUser])


@router.get("/instances", response_model=list[schemas.RdsInstanceOut], dependencies=[Depends(require_permission("rds.view"))])
def all_instances(db: Session = Depends(get_db)):
    return rds_service.list_all_instances(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/instances",
    response_model=list[schemas.RdsInstanceOut],
    dependencies=[Depends(require_permission("rds.view"))],
)
def instances_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return rds_service.list_instances_for(account, region)


@router.post("/accounts/{account_id}/regions/{region}/instances", dependencies=[Depends(require_permission("rds.create"))])
def create_instance(account_id: int, region: str, payload: schemas.RdsInstanceCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.create_instance(account, region, payload)
    return {"created": payload.db_instance_identifier}


@router.patch(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}",
    dependencies=[Depends(require_permission("rds.modify"))],
)
def modify_instance(
    account_id: int, region: str, identifier: str, payload: schemas.RdsInstanceModify, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    rds_service.modify_instance(account, region, identifier, payload)
    return {"modified": identifier}


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}/start",
    dependencies=[Depends(require_permission("rds.start_stop"))],
)
def start_instance(account_id: int, region: str, identifier: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.start_instance(account, region, identifier)
    return {"started": identifier}


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}/stop",
    dependencies=[Depends(require_permission("rds.start_stop"))],
)
def stop_instance(account_id: int, region: str, identifier: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.stop_instance(account, region, identifier)
    return {"stopped": identifier}


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}/reboot",
    dependencies=[Depends(require_permission("rds.start_stop"))],
)
def reboot_instance(account_id: int, region: str, identifier: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.reboot_instance(account, region, identifier)
    return {"rebooted": identifier}


@router.delete(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}",
    dependencies=[Depends(require_permission("rds.delete"))],
)
def delete_instance(
    account_id: int, region: str, identifier: str, payload: schemas.RdsInstanceDelete, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    rds_service.delete_instance(account, region, identifier, payload)
    return {"deleted": identifier}


@router.get("/clusters", response_model=list[schemas.RdsClusterOut], dependencies=[Depends(require_permission("rds.view"))])
def all_clusters(db: Session = Depends(get_db)):
    return rds_service.list_all_clusters(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/clusters",
    response_model=list[schemas.RdsClusterOut],
    dependencies=[Depends(require_permission("rds.view"))],
)
def clusters_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return rds_service.list_clusters_for(account, region)


@router.get("/snapshots", response_model=list[schemas.RdsSnapshotOut], dependencies=[Depends(require_permission("rds.view"))])
def all_snapshots(db: Session = Depends(get_db)):
    return rds_service.list_all_snapshots(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/snapshots",
    response_model=list[schemas.RdsSnapshotOut],
    dependencies=[Depends(require_permission("rds.view"))],
)
def snapshots_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return rds_service.list_snapshots_for(account, region)


@router.post(
    "/accounts/{account_id}/regions/{region}/snapshots",
    dependencies=[Depends(require_permission("rds.create"))],
)
def create_snapshot(account_id: int, region: str, payload: schemas.RdsSnapshotCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.create_snapshot(account, region, payload)
    return {"created": payload.snapshot_id}


@router.delete(
    "/accounts/{account_id}/regions/{region}/snapshots/{snapshot_id}",
    dependencies=[Depends(require_permission("rds.delete"))],
)
def delete_snapshot(account_id: int, region: str, snapshot_id: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.delete_snapshot(account, region, snapshot_id)
    return {"deleted": snapshot_id}


@router.post(
    "/accounts/{account_id}/regions/{region}/snapshots/{snapshot_id}/restore",
    dependencies=[Depends(require_permission("rds.create"))],
)
def restore_from_snapshot(
    account_id: int,
    region: str,
    snapshot_id: str,
    payload: schemas.RdsRestoreFromSnapshot,
    db: Session = Depends(get_db),
):
    account = get_account_or_404(db, account_id)
    payload.snapshot_id = snapshot_id
    rds_service.restore_from_snapshot(account, region, payload)
    return {"restoring": payload.new_db_instance_identifier}


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}/read-replica",
    dependencies=[Depends(require_permission("rds.create"))],
)
def create_read_replica(
    account_id: int, region: str, identifier: str, payload: schemas.RdsReplicaCreate, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    payload.source_db_instance_identifier = identifier
    rds_service.create_read_replica(account, region, payload)
    return {"created": payload.replica_identifier}


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{identifier}/promote",
    dependencies=[Depends(require_permission("rds.modify"))],
)
def promote_read_replica(account_id: int, region: str, identifier: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    rds_service.promote_read_replica(account, region, identifier)
    return {"promoted": identifier}
