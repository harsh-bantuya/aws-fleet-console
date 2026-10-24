import hashlib
import os
import time
import secrets
from datetime import datetime, timedelta, timezone

from fastapi import Depends, HTTPException, Request
from jose import jwt, JWTError
from sqlalchemy.orm import Session

from . import models
from .database import get_db

SESSION_COOKIE_NAME = "session"
JWT_ALGORITHM = "HS256"
PBKDF2_ITERATIONS = 200_000

SESSION_SECRET_KEY = os.getenv("SESSION_SECRET_KEY")
if not SESSION_SECRET_KEY:
    raise RuntimeError(
        "SESSION_SECRET_KEY is not set. Generate one with: "
        "python -c \"import secrets; print(secrets.token_urlsafe(48))\""
    )

SUPERUSER_USERNAME = os.getenv("SUPERUSER_USERNAME")
SUPERUSER_PASSWORD = os.getenv("SUPERUSER_PASSWORD")
if not SUPERUSER_USERNAME or not SUPERUSER_PASSWORD:
    raise RuntimeError("SUPERUSER_USERNAME and SUPERUSER_PASSWORD must both be set.")

SESSION_TTL_MINUTES = int(os.getenv("SESSION_TTL_MINUTES", "480"))
COOKIE_SECURE = os.getenv("COOKIE_SECURE", "false").lower() == "true"

# Simple in-memory brute-force guard: per-IP failed-attempt counter with a
# rolling lockout window. Fine for a single-instance app.
_MAX_ATTEMPTS = 5
_LOCKOUT_SECONDS = 300
_failed_attempts: dict[str, list[float]] = {}


def check_rate_limit(client_ip: str) -> None:
    now = time.time()
    attempts = [t for t in _failed_attempts.get(client_ip, []) if now - t < _LOCKOUT_SECONDS]
    _failed_attempts[client_ip] = attempts
    if len(attempts) >= _MAX_ATTEMPTS:
        raise HTTPException(status_code=429, detail="Too many failed login attempts. Try again later.")


def record_failed_attempt(client_ip: str) -> None:
    _failed_attempts.setdefault(client_ip, []).append(time.time())


def clear_failed_attempts(client_ip: str) -> None:
    _failed_attempts.pop(client_ip, None)


def hash_password(password: str) -> str:
    salt = secrets.token_hex(16)
    digest = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), PBKDF2_ITERATIONS).hex()
    return f"{salt}${digest}"


def verify_password(password: str, stored: str) -> bool:
    salt, _, digest = stored.partition("$")
    if not salt or not digest:
        return False
    candidate = hashlib.pbkdf2_hmac("sha256", password.encode(), bytes.fromhex(salt), PBKDF2_ITERATIONS).hex()
    return secrets.compare_digest(candidate, digest)


def authenticate_user(db: Session, username: str, password: str) -> "models.User | None":
    user = db.query(models.User).filter_by(username=username).first()
    if user is None or not user.is_active:
        return None
    if not verify_password(password, user.password_hash):
        return None
    return user


def create_session_token(username: str) -> str:
    expire = datetime.now(timezone.utc) + timedelta(minutes=SESSION_TTL_MINUTES)
    payload = {"sub": username, "exp": expire}
    return jwt.encode(payload, SESSION_SECRET_KEY, algorithm=JWT_ALGORITHM)


def decode_session_token(token: str) -> str:
    try:
        payload = jwt.decode(token, SESSION_SECRET_KEY, algorithms=[JWT_ALGORITHM])
    except JWTError:
        raise HTTPException(status_code=401, detail="Session expired or invalid. Please log in again.")
    return payload["sub"]


def get_current_user(request: Request, db: Session = Depends(get_db)) -> models.User:
    token = request.cookies.get(SESSION_COOKIE_NAME)
    if not token:
        raise HTTPException(status_code=401, detail="Not authenticated.")
    username = decode_session_token(token)
    user = db.query(models.User).filter_by(username=username).first()
    if user is None or not user.is_active:
        raise HTTPException(status_code=401, detail="Account disabled or no longer exists. Please log in again.")
    return user


CurrentUser = Depends(get_current_user)


def require_admin(current_user: models.User = CurrentUser) -> models.User:
    if not current_user.role.is_admin:
        raise HTTPException(status_code=403, detail="This action requires an Admin role.")
    return current_user


def require_permission(permission: str):
    """A dependency factory — use as `Depends(require_permission('ec2.start_stop'))`
    on individual routes. Admin roles bypass the check entirely."""

    def _check(current_user: models.User = CurrentUser) -> models.User:
        if current_user.role.is_admin:
            return current_user
        granted = {rp.permission for rp in current_user.role.permissions}
        if permission not in granted:
            raise HTTPException(status_code=403, detail=f"Missing permission: {permission}")
        return current_user

    return _check
