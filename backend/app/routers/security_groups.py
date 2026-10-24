from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import security_group_service
from ._common import get_account_or_404

router = APIRouter(prefix="/security-groups", tags=["security-groups"], dependencies=[CurrentUser])


@router.get(
    "", response_model=list[schemas.SecurityGroupOut], dependencies=[Depends(require_permission("security_groups.view"))]
)
def all_security_groups(db: Session = Depends(get_db)):
    return security_group_service.list_all_security_groups(db)


@router.get(
    "/accounts/{account_id}/regions/{region}",
    response_model=list[schemas.SecurityGroupOut],
    dependencies=[Depends(require_permission("security_groups.view"))],
)
def security_groups_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return security_group_service.list_security_groups_for(account, region)


@router.post(
    "/accounts/{account_id}/regions/{region}/{group_id}/rules",
    dependencies=[Depends(require_permission("security_groups.manage"))],
)
def add_rule(
    account_id: int, region: str, group_id: str, payload: schemas.SgRuleChange, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    security_group_service.add_rule(account, region, group_id, payload)
    return {"added": True}


@router.post(
    "/accounts/{account_id}/regions/{region}/{group_id}/rules/revoke",
    dependencies=[Depends(require_permission("security_groups.manage"))],
)
def revoke_rule(
    account_id: int, region: str, group_id: str, payload: schemas.SgRuleChange, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    security_group_service.remove_rule(account, region, group_id, payload)
    return {"revoked": True}
