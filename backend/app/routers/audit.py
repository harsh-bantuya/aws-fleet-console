from datetime import datetime

from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import audit_service
from ._common import get_account_or_404

# Read-only on purpose: there is no endpoint that edits or deletes audit events.
router = APIRouter(prefix="/audit", tags=["audit"], dependencies=[CurrentUser, Depends(require_permission("audit.view"))])


def _filters(
    username: str | None = None,
    account_id: int | None = None,
    action: str | None = None,
    outcome: str | None = None,
    q: str | None = None,
    since: datetime | None = None,
    until: datetime | None = None,
) -> dict:
    return {"username": username, "account_id": account_id, "action": action, "outcome": outcome, "q": q, "since": since, "until": until}


@router.get("/events", response_model=schemas.AuditEventPage)
def events(
    filters: dict = Depends(_filters),
    limit: int = Query(100, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
):
    return audit_service.list_events(db, limit=limit, offset=offset, **filters)


@router.get("/facets", response_model=schemas.AuditFacets)
def facets(db: Session = Depends(get_db)):
    return audit_service.facets(db)


@router.get("/export")
def export(filters: dict = Depends(_filters), db: Session = Depends(get_db)):
    return Response(
        content=audit_service.export_csv(db, **filters),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="activity-log_{datetime.now():%Y-%m-%d_%H%M}.csv"'},
    )


@router.get("/cloudtrail", response_model=schemas.CloudTrailCrossCheck)
def cloudtrail(account_id: int, hours: int = Query(24, ge=1, le=24 * 90), db: Session = Depends(get_db)):
    """Live CloudTrail LookupEvents (free) for this account's stored access key."""
    return audit_service.cloudtrail_crosscheck(db, get_account_or_404(db, account_id), hours)
