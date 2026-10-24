import contextvars
import io
import re
import urllib.request
import zipfile
from collections import Counter
from concurrent.futures import ThreadPoolExecutor
from datetime import date, datetime, timedelta, timezone

from botocore.exceptions import ClientError
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import account_fan_out, get_client

# The Invoicing API (ListInvoiceSummaries / GetInvoicePDF, GA November 2025) is a
# partition-global service with a single us-east-1 endpoint — same as IAM and Cost
# Explorer. It returns real AWS-issued invoices (invoice number, tax/GST details,
# due date), a different data source from billing_service's Cost Explorer figures.
#
# Two prerequisites this module can't set up for you, per AWS account:
#   1. Root user must enable "IAM User and Role Access to Billing Information"
#      (Billing console → Account) — there is no API for this, it's root-only.
#   2. The account's stored IAM user needs an attached policy granting
#      invoicing:ListInvoiceSummaries and invoicing:GetInvoicePDF (e.g. a small
#      customer-managed policy created via the IAM module's Policies tab).
# An account missing either is skipped from the invoice list — see list_invoices.
INVOICING_REGION = "us-east-1"


def _client(account: models.Account):
    return get_client(account, INVOICING_REGION, "invoicing")


def _aws_message(exc: ClientError) -> str:
    return exc.response.get("Error", {}).get("Message", str(exc))


def billing_months(start: date, end: date) -> list[tuple[int, int]]:
    """Every (year, month) touched by the half-open range [start, end)."""
    last = end - timedelta(days=1)
    months: list[tuple[int, int]] = []
    y, m = start.year, start.month
    while (y, m) <= (last.year, last.month):
        months.append((y, m))
        y, m = (y + 1, 1) if m == 12 else (y, m + 1)
    return months


def _amount(field: dict | None) -> tuple[float | None, str | None]:
    if not field:
        return None, None
    total = field.get("TotalAmount")
    return (float(total) if total is not None else None), field.get("CurrencyCode")


def _invoice_row(account: models.Account, summary: dict) -> dict:
    billing_period = summary.get("BillingPeriod") or {}
    total, currency = _amount(summary.get("BaseCurrencyAmount"))
    return {
        "account_id": account.id,
        "account_name": account.name,
        "aws_account_id": summary.get("AccountId", account.aws_account_id),
        "invoice_id": summary["InvoiceId"],
        "billing_month": billing_period.get("Month"),
        "billing_year": billing_period.get("Year"),
        "issued_date": summary.get("IssuedDate"),
        "due_date": summary.get("DueDate"),
        "invoice_type": summary.get("InvoiceType"),
        "bill_type": summary.get("BillType"),
        "total_amount": total,
        "currency": currency,
        "tax_authority_status": summary.get("TaxAuthorityStatus"),
    }


def _invoices_for_account(account: models.Account, months: list[tuple[int, int]]) -> list[dict]:
    # ListInvoiceSummaries rejects any time filter spanning more than one month, so
    # query one BillingPeriod at a time — the caller can ask for any range.
    client = _client(account)
    selector = {"ResourceType": "ACCOUNT_ID", "Value": account.aws_account_id}
    rows: dict[str, dict] = {}
    for year, month in months:
        next_token = None
        # No botocore paginator is registered yet for this brand-new operation, so
        # page via NextToken by hand.
        while True:
            kwargs = {"Selector": selector, "Filter": {"BillingPeriod": {"Month": month, "Year": year}}}
            if next_token:
                kwargs["NextToken"] = next_token
            resp = client.list_invoice_summaries(**kwargs)
            for summary in resp.get("InvoiceSummaries", []):
                rows[summary["InvoiceId"]] = _invoice_row(account, summary)
            next_token = resp.get("NextToken")
            if not next_token:
                break
    return list(rows.values())


def _invoice_error_row(account: models.Account, exc: Exception) -> dict:
    now = datetime.now(timezone.utc)
    message = _aws_message(exc) if isinstance(exc, ClientError) else str(exc)
    return {
        "account_id": account.id,
        "account_name": account.name,
        "aws_account_id": account.aws_account_id,
        "invoice_id": "ERROR",
        "billing_month": None,
        "billing_year": None,
        "issued_date": now,
        "due_date": None,
        "invoice_type": None,
        "bill_type": None,
        "total_amount": None,
        "currency": None,
        "tax_authority_status": message,
    }


# Accounts that haven't granted billing access (root-only toggle or missing IAM
# permission) are skipped silently rather than reported as error rows — any other
# failure still surfaces via _invoice_error_row.
ACCESS_DENIED_CODES = {"AccessDeniedException", "AccessDenied", "UnauthorizedOperation"}


