from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session
from .. import models, schemas
from ..auth import CurrentUser, require_admin
from ..database import get_db
from ..crypto import encrypt_secret
from ..services import billing_service, optimizer_service, s3_service, topology_service

# Listing accounts is open to any authenticated user (the account picker used
# throughout the app needs it); creating, editing, deleting, or rotating
# credentials is hardcoded to Admin-only below, regardless of the permission
# matrix — AWS account credentials are the most sensitive thing this app holds.
router = APIRouter(prefix="/accounts", tags=["accounts"], dependencies=[CurrentUser])


def _to_out(account: models.Account) -> schemas.AccountOut:
    return schemas.AccountOut(
        id=account.id,
        name=account.name,
        aws_account_id=account.aws_account_id,
        created_at=account.created_at,
        regions=[r.region_code for r in account.regions if r.enabled],
        access_key_id=account.credential.access_key_id,
        credential_last_rotated=account.credential.last_rotated,
    )


@router.get("", response_model=list[schemas.AccountOut])
def list_accounts(db: Session = Depends(get_db)):
    return [_to_out(a) for a in db.query(models.Account).all()]


@router.post("", response_model=schemas.AccountOut, dependencies=[Depends(require_admin)])
def create_account(payload: schemas.AccountCreate, db: Session = Depends(get_db)):
    existing = db.query(models.Account).filter_by(aws_account_id=payload.aws_account_id).first()
    if existing:
        raise HTTPException(status_code=409, detail="This AWS account is already registered.")

    account = models.Account(name=payload.name, aws_account_id=payload.aws_account_id)
    db.add(account)
    db.flush()  # get account.id before adding related rows

    db.add(models.Credential(
        account_id=account.id,
        access_key_id=payload.access_key_id,
        encrypted_secret_key=encrypt_secret(payload.secret_access_key),
    ))
    for region in payload.regions:
        db.add(models.EnabledRegion(account_id=account.id, region_code=region, enabled=True))

    db.commit()
    db.refresh(account)
    topology_service.invalidate_cache()
    s3_service.invalidate_cache()
    optimizer_service.invalidate_cache()
    billing_service.request_sync([account.id])  # fill its cost data now, not on first manual refresh
    return _to_out(account)


@router.put("/{account_id}", response_model=schemas.AccountOut, dependencies=[Depends(require_admin)])
def update_account(account_id: int, payload: schemas.AccountUpdate, db: Session = Depends(get_db)):
    account = db.query(models.Account).get(account_id)
    if not account:
        raise HTTPException(status_code=404, detail="Account not found.")

    if payload.name is not None:
        account.name = payload.name

    if payload.access_key_id is not None:
        account.credential.access_key_id = payload.access_key_id

    secret = (payload.secret_access_key or "").strip()
    if secret:
        account.credential.encrypted_secret_key = encrypt_secret(secret)
        account.credential.last_rotated = datetime.now(timezone.utc)

    if payload.regions is not None:
        existing_by_code = {r.region_code: r for r in account.regions}
        wanted = set(payload.regions)
        for code, region in existing_by_code.items():
            region.enabled = code in wanted
        for code in wanted - existing_by_code.keys():
            db.add(models.EnabledRegion(account_id=account.id, region_code=code, enabled=True))

    db.commit()
    db.refresh(account)
    topology_service.invalidate_cache()
    s3_service.invalidate_cache()
    optimizer_service.invalidate_cache()
    billing_service.request_sync([account.id], clear_failures=True)  # new keys may fix a failed fetch
    return _to_out(account)


@router.delete("/{account_id}", dependencies=[Depends(require_admin)])
def delete_account(account_id: int, db: Session = Depends(get_db)):
    account = db.query(models.Account).get(account_id)
    if not account:
        raise HTTPException(status_code=404, detail="Account not found.")
    # Billing caches have no ORM cascade (and SQLite doesn't enforce the FK), so
    # remove them explicitly — orphaned rows would break every billing summary.
    for model in (models.BillingSnapshot, models.BillingMonthlySnapshot, models.ResourceBillingSnapshot):
        db.query(model).filter_by(account_id=account_id).delete()
    db.delete(account)
    db.commit()
    topology_service.invalidate_cache()
    s3_service.invalidate_cache()
    optimizer_service.invalidate_cache()
    return {"deleted": account_id}
