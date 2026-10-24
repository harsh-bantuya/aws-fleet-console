from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy.orm import Session

from .. import models
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import optimizer_service

router = APIRouter(prefix="/optimizers", tags=["optimizers"], dependencies=[CurrentUser, Depends(require_permission("optimizer.view"))])


@router.get("/status")
def status(db: Session = Depends(get_db)):
    """Whether Cost Optimization Hub and Compute Optimizer are on, per account (live)."""
    return optimizer_service.list_statuses(db)


@router.get("/findings")
def findings(refresh: bool = False, db: Session = Depends(get_db)):
    """Every account's optimizer findings. Cached for a few minutes; ?refresh=true to re-read AWS."""
    return optimizer_service.get_findings(db, refresh=refresh)


class EnrollmentChange(BaseModel):
    service: str  # cost_optimization_hub | compute_optimizer
    active: bool
    account_ids: list[int] | None = None  # None = every connected account


@router.post("/enrollment", dependencies=[Depends(require_permission("optimizer.manage"))])
def change_enrollment(payload: EnrollmentChange, db: Session = Depends(get_db)):
    if payload.service not in optimizer_service.SERVICES:
        raise HTTPException(status_code=400, detail=f"service must be one of {optimizer_service.SERVICES}")
    query = db.query(models.Account)
    if payload.account_ids is not None:
        query = query.filter(models.Account.id.in_(payload.account_ids))
    accounts = [a for a in query.all() if a.credential]
    # Sequential on purpose: a handful of quick calls, and each result is reported individually.
    return [optimizer_service.set_enrollment(a, payload.service, payload.active) for a in accounts]
