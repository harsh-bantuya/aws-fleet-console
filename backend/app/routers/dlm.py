from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import dlm_service
from ._common import get_account_or_404

router = APIRouter(prefix="/dlm", tags=["dlm"], dependencies=[CurrentUser])


@router.get("/policies", response_model=list[schemas.DlmPolicyOut], dependencies=[Depends(require_permission("dlm.view"))])
def all_policies(db: Session = Depends(get_db)):
    return dlm_service.list_all_policies(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/policies",
    response_model=list[schemas.DlmPolicyOut],
    dependencies=[Depends(require_permission("dlm.view"))],
)
def policies_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return dlm_service.list_policies_for(account, region)


@router.post("/accounts/{account_id}/regions/{region}/policies", dependencies=[Depends(require_permission("dlm.create"))])
def create_policy(account_id: int, region: str, payload: schemas.DlmPolicyCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    policy_id = dlm_service.create_policy(account, region, payload)
    return {"policy_id": policy_id}


@router.patch(
    "/accounts/{account_id}/regions/{region}/policies/{policy_id}/state",
    dependencies=[Depends(require_permission("dlm.modify"))],
)
def update_policy_state(
    account_id: int, region: str, policy_id: str, payload: schemas.DlmPolicyStateUpdate, db: Session = Depends(get_db)
):
    account = get_account_or_404(db, account_id)
    dlm_service.update_policy_state(account, region, policy_id, payload.state)
    return {"policy_id": policy_id, "state": payload.state}


@router.delete(
    "/accounts/{account_id}/regions/{region}/policies/{policy_id}",
    dependencies=[Depends(require_permission("dlm.delete"))],
)
def delete_policy(account_id: int, region: str, policy_id: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    dlm_service.delete_policy(account, region, policy_id)
    return {"deleted": policy_id}
