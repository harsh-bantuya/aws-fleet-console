from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import keypair_service
from ._common import get_account_or_404

router = APIRouter(prefix="/keypairs", tags=["keypairs"], dependencies=[CurrentUser])


@router.get("", response_model=list[schemas.KeyPairOut], dependencies=[Depends(require_permission("keypairs.view"))])
def all_keypairs(db: Session = Depends(get_db)):
    return keypair_service.list_all_keypairs(db)


@router.get(
    "/accounts/{account_id}/regions/{region}",
    response_model=list[schemas.KeyPairOut],
    dependencies=[Depends(require_permission("keypairs.view"))],
)
def keypairs_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return keypair_service.list_keypairs_for(account, region)


@router.post(
    "/accounts/{account_id}/regions/{region}",
    response_model=schemas.KeyPairCreateResult,
    dependencies=[Depends(require_permission("keypairs.create"))],
)
def create_keypair(account_id: int, region: str, payload: schemas.KeyPairCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    result = keypair_service.create_keypair(account, region, payload.key_name)
    return schemas.KeyPairCreateResult(**result)


@router.post(
    "/accounts/{account_id}/regions/{region}/import",
    dependencies=[Depends(require_permission("keypairs.create"))],
)
def import_keypair(account_id: int, region: str, payload: schemas.KeyPairImport, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return keypair_service.import_keypair(account, region, payload)


@router.delete(
    "/accounts/{account_id}/regions/{region}/{key_name}",
    dependencies=[Depends(require_permission("keypairs.delete"))],
)
def delete_keypair(account_id: int, region: str, key_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    keypair_service.delete_keypair(account, region, key_name)
    return {"deleted": key_name}
