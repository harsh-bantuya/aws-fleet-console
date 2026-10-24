from datetime import date, timedelta

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import billing_service, invoicing_service
from ._common import get_account_or_404

router = APIRouter(prefix="/billing", tags=["billing"], dependencies=[CurrentUser])

SERVICE_PATH_MAP = {"ec2": "EC2", "rds": "RDS"}
# One ListInvoiceSummaries call per month per account — bounds a single request.
MAX_INVOICE_MONTHS = 36


def _resolve_service(service: str) -> str:
    resolved = SERVICE_PATH_MAP.get(service.lower())
    if resolved is None:
        raise HTTPException(status_code=404, detail=f"Unknown service '{service}' — expected one of {list(SERVICE_PATH_MAP)}")
    return resolved


@router.get(
    "/summary", response_model=list[schemas.BillingOut], dependencies=[Depends(require_permission("billing.view"))]
)
def summary(db: Session = Depends(get_db)):
    """Cache-only — never calls Cost Explorer, always free to load."""
    return billing_service.summary(db)


@router.get("/sync-status", dependencies=[Depends(require_permission("billing.view"))])
def sync_status():
    """Whether the background cache sync is filling any accounts right now, and which
    accounts it couldn't fetch — lets the dashboard show 'loading' instead of hiding them."""
    return billing_service.sync_status()


@router.get(
    "/accounts/{account_id}", response_model=schemas.BillingOut, dependencies=[Depends(require_permission("billing.view"))]
)
def get_billing(account_id: int, db: Session = Depends(get_db)):
    """Lazy refresh: calls Cost Explorer only if the cached snapshot is missing or
    older than BILLING_REFRESH_HOURS — bounds cost to at most once/day/account."""
    account = get_account_or_404(db, account_id)
    return billing_service.get_or_refresh(db, account, force=False)


@router.post(
    "/accounts/{account_id}/refresh",
    response_model=schemas.BillingOut,
    dependencies=[Depends(require_permission("billing.refresh"))],
)
def refresh_billing(account_id: int, db: Session = Depends(get_db)):
    """The only path that can trigger a Cost Explorer call outside the daily cadence
    — an explicit user action, matching how every other costly action here works."""
    account = get_account_or_404(db, account_id)
    return billing_service.get_or_refresh(db, account, force=True)


@router.get(
    "/monthly/summary", response_model=list[schemas.BillingMonthlyOut], dependencies=[Depends(require_permission("billing.view"))]
)
def monthly_summary(account_id: int | None = None, db: Session = Depends(get_db)):
    """Cache-only — never calls Cost Explorer. Powers the billing dashboard's trend
    chart and month comparison. The background sync (billing_service.request_sync)
    fills every account's history, so an account is only absent while it's being
    fetched or if its fetch failed — see /billing/sync-status."""
    return billing_service.monthly_summary(db, account_id=account_id)


@router.post(
    "/accounts/{account_id}/monthly/refresh",
    response_model=list[schemas.BillingMonthlyOut],
    dependencies=[Depends(require_permission("billing.refresh"))],
)
def refresh_monthly_billing(account_id: int, db: Session = Depends(get_db)):
    """Fetches the trailing BILLING_MONTHLY_HISTORY_MONTHS months of history in one
    Cost Explorer call, gated the same way as refresh_billing (explicit action,
    at most once/day/account unless forced)."""
    account = get_account_or_404(db, account_id)
    return billing_service.get_or_refresh_monthly(db, account, force=True)


@router.get(
    "/resources/summary",
    response_model=list[schemas.ResourceBillingOut],
    dependencies=[Depends(require_permission("billing.view"))],
)
def resource_summary(db: Session = Depends(get_db)):
    """Cache-only — never calls Cost Explorer. Real per-resource-id costs (EC2/RDS)
    only appear here once an account has been refreshed at least once below."""
    return billing_service.resource_summary(db)


@router.post(
    "/accounts/{account_id}/resources/{service}/refresh",
    response_model=schemas.ResourceBillingOut,
    dependencies=[Depends(require_permission("billing.refresh"))],
)
def refresh_resource_billing(account_id: int, service: str, db: Session = Depends(get_db)):
    """The only path that calls GetCostAndUsageWithResources — real per-instance cost
    over the trailing 14 days, gated the same way as refresh_billing. Returns
    available=False (with a `note` explaining why) if the account hasn't opted into
    resource-level data in its AWS Billing console preferences."""
    account = get_account_or_404(db, account_id)
    resolved = _resolve_service(service)
    return billing_service.get_or_refresh_resource_costs(db, account, resolved, force=True)


def _check_invoice_range(start: date, end: date) -> None:
    if start >= end:
        raise HTTPException(status_code=400, detail="start must be before end")
    months = len(invoicing_service.billing_months(start, end))
    if months > MAX_INVOICE_MONTHS:
        raise HTTPException(status_code=400, detail=f"Range covers {months} months — at most {MAX_INVOICE_MONTHS} per request")


@router.get(
    "/invoices", response_model=list[schemas.InvoiceOut], dependencies=[Depends(require_permission("billing.view"))]
)
def list_invoices(start: date, end: date, db: Session = Depends(get_db)):
    """Live call to the AWS Invoicing API across every account (free, unlike Cost
    Explorer), split into one call per billing month in [start, end) since AWS caps
    each query at a month. An account missing the billing-access prerequisites comes back as a
    single invoice_id="ERROR" row carrying AWS's message, never failing the request."""
    _check_invoice_range(start, end)
    return invoicing_service.list_invoices(db, start, end)


@router.get("/invoices/zip", dependencies=[Depends(require_permission("billing.view"))])
def download_invoices_zip(start: date, end: date, account_id: int | None = None, db: Session = Depends(get_db)):
    """Every invoice PDF in range, one folder per account ("<name> (<aws id>)/"),
    files named <Mon>-<YYYY>.pdf. PDFs that fail to download are listed in
    _download_errors.txt inside the ZIP rather than failing the whole download."""
    _check_invoice_range(start, end)
    content = invoicing_service.build_invoice_zip(db, start, end, account_id=account_id)
    filename = f"aws-invoices_{start:%Y-%m}_to_{(end - timedelta(days=1)):%Y-%m}.zip"
    return Response(content, media_type="application/zip", headers={"Content-Disposition": f'attachment; filename="{filename}"'})


@router.get(
    "/accounts/{account_id}/invoices/{invoice_id}/pdf",
    response_model=schemas.InvoicePdfOut,
    dependencies=[Depends(require_permission("billing.view"))],
)
def get_invoice_pdf(account_id: int, invoice_id: str, db: Session = Depends(get_db)):
    """Returns a short-lived AWS-presigned document_url — the browser downloads the
    PDF straight from AWS, it never passes through this backend."""
    account = get_account_or_404(db, account_id)
    return invoicing_service.get_invoice_pdf(account, invoice_id)
