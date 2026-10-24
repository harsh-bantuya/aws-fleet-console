from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas, aws_service
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ._common import get_account_or_404 as _get_account_or_404

router = APIRouter(prefix="/ec2", tags=["ec2"], dependencies=[CurrentUser])


@router.get("/instances", response_model=list[schemas.InstanceOut], dependencies=[Depends(require_permission("ec2.view"))])
def all_instances(db: Session = Depends(get_db)):
    """Aggregated EC2 instances across every enabled account/region — the 'centralized view'."""
    return aws_service.list_all_instances(db)


@router.get(
    "/accounts/{account_id}/regions/{region}/instances",
    response_model=list[schemas.InstanceOut],
    dependencies=[Depends(require_permission("ec2.view"))],
)
def instances_for_account_region(account_id: int, region: str, db: Session = Depends(get_db)):
    account = _get_account_or_404(db, account_id)
    return aws_service.list_instances_for(account, region)


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{instance_id}/start",
    response_model=schemas.InstanceActionResult,
    dependencies=[Depends(require_permission("ec2.start_stop"))],
)
def start_instance(account_id: int, region: str, instance_id: str, db: Session = Depends(get_db)):
    account = _get_account_or_404(db, account_id)
    state = aws_service.start_instance(account, region, instance_id)
    return schemas.InstanceActionResult(
        instance_id=instance_id, account_id=account_id, region=region, action="start", result_state=state
    )


@router.post(
    "/accounts/{account_id}/regions/{region}/instances/{instance_id}/stop",
    response_model=schemas.InstanceActionResult,
    dependencies=[Depends(require_permission("ec2.start_stop"))],
)
def stop_instance(account_id: int, region: str, instance_id: str, db: Session = Depends(get_db)):
    account = _get_account_or_404(db, account_id)
    state = aws_service.stop_instance(account, region, instance_id)
    return schemas.InstanceActionResult(
        instance_id=instance_id, account_id=account_id, region=region, action="stop", result_state=state
    )
