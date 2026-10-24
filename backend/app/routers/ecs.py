from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import ecs_service

router = APIRouter(prefix="/ecs", tags=["ecs"], dependencies=[CurrentUser, Depends(require_permission("ecs.view"))])


@router.get("/clusters", response_model=list[schemas.EcsClusterOut])
def all_clusters(db: Session = Depends(get_db)):
    return ecs_service.list_all_clusters(db)


@router.get("/services", response_model=list[schemas.EcsServiceOut])
def all_services(db: Session = Depends(get_db)):
    return ecs_service.list_all_services(db)
