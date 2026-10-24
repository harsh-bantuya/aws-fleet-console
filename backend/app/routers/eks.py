from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import eks_service

router = APIRouter(prefix="/eks", tags=["eks"], dependencies=[CurrentUser, Depends(require_permission("eks.view"))])


@router.get("/clusters", response_model=list[schemas.EksClusterOut])
def all_clusters(db: Session = Depends(get_db)):
    return eks_service.list_all_clusters(db)


@router.get("/nodegroups", response_model=list[schemas.EksNodegroupOut])
def all_nodegroups(db: Session = Depends(get_db)):
    return eks_service.list_all_nodegroups(db)
