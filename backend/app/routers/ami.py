from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import ami_service
from ._common import get_account_or_404

router = APIRouter(prefix="/ami", tags=["ami"], dependencies=[CurrentUser])


@router.get("/images", response_model=list[schemas.AmiOut], dependencies=[Depends(require_permission("ami.view"))])
def all_amis(db: Session = Depends(get_db)):
    return ami_service.list_all_amis(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/images",
    response_model=list[schemas.AmiOut],
    dependencies=[Depends(require_permission("ami.view"))],
)
def amis_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return ami_service.list_amis_for(account, region)


@router.post("/accounts/{account_id}/regions/{region}/images", dependencies=[Depends(require_permission("ami.create"))])
def create_ami(account_id: int, region: str, payload: schemas.AmiCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    image_id = ami_service.create_ami(account, region, payload)
    return {"image_id": image_id}


@router.delete(
    "/accounts/{account_id}/regions/{region}/images/{image_id}",
    dependencies=[Depends(require_permission("ami.delete"))],
)
def deregister_ami(account_id: int, region: str, image_id: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    ami_service.deregister_ami(account, region, image_id)
    return {"deregistered": image_id}
