from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session
from .. import models
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import report_service

router = APIRouter(prefix="/reports", tags=["reports"], dependencies=[CurrentUser])


@router.post("")
def start_report(user: models.User = Depends(require_permission("reports.generate"))):
    """Kicks off the full-estate XLSX build in the background and returns the job
    immediately — poll GET /reports/{id}. If one is already running, that job is
    returned instead of starting a second."""
    return report_service.start_report(user.username)


@router.get("", dependencies=[Depends(require_permission("reports.generate"))])
def list_reports():
    return report_service.list_jobs()


@router.get("/latest-findings", dependencies=[Depends(require_permission("reports.generate"))])
def latest_findings(db: Session = Depends(get_db)):
    """Security / waste findings from the newest completed scan (null if none yet) —
    powers the dashboard's high-priority panel without re-scanning."""
    return report_service.latest_findings(db)


@router.get("/{job_id}", dependencies=[Depends(require_permission("reports.generate"))])
def get_report(job_id: str):
    job = report_service.get_job(job_id)
    if job is None:
        raise HTTPException(status_code=404, detail="Report not found — it may have expired.")
    return job


@router.get("/{job_id}/download", dependencies=[Depends(require_permission("reports.generate"))])
def download_report(job_id: str):
    result = report_service.get_job_file(job_id)
    if result is None:
        raise HTTPException(status_code=404, detail="Report isn't ready or has expired.")
    filename, content = result
    return Response(
        content,
        media_type="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )
