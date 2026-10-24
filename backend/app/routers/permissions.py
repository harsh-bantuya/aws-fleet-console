from fastapi import APIRouter, Depends
from .. import schemas
from ..auth import CurrentUser, require_admin
from ..permissions import PERMISSIONS, service_of

router = APIRouter(prefix="/permissions", tags=["permissions"], dependencies=[CurrentUser])


@router.get("/catalog", response_model=list[schemas.PermissionOut], dependencies=[Depends(require_admin)])
def catalog():
    """The full permission catalog for building the role matrix UI — Admin-only,
    since only Admins can create/edit roles."""
    return [
        schemas.PermissionOut(key=key, description=description, service=service_of(key))
        for key, description in PERMISSIONS.items()
    ]
