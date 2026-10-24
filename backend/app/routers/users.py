from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import models, schemas
from ..auth import CurrentUser, hash_password, require_admin
from ..database import get_db

router = APIRouter(prefix="/users", tags=["users"], dependencies=[Depends(require_admin)])


def _to_out(user: models.User) -> schemas.UserOut:
    return schemas.UserOut(
        id=user.id,
        username=user.username,
        role_id=user.role_id,
        role_name=user.role.name,
        is_admin=user.role.is_admin,
        is_active=user.is_active,
        created_at=user.created_at,
        last_login_at=user.last_login_at,
    )


def _get_role_or_404(db: Session, role_id: int) -> models.Role:
    role = db.query(models.Role).get(role_id)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found.")
    return role


def _remaining_active_admins(db: Session, excluding_user_id: int | None = None) -> int:
    query = (
        db.query(models.User)
        .join(models.Role)
        .filter(models.Role.is_admin.is_(True), models.User.is_active.is_(True))
    )
    if excluding_user_id is not None:
        query = query.filter(models.User.id != excluding_user_id)
    return query.count()


@router.get("", response_model=list[schemas.UserOut])
def list_users(db: Session = Depends(get_db)):
    return [_to_out(u) for u in db.query(models.User).all()]


@router.post("", response_model=schemas.UserOut)
def create_user(payload: schemas.UserCreate, db: Session = Depends(get_db)):
    if db.query(models.User).filter_by(username=payload.username).first():
        raise HTTPException(status_code=409, detail="A user with this username already exists.")
    _get_role_or_404(db, payload.role_id)

    user = models.User(
        username=payload.username,
        password_hash=hash_password(payload.password),
        role_id=payload.role_id,
    )
    db.add(user)
    db.commit()
    db.refresh(user)
    return _to_out(user)


@router.put("/{user_id}", response_model=schemas.UserOut)
def update_user(user_id: int, payload: schemas.UserUpdate, db: Session = Depends(get_db), current_user: models.User = CurrentUser):
    user = db.query(models.User).get(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")

    demoting_or_disabling_self = user.id == current_user.id and (
        (payload.role_id is not None and payload.role_id != user.role_id)
        or (payload.is_active is False)
    )
    if demoting_or_disabling_self:
        raise HTTPException(status_code=400, detail="You can't change your own role or deactivate your own account.")

    if payload.role_id is not None and payload.role_id != user.role_id:
        new_role = _get_role_or_404(db, payload.role_id)
        if user.role.is_admin and not new_role.is_admin and _remaining_active_admins(db, excluding_user_id=user.id) == 0:
            raise HTTPException(status_code=400, detail="At least one active Admin user must remain.")
        user.role_id = payload.role_id

    if payload.is_active is not None and payload.is_active != user.is_active:
        if not payload.is_active and user.role.is_admin and _remaining_active_admins(db, excluding_user_id=user.id) == 0:
            raise HTTPException(status_code=400, detail="At least one active Admin user must remain.")
        user.is_active = payload.is_active

    if payload.password:
        user.password_hash = hash_password(payload.password)

    db.commit()
    db.refresh(user)
    return _to_out(user)


@router.delete("/{user_id}")
def delete_user(user_id: int, db: Session = Depends(get_db), current_user: models.User = CurrentUser):
    user = db.query(models.User).get(user_id)
    if not user:
        raise HTTPException(status_code=404, detail="User not found.")
    if user.id == current_user.id:
        raise HTTPException(status_code=400, detail="You can't delete your own account.")
    if user.role.is_admin and _remaining_active_admins(db, excluding_user_id=user.id) == 0:
        raise HTTPException(status_code=400, detail="At least one active Admin user must remain.")
    db.delete(user)
    db.commit()
    return {"deleted": user_id}
