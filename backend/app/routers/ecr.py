from fastapi import APIRouter, Depends
from sqlalchemy.orm import Session
from .. import schemas
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import ecr_service
from ._common import get_account_or_404

router = APIRouter(prefix="/ecr", tags=["ecr"], dependencies=[CurrentUser, Depends(require_permission("ecr.view"))])


@router.get("/repositories", response_model=list[schemas.EcrRepositoryOut])
def all_repositories(db: Session = Depends(get_db)):
    return ecr_service.list_all_repositories(db)


# Repository names can contain "/" (e.g. "team/api"), so it's a query param, not a path segment.
@router.get("/accounts/{account_id}/regions/{region}/images", response_model=schemas.EcrImagePage)
def images(account_id: int, region: str, repository: str, db: Session = Depends(get_db)):
    return ecr_service.list_images(get_account_or_404(db, account_id), region, repository)
