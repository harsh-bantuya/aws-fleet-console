from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import s3_service

router = APIRouter(prefix="/s3", tags=["s3"], dependencies=[CurrentUser, Depends(require_permission("s3.view"))])


@router.get("/buckets", response_model=schemas.S3BucketList)
def buckets(refresh: bool = False, db: Session = Depends(get_db)):
    """Every bucket in every account with size, estimated storage cost, and public-access
    status. Cached for a few minutes; pass ?refresh=true to re-read AWS."""
    return s3_service.get_buckets(db, refresh=refresh)
