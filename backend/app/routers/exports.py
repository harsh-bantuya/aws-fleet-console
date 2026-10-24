from fastapi import APIRouter, Response
from pydantic import BaseModel, Field
from ..auth import CurrentUser

# CSV exports are generated in the browser from data the user can already see, so this
# endpoint does nothing itself — it exists so AuditMiddleware records the POST, giving
# the Activity Log a "who downloaded which list" trail. Any signed-in user may call it.
router = APIRouter(prefix="/exports", tags=["exports"], dependencies=[CurrentUser])


class ExportRecord(BaseModel):
    module: str = Field(max_length=100)
    rows: int = Field(ge=0)
    scope: str = Field(max_length=200)


@router.post("", status_code=204)
def record_export(payload: ExportRecord):
    return Response(status_code=204)
