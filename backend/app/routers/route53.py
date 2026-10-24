from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import route53_service
from ._common import get_account_or_404

router = APIRouter(prefix="/route53", tags=["route53"], dependencies=[CurrentUser, Depends(require_permission("route53.view"))])


@router.get("/zones", response_model=list[schemas.Route53ZoneOut])
def all_zones(db: Session = Depends(get_db)):
    return route53_service.list_all_zones(db)


@router.get("/records", response_model=list[schemas.Route53RecordOut])
def all_records(db: Session = Depends(get_db)):
    """Every record across every zone and account (capped per zone) — used by search."""
    return route53_service.list_all_records(db)


@router.get("/accounts/{account_id}/zones/{zone_id}/records", response_model=schemas.Route53RecordPage)
def zone_records(account_id: int, zone_id: str, db: Session = Depends(get_db)):
    return route53_service.list_records(get_account_or_404(db, account_id), zone_id)
