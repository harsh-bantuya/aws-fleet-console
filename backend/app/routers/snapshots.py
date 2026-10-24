from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import snapshot_service
from ._common import get_account_or_404

router = APIRouter(prefix="/snapshots", tags=["snapshots"], dependencies=[CurrentUser])


@router.get("", response_model=list[schemas.SnapshotOut], dependencies=[Depends(require_permission("snapshots.view"))])
def all_snapshots(db: Session = Depends(get_db)):
    return snapshot_service.list_all_snapshots(db)


@router.get(
    "/accounts/{account_id}/regions/{region}",
    response_model=list[schemas.SnapshotOut],
    dependencies=[Depends(require_permission("snapshots.view"))],
)
def snapshots_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return snapshot_service.list_snapshots_for(account, region)


@router.post("/accounts/{account_id}/regions/{region}", dependencies=[Depends(require_permission("snapshots.create"))])
def create_snapshot(account_id: int, region: str, payload: schemas.SnapshotCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    snapshot_id = snapshot_service.create_snapshot(account, region, payload)
    return {"snapshot_id": snapshot_id}


@router.delete(
    "/accounts/{account_id}/regions/{region}/{snapshot_id}",
    dependencies=[Depends(require_permission("snapshots.delete"))],
)
def delete_snapshot(account_id: int, region: str, snapshot_id: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    snapshot_service.delete_snapshot(account, region, snapshot_id)
    return {"deleted": snapshot_id}