def list_invoices(db: Session, start: date, end: date) -> list[dict]:
    months = billing_months(start, end)

    def worker(account: models.Account) -> list[dict]:
        try:
            return _invoices_for_account(account, months)
        except ClientError as exc:
            if exc.response.get("Error", {}).get("Code") in ACCESS_DENIED_CODES:
                return []
            raise

    return account_fan_out(db, worker, _invoice_error_row)


def get_invoice_pdf(account: models.Account, invoice_id: str) -> dict:
    client = _client(account)
    try:
        resp = client.get_invoice_pdf(InvoiceId=invoice_id)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    pdf = resp.get("InvoicePDF", {})
    return {
        "invoice_id": pdf.get("InvoiceId", invoice_id),
        "document_url": pdf.get("DocumentUrl"),
        "expires": pdf.get("DocumentUrlExpirationDate"),
        "supplemental_documents": [
            {
                "document_type": d.get("DocumentType"),
                "document_id": d.get("DocumentId"),
                "document_url": d.get("DocumentUrl"),
                "expires": d.get("DocumentUrlExpirationDate"),
            }
            for d in pdf.get("SupplementalDocuments", [])
        ],
    }


# --- bulk download: every invoice in range as one ZIP -------------------------
#
#   <Account name> (<AWS account id>)/<Mon>-<YYYY>.pdf
#
# If an account has several invoices for the same billing month (e.g. an AWS India
# invoice plus an AWS Inc one, or a credit note), each gets its invoice id appended
# so nothing overwrites anything: Apr-2025_AIN2526000558168.pdf.

MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _safe(name: str) -> str:
    return re.sub(r'[\\/:*?"<>|]+', "_", name).strip() or "unnamed"


def _period_label(row: dict) -> str:
    year, month = row["billing_year"], row["billing_month"]
    if not (year and month):
        issued = row["issued_date"]
        if isinstance(issued, str):
            issued = datetime.fromisoformat(issued.replace("Z", "+00:00"))
        year, month = issued.year, issued.month
    return f"{MONTH_ABBR[month - 1]}-{year}"


def _zip_paths(rows: list[dict]) -> list[str]:
    folders = [f"{_safe(r['account_name'])} ({r['aws_account_id']})" for r in rows]
    periods = [_period_label(r) for r in rows]
    clashes = Counter(zip(folders, periods))
    return [
        f"{folder}/{period}.pdf" if clashes[(folder, period)] == 1 else f"{folder}/{period}_{_safe(r['invoice_id'])}.pdf"
        for folder, period, r in zip(folders, periods, rows)
    ]


def _download_pdf(account: models.Account, invoice_id: str) -> bytes:
    url = get_invoice_pdf(account, invoice_id)["document_url"]
    if not url:
        raise RuntimeError("AWS returned no download link")
    with urllib.request.urlopen(url, timeout=60) as resp:
        return resp.read()


def build_invoice_zip(db: Session, start: date, end: date, account_id: int | None = None) -> bytes:
    rows = [
        r for r in list_invoices(db, start, end)
        if r["invoice_id"] != "ERROR" and (account_id is None or r["account_id"] == account_id)
    ]
    accounts = {a.id: a for a in db.query(models.Account).all()}
    for account in accounts.values():
        _ = account.credential  # see the eager-load note in aws_client.enabled_region_jobs
    paths = _zip_paths(rows)

    def fetch(row: dict) -> bytes | Exception:
        try:
            return _download_pdf(accounts[row["account_id"]], row["invoice_id"])
        except Exception as exc:  # one bad PDF shouldn't sink the whole ZIP
            return exc

    with ThreadPoolExecutor(max_workers=8) as pool:
        futures = [pool.submit(contextvars.copy_context().run, fetch, row) for row in rows]  # keep the acting user
        results = [f.result() for f in futures]

    buf = io.BytesIO()
    failures: list[str] = []
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as zf:
        for row, path, result in zip(rows, paths, results):
            if isinstance(result, Exception):
                detail = getattr(result, "detail", None) or str(result)
                failures.append(f"{row['account_name']} ({row['aws_account_id']}) {row['invoice_id']}: {detail}")
            else:
                zf.writestr(path, result)
        if failures:
            zf.writestr("_download_errors.txt", "\n".join(failures) + "\n")
        if not rows:
            zf.writestr("_no_invoices.txt", f"No invoices found between {start} and {end}.\n")
    return buf.getvalue()
