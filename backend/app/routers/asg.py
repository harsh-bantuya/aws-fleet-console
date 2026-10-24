from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import asg_service
from ._common import get_account_or_404

router = APIRouter(prefix="/asg", tags=["asg"], dependencies=[CurrentUser])


@router.get("/groups", response_model=list[schemas.AsgOut], dependencies=[Depends(require_permission("asg.view"))])
def all_asgs(db: Session = Depends(get_db)):
    return asg_service.list_all_asgs(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/groups",
    response_model=list[schemas.AsgOut],
    dependencies=[Depends(require_permission("asg.view"))],
)
def asgs_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return asg_service.list_asgs_for(account, region)


@router.get(
    "/accounts/{account_id}/regions/{region}/launch-templates",
    response_model=list[schemas.LaunchTemplateOut],
    dependencies=[Depends(require_permission("asg.view"))],
)
def launch_templates_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return asg_service.list_launch_templates_for(account, region)


@router.post("/accounts/{account_id}/regions/{region}/groups", dependencies=[Depends(require_permission("asg.create"))])
def create_asg(account_id: int, region: str, payload: schemas.AsgCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    asg_service.create_asg(account, region, payload)
    return {"created": payload.name}


@router.patch(
    "/accounts/{account_id}/regions/{region}/groups/{name}/capacity",
    dependencies=[Depends(require_permission("asg.modify"))],
)
def update_capacity(
    account_id: int, region: str, name: str, payload: schemas.AsgCapacityUpdate, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    asg_service.update_capacity(account, region, name, payload)
    return {"updated": name}


@router.delete(
    "/accounts/{account_id}/regions/{region}/groups/{name}",
    dependencies=[Depends(require_permission("asg.delete"))],
)
def delete_asg(account_id: int, region: str, name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    asg_service.delete_asg(account, region, name)
    return {"deleted": name}
