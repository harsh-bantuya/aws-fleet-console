from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_admin, require_permission
from ..database import get_db
from ..services import iam_service
from ._common import get_account_or_404

# IAM users/groups/roles/policies can grant AWS-wide access (a user with
# AdministratorAccess attached is a full account takeover), so every mutation here
# is hardcoded to Admin-only via require_admin — same reasoning and same pattern as
# routers/accounts.py's credential management, and deliberately NOT delegable
# through the custom permission matrix. Viewing is gated by the ordinary "iam.view"
# permission so Operators/Viewers can still audit what's there.
router = APIRouter(prefix="/iam", tags=["iam"], dependencies=[CurrentUser])


# --- users ---


@router.get("/users", response_model=list[schemas.IamUserOut], dependencies=[Depends(require_permission("iam.view"))])
def list_users(db: Session = Depends(get_db)):
    return iam_service.list_all_users(db)


@router.post("/accounts/{account_id}/users", response_model=schemas.IamUserOut, dependencies=[Depends(require_admin)])
def create_user(account_id: int, payload: schemas.IamUserCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return iam_service.create_user(account, payload.user_name, payload.groups)


@router.delete("/accounts/{account_id}/users/{user_name}", dependencies=[Depends(require_admin)])
def delete_user(account_id: int, user_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.delete_user(account, user_name)
    return {"deleted": user_name}


@router.post("/accounts/{account_id}/users/{user_name}/groups", dependencies=[Depends(require_admin)])
def add_user_to_group(account_id: int, user_name: str, payload: schemas.IamGroupMembership, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.add_user_to_group(account, user_name, payload.group_name)
    return {"added": payload.group_name}


@router.delete("/accounts/{account_id}/users/{user_name}/groups/{group_name}", dependencies=[Depends(require_admin)])
def remove_user_from_group(account_id: int, user_name: str, group_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.remove_user_from_group(account, user_name, group_name)
    return {"removed": group_name}


@router.post("/accounts/{account_id}/users/{user_name}/policies", dependencies=[Depends(require_admin)])
def attach_user_policy(account_id: int, user_name: str, payload: schemas.IamPolicyAttach, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.attach_user_policy(account, user_name, payload.policy_arn)
    return {"attached": payload.policy_arn}


@router.delete("/accounts/{account_id}/users/{user_name}/policies/{policy_arn:path}", dependencies=[Depends(require_admin)])
def detach_user_policy(account_id: int, user_name: str, policy_arn: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.detach_user_policy(account, user_name, policy_arn)
    return {"detached": policy_arn}


@router.post(
    "/accounts/{account_id}/users/{user_name}/access-keys",
    response_model=schemas.IamAccessKeyCreateResult,
    dependencies=[Depends(require_admin)],
)
def create_access_key(account_id: int, user_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return iam_service.create_access_key(account, user_name)


@router.patch("/accounts/{account_id}/users/{user_name}/access-keys/{access_key_id}", dependencies=[Depends(require_admin)])
def set_access_key_status(account_id: int, user_name: str, access_key_id: str, payload: schemas.IamAccessKeyStatusUpdate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.set_access_key_status(account, user_name, access_key_id, payload.status)
    return {"status": payload.status}


@router.delete("/accounts/{account_id}/users/{user_name}/access-keys/{access_key_id}", dependencies=[Depends(require_admin)])
def delete_access_key(account_id: int, user_name: str, access_key_id: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.delete_access_key(account, user_name, access_key_id)
    return {"deleted": access_key_id}


# --- groups ---


@router.get("/groups", response_model=list[schemas.IamGroupOut], dependencies=[Depends(require_permission("iam.view"))])
def list_groups(db: Session = Depends(get_db)):
    return iam_service.list_all_groups(db)


@router.post("/accounts/{account_id}/groups", response_model=schemas.IamGroupOut, dependencies=[Depends(require_admin)])
def create_group(account_id: int, payload: schemas.IamGroupCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return iam_service.create_group(account, payload.group_name)


@router.delete("/accounts/{account_id}/groups/{group_name}", dependencies=[Depends(require_admin)])
def delete_group(account_id: int, group_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.delete_group(account, group_name)
    return {"deleted": group_name}


@router.post("/accounts/{account_id}/groups/{group_name}/policies", dependencies=[Depends(require_admin)])
def attach_group_policy(account_id: int, group_name: str, payload: schemas.IamPolicyAttach, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.attach_group_policy(account, group_name, payload.policy_arn)
    return {"attached": payload.policy_arn}


@router.delete("/accounts/{account_id}/groups/{group_name}/policies/{policy_arn:path}", dependencies=[Depends(require_admin)])
def detach_group_policy(account_id: int, group_name: str, policy_arn: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.detach_group_policy(account, group_name, policy_arn)
    return {"detached": policy_arn}


# --- roles ---


@router.get("/roles", response_model=list[schemas.IamRoleOut], dependencies=[Depends(require_permission("iam.view"))])
def list_roles(db: Session = Depends(get_db)):
    return iam_service.list_all_roles(db)


@router.post("/accounts/{account_id}/roles", response_model=schemas.IamRoleOut, dependencies=[Depends(require_admin)])
def create_role(account_id: int, payload: schemas.IamRoleCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return iam_service.create_role(account, payload.role_name, payload.trust_policy, payload.description)


@router.delete("/accounts/{account_id}/roles/{role_name}", dependencies=[Depends(require_admin)])
def delete_role(account_id: int, role_name: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.delete_role(account, role_name)
    return {"deleted": role_name}


@router.post("/accounts/{account_id}/roles/{role_name}/policies", dependencies=[Depends(require_admin)])
def attach_role_policy(account_id: int, role_name: str, payload: schemas.IamPolicyAttach, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.attach_role_policy(account, role_name, payload.policy_arn)
    return {"attached": payload.policy_arn}


@router.delete("/accounts/{account_id}/roles/{role_name}/policies/{policy_arn:path}", dependencies=[Depends(require_admin)])
def detach_role_policy(account_id: int, role_name: str, policy_arn: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.detach_role_policy(account, role_name, policy_arn)
    return {"detached": policy_arn}


# --- customer-managed policies ---


@router.get("/policies", response_model=list[schemas.IamPolicyOut], dependencies=[Depends(require_permission("iam.view"))])
def list_policies(db: Session = Depends(get_db)):
    return iam_service.list_all_customer_policies(db)


@router.post("/accounts/{account_id}/policies", response_model=schemas.IamPolicyOut, dependencies=[Depends(require_admin)])
def create_policy(account_id: int, payload: schemas.IamPolicyCreate, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    return iam_service.create_policy(account, payload.policy_name, payload.document, payload.description)


@router.delete("/accounts/{account_id}/policies/{policy_arn:path}", dependencies=[Depends(require_admin)])
def delete_policy(account_id: int, policy_arn: str, db: Session = Depends(get_db)):
    account = get_account_or_404(db, account_id)
    iam_service.delete_policy(account, policy_arn)
    return {"deleted": policy_arn}


@router.get(
    "/accounts/{account_id}/policies/search",
    response_model=list[schemas.IamManagedPolicySummary],
    dependencies=[Depends(require_permission("iam.view"))],
)
def search_managed_policies(account_id: int, q: str = "", db: Session = Depends(get_db)):
    """Search-as-you-type picker across AWS managed policies plus this account's own
    customer-managed ones — used when attaching a policy to a user/group/role."""
    account = get_account_or_404(db, account_id)
    return iam_service.search_managed_policies(account, q)
