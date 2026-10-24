from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Request, Response
from sqlalchemy.orm import Session

from .. import auth, models, schemas
from ..database import get_db

router = APIRouter(prefix="/auth", tags=["auth"])


def _to_login_result(user: models.User) -> schemas.LoginResult:
    permissions = [] if user.role.is_admin else [rp.permission for rp in user.role.permissions]
    return schemas.LoginResult(
        username=user.username,
        role_id=user.role_id,
        role_name=user.role.name,
        is_admin=user.role.is_admin,
        permissions=permissions,
    )


@router.post("/login", response_model=schemas.LoginResult)
def login(payload: schemas.LoginRequest, request: Request, response: Response, db: Session = Depends(get_db)):
    client_ip = request.client.host if request.client else "unknown"
    auth.check_rate_limit(client_ip)

    user = auth.authenticate_user(db, payload.username, payload.password)
    if user is None:
        auth.record_failed_attempt(client_ip)
        raise HTTPException(status_code=401, detail="Invalid username or password.")

    auth.clear_failed_attempts(client_ip)
    user.last_login_at = datetime.now(timezone.utc)
    db.commit()

    token = auth.create_session_token(user.username)
    response.set_cookie(
        key=auth.SESSION_COOKIE_NAME,
        value=token,
        httponly=True,
        secure=auth.COOKIE_SECURE,
        samesite="lax",
        max_age=auth.SESSION_TTL_MINUTES * 60,
        path="/",
    )
    return _to_login_result(user)


@router.post("/logout")
def logout(response: Response):
    response.delete_cookie(key=auth.SESSION_COOKIE_NAME, path="/")
    return {"logged_out": True}


@router.get("/me", response_model=schemas.LoginResult)
def me(current_user: models.User = auth.CurrentUser):
    return _to_login_result(current_user)
