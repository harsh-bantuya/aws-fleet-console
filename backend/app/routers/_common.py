from fastapi import HTTPException
from sqlalchemy.orm import Session
from .. import models


def get_account_or_404(db: Session, account_id: int) -> models.Account:
    account = db.query(models.Account).get(account_id)
    if not account or not account.credential:
        raise HTTPException(status_code=404, detail="Account or credentials not found.")
    return account
