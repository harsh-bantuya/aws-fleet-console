from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from .. import models, schemas
from ..auth import require_admin
from ..database import get_db
from ..permissions import PERMISSIONS

router = APIRouter(prefix="/roles", tags=["roles"], dependencies=[Depends(require_admin)])


def _to_out(role: models.Role) -> schemas.RoleOut:
    return schemas.RoleOut(
        id=role.id,
        name=role.name,
        is_admin=role.is_admin,
        permissions=[] if role.is_admin else [rp.permission for rp in role.permissions],
        user_count=len(role.users),
        created_at=role.created_at,
    )


def _validate_permissions(permissions: list[str]) -> None:
    unknown = set(permissions) - set(PERMISSIONS)
    if unknown:
        raise HTTPException(status_code=422, detail=f"Unknown permission(s): {sorted(unknown)}")


@router.get("", response_model=list[schemas.RoleOut])
def list_roles(db: Session = Depends(get_db)):
    return [_to_out(r) for r in db.query(models.Role).all()]


@router.post("", response_model=schemas.RoleOut)
def create_role(payload: schemas.RoleCreate, db: Session = Depends(get_db)):
    if db.query(models.Role).filter_by(name=payload.name).first():
        raise HTTPException(status_code=409, detail="A role with this name already exists.")
    _validate_permissions(payload.permissions)

    role = models.Role(name=payload.name, is_admin=False)
    db.add(role)
    db.flush()
    for perm in set(payload.permissions):
        db.add(models.RolePermission(role_id=role.id, permission=perm))
    db.commit()
    db.refresh(role)
    return _to_out(role)


@router.put("/{role_id}", response_model=schemas.RoleOut)
def update_role(role_id: int, payload: schemas.RoleUpdate, db: Session = Depends(get_db)):
    role = db.query(models.Role).get(role_id)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found.")
    if role.is_admin:
        raise HTTPException(status_code=400, detail="The Admin role's permissions can't be edited — it always has full access.")

    if payload.name is not None and payload.name != role.name:
        if db.query(models.Role).filter_by(name=payload.name).first():
            raise HTTPException(status_code=409, detail="A role with this name already exists.")
        role.name = payload.name

    if payload.permissions is not None:
        _validate_permissions(payload.permissions)
        for rp in list(role.permissions):
            db.delete(rp)
        db.flush()
        for perm in set(payload.permissions):
            db.add(models.RolePermission(role_id=role.id, permission=perm))

    db.commit()
    db.refresh(role)
    return _to_out(role)


@router.delete("/{role_id}")
def delete_role(role_id: int, db: Session = Depends(get_db)):
    role = db.query(models.Role).get(role_id)
    if not role:
        raise HTTPException(status_code=404, detail="Role not found.")
    if role.is_admin:
        raise HTTPException(status_code=400, detail="The Admin role can't be deleted.")
    if role.users:
        raise HTTPException(status_code=400, detail=f"{len(role.users)} user(s) still have this role — reassign them first.")
    db.delete(role)
    db.commit()
    return {"deleted": role_id}
