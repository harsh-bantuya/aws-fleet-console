import json
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from .. import models
from ..auth import CurrentUser, require_permission
from ..database import get_db
from ..services import cost_agent

router = APIRouter(prefix="/cost-agent", tags=["cost_agent"], dependencies=[CurrentUser, Depends(require_permission("cost_agent.view"))])
Manage = Depends(require_permission("cost_agent.manage"))


def _run_out(run: models.CostAgentRun, full: bool = False) -> dict:
    out = {
        "id": run.id, "started_at": run.started_at, "finished_at": run.finished_at, "status": run.status, "trigger": run.trigger,
        "model": run.model, "error": run.error, "turns": run.turns, "cost_explorer_calls": run.cost_explorer_calls,
        "input_tokens": run.input_tokens, "output_tokens": run.output_tokens, "cache_read_tokens": run.cache_read_tokens,
        "cache_write_tokens": run.cache_write_tokens, "run_cost_usd": cost_agent.run_cost(run),
        "steps": json.loads(run.steps_json or "[]") if full or run.status == "running" else [],
    }
    if full:
        out["report"] = json.loads(run.report_json) if run.report_json else None
    return out


def _rec_out(r: models.CostAgentRecommendation, latest_run_id: int | None) -> dict:
    return {
        "id": r.id, "fingerprint": r.fingerprint, "title": r.title, "category": r.category,
        "account_ids": json.loads(r.account_ids_json), "resources": json.loads(r.resources_json),
        "est_monthly_savings": float(r.est_monthly_savings), "confidence": r.confidence, "effort": r.effort, "risk": r.risk,
        "evidence": r.evidence, "steps": json.loads(r.steps_json), "status": r.status, "feedback": r.feedback,
        "status_by": r.status_by, "status_at": r.status_at, "times_seen": r.times_seen,
        "in_latest_run": r.last_seen_run_id == latest_run_id, "verified": r.verified, "verified_note": r.verified_note,
        "observed_monthly_savings": float(r.observed_monthly_savings) if r.observed_monthly_savings else None,
    }


def _latest_done(db: Session) -> models.CostAgentRun | None:
    return db.query(models.CostAgentRun).filter_by(status="done").order_by(models.CostAgentRun.started_at.desc()).first()


@router.get("/status")
def status(db: Session = Depends(get_db)):
    latest = _latest_done(db)
    running_id = cost_agent.running_run_id()
    return {
        "configured": cost_agent.configured(),
        "model": cost_agent.MODEL,
        "schedule_days": cost_agent.SCHEDULE_DAYS,
        "next_scheduled_at": cost_agent.next_scheduled_at(db),
        "target_monthly": cost_agent.get_target(db),
        "spend": cost_agent.spend_snapshot(db),
        "latest_run": _run_out(latest, full=True) if latest else None,
        "running_run": _run_out(db.get(models.CostAgentRun, running_id), full=True) if running_id else None,
    }


@router.post("/runs", dependencies=[Manage])
def start(db: Session = Depends(get_db), user: models.User = CurrentUser):
    try:
        run = cost_agent.start_run(db, f"manual:{user.username}")
    except RuntimeError as exc:
        raise HTTPException(status_code=409, detail=str(exc))
    return _run_out(run, full=True)


@router.get("/runs")
def runs(db: Session = Depends(get_db)):
    return [_run_out(r) for r in db.query(models.CostAgentRun).order_by(models.CostAgentRun.started_at.desc()).limit(50)]


@router.get("/runs/{run_id}")
def run_detail(run_id: int, db: Session = Depends(get_db)):
    run = db.get(models.CostAgentRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="No such run.")
    return _run_out(run, full=True)


@router.get("/recommendations")
def recommendations(db: Session = Depends(get_db)):
    latest = _latest_done(db)
    rows = db.query(models.CostAgentRecommendation).all()
    rows.sort(key=lambda r: float(r.est_monthly_savings), reverse=True)
    return [_rec_out(r, latest.id if latest else None) for r in rows]


