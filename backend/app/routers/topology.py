from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import topology_service

router = APIRouter(prefix="/topology", tags=["topology"], dependencies=[CurrentUser, Depends(require_permission("topology.view"))])


@router.get("", response_model=schemas.TopologyOut)
def topology(refresh: bool = False, db: Session = Depends(get_db)):
    """LB -> target group -> compute -> database graph for every enabled account/region.
    Cached for a few minutes; pass ?refresh=true to rebuild."""
    return topology_service.get_topology(db, refresh=refresh)