class RecUpdate(BaseModel):
    status: str | None = None
    feedback: str | None = Field(default=None, max_length=2000)


@router.patch("/recommendations/{rec_id}", dependencies=[Manage])
def update_recommendation(rec_id: int, payload: RecUpdate, db: Session = Depends(get_db), user: models.User = CurrentUser):
    rec = db.get(models.CostAgentRecommendation, rec_id)
    if rec is None:
        raise HTTPException(status_code=404, detail="No such recommendation.")
    if payload.status is not None:
        if payload.status not in cost_agent.STATUSES:
            raise HTTPException(status_code=400, detail=f"status must be one of {cost_agent.STATUSES}")
        if payload.status != rec.status:
            rec.status = payload.status
            rec.verified = rec.verified_note = rec.observed_monthly_savings = None  # re-verify after any status change
    if payload.feedback is not None:
        rec.feedback = payload.feedback.strip() or None
    rec.status_by, rec.status_at = user.username, datetime.now(timezone.utc)
    db.commit()
    latest = _latest_done(db)
    return _rec_out(rec, latest.id if latest else None)


@router.get("/questions")
def questions(db: Session = Depends(get_db)):
    rows = db.query(models.CostAgentQuestion).order_by(models.CostAgentQuestion.id.desc()).limit(100).all()
    return [{"id": q.id, "run_id": q.run_id, "question": q.question, "answer": q.answer, "answered_by": q.answered_by,
             "answered_at": q.answered_at} for q in rows]


class Answer(BaseModel):
    answer: str = Field(min_length=1, max_length=2000)


@router.post("/questions/{qid}/answer", dependencies=[Manage])
def answer(qid: int, payload: Answer, db: Session = Depends(get_db), user: models.User = CurrentUser):
    q = db.get(models.CostAgentQuestion, qid)
    if q is None:
        raise HTTPException(status_code=404, detail="No such question.")
    q.answer, q.answered_by, q.answered_at = payload.answer.strip(), user.username, datetime.now(timezone.utc)
    db.commit()
    return {"id": q.id, "answer": q.answer, "answered_by": q.answered_by, "answered_at": q.answered_at}


@router.get("/notes")
def notes(db: Session = Depends(get_db)):
    return [{"id": n.id, "topic": n.topic, "content": n.content, "source": n.source, "updated_at": n.updated_at}
            for n in db.query(models.CostAgentNote).order_by(models.CostAgentNote.topic)]


class NoteIn(BaseModel):
    topic: str = Field(min_length=1, max_length=120)
    content: str = Field(min_length=1, max_length=2000)


@router.post("/notes", dependencies=[Manage])
def upsert_note(payload: NoteIn, db: Session = Depends(get_db), user: models.User = CurrentUser):
    row = db.query(models.CostAgentNote).filter_by(topic=payload.topic.strip()).first() or models.CostAgentNote(topic=payload.topic.strip())
    row.content, row.source, row.updated_at = payload.content.strip(), f"team:{user.username}", datetime.now(timezone.utc)
    db.add(row)
    db.commit()
    return {"id": row.id, "topic": row.topic, "content": row.content, "source": row.source, "updated_at": row.updated_at}


@router.delete("/notes/{note_id}", dependencies=[Manage])
def delete_note(note_id: int, db: Session = Depends(get_db)):
    row = db.get(models.CostAgentNote, note_id)
    if row is None:
        raise HTTPException(status_code=404, detail="No such note.")
    db.delete(row)
    db.commit()
    return {"deleted": note_id}


class TargetIn(BaseModel):
    target_monthly: float = Field(gt=0)


@router.put("/target", dependencies=[Manage])
def set_target(payload: TargetIn, db: Session = Depends(get_db)):
    cost_agent.set_target(db, payload.target_monthly)
    return {"target_monthly": payload.target_monthly}
