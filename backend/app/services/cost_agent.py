"""AI cost-cutting agent: investigates spend across every account with read-only tools
(services/cost_agent_tools.py) and produces ranked, evidence-backed savings recommendations.

How it learns between runs — everything below is fed into the next run's prompt:
  * every past recommendation with the team's status and feedback ("dismissed: needed for
    DR"), so it stops repeating rejected ideas and builds on accepted ones;
  * items marked done, which it must verify against the bill (did the saving show up?);
  * notes it saved for itself (save_note) and answers the team gave to its questions.

It never changes anything in AWS. Runs weekly in a background thread (after the first
manual run — nothing spends money until someone opts in) and on demand.

Claude API usage: hand-written tool loop (so the run can enforce a turn cap and a
Cost Explorer budget and report progress), adaptive thinking at high effort, prompt
caching across turns, structured JSON output for the final report, and server-side
fallback if a request is declined.
"""

import contextvars
import json
import logging
import os
import threading
import time
from datetime import datetime, timedelta, timezone
from decimal import Decimal

import anthropic
from sqlalchemy.orm import Session

from .. import models
from ..database import SessionLocal
from . import cost_agent_tools as tools

log = logging.getLogger(__name__)

MODEL = os.getenv("COST_AGENT_MODEL", "claude-opus-5-5")
EFFORT = os.getenv("COST_AGENT_EFFORT", "high")  # Opus 5.5 defaults to medium; this is analysis worth thinking hard about
MAX_TURNS = int(os.getenv("COST_AGENT_MAX_TURNS", "40"))
MAX_COST_EXPLORER_CALLS = int(os.getenv("COST_AGENT_MAX_COST_EXPLORER_CALLS", "40"))  # $0.40/run at most
SCHEDULE_DAYS = int(os.getenv("COST_AGENT_SCHEDULE_DAYS", "7"))  # 0 = on demand only
DEFAULT_TARGET = 20000.0
MAX_TOKENS = 16000  # per response; kept non-streaming-safe

# USD per million tokens: input, output, cache read, cache write (5-minute TTL = 1.25x input).
PRICES = {"claude-opus-5-5": (4.0, 20.0, 0.20, 5.0)}

STATUSES = ("open", "accepted", "in_progress", "done", "dismissed")
CATEGORIES = [
    "idle_resource", "rightsizing", "commitment_discount", "storage", "data_transfer_network", "architecture",
    "scheduling", "licensing", "cleanup", "visibility_governance", "other",
]

_lock = threading.Lock()
_running_run_id: int | None = None


def configured() -> bool:
    return bool(os.getenv("ANTHROPIC_API_KEY"))


# --- prompt -----------------------------------------------------------------------------
# Frozen text only (no dates, no data) so it caches; everything per-run goes in the first
# user message.

SYSTEM_PROMPT = """You are the cost optimisation analyst for a company that runs many AWS accounts, each belonging to a different client or business. You have read-only tools over their real billing data and inventory. Your job is to cut their AWS bill as far as it can safely go, and to be specific and honest about how far that is.

What a good run produces
- A ranked list of concrete savings, biggest first, each with a dollar estimate per month, the evidence that supports it (numbers you actually saw in a tool result), and the exact steps someone would take.
- Both big structural wins (commitments, architecture, data transfer, oversized fleets) and small quick wins (unattached volumes, idle IPs, log retention, old snapshots, gp2 to gp3). Big wins move the bill; quick wins build trust and are cheap to do.
- An honest assessment against the team's target spend: if the evidence supports reaching it, show how; if it doesn't, say what the realistic floor looks like and what else would have to change.

How to investigate
- Start with get_spend_overview and get_service_spend: find which accounts and services make up most of the bill and what has grown. Spend your effort where the money is; a $40/month idea in a $30,000/month account is a footnote.
- For the biggest services, use query_cost_explorer by USAGE_TYPE to see what inside the service costs money, and by PURCHASE_TYPE to see how much is on-demand versus covered by Savings Plans or Reserved Instances. Each Cost Explorer call costs $0.01 and the run has a fixed budget, so choose them deliberately.
- Use get_aws_optimizer_recommendations for AWS's own rightsizing and idle-resource findings, and get_commitment_recommendation for Savings Plans/RI sizing on accounts with large, steady on-demand compute or database spend.
- Before recommending that something is idle or oversized, check get_utilization. Low CPU on a database replica, a DR standby, or a batch box can be intentional; the notes and team feedback below often say so.
- Commitments in an AWS Organization are often bought and shared in the payer account, which may not be connected here. If PURCHASE_TYPE shows coverage you can't explain from this account, say so instead of guessing.

Using what the team told you
- Never re-recommend something the team dismissed unless the facts behind it changed; if they did, say what changed.
- For items marked done, check whether the saving shows up in the spend data and report it under verified_savings.
- Treat team-written notes as facts. When you learn something durable about this estate (an account's purpose, a constraint, where commitments live), save it with save_note so future runs start from it. Correct or delete your own notes when they turn out wrong.
- If a decision depends on something only the team knows (is this environment still used, can this be turned off at night), ask it under questions instead of assuming.

Recommendation rules
- fingerprint: a stable id for the opportunity so it can be tracked across runs: "<category>:<12-digit AWS account id or 'multi'>:<resource id or short scope>", lowercase, e.g. "idle_resource:111122223333:vol-0abc123", "commitment_discount:111122223333:compute-sp-1yr". Reuse the exact fingerprint of a matching past recommendation.
- est_monthly_savings: your best estimate in USD per month. Use list prices from the tools where needed and say so in the evidence. Don't double count: if a rightsizing and a Savings Plan touch the same spend, account for the overlap.
- confidence reflects the evidence (high = measured in the data; low = plausible but unverified). effort and risk are for the people doing the change.
- Group trivial items of the same kind in one account into one recommendation (e.g. "Delete 14 unattached EBS volumes in Acme") with the resource ids listed.
- You are read-only. Never claim you changed anything.

When you have enough evidence, stop calling tools and reply with the final report as JSON matching the required schema."""


REPORT_SCHEMA = {
    "type": "object",
    "properties": {
        "executive_summary": {"type": "string", "description": "4-8 plain-language sentences for a manager: where the money goes, the biggest levers, and the realistic outcome."},
        "current_monthly_spend": {"type": "number"},
        "achievable_monthly_spend": {"type": "number", "description": "Monthly spend if every open recommendation were done."},
        "target_assessment": {"type": "string"},
        "recommendations": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "fingerprint": {"type": "string"},
                    "title": {"type": "string"},
                    "category": {"type": "string", "enum": CATEGORIES},
                    "account_ids": {"type": "array", "items": {"type": "integer"}, "description": "The app's account ids."},
                    "resources": {"type": "array", "items": {"type": "string"}},
                    "est_monthly_savings": {"type": "number"},
                    "confidence": {"type": "string", "enum": ["high", "medium", "low"]},
                    "effort": {"type": "string", "enum": ["low", "medium", "high"]},
                    "risk": {"type": "string", "enum": ["low", "medium", "high"]},
                    "evidence": {"type": "string"},
                    "steps": {"type": "array", "items": {"type": "string"}},
                },
                "required": ["fingerprint", "title", "category", "account_ids", "resources", "est_monthly_savings", "confidence", "effort", "risk", "evidence", "steps"],
                "additionalProperties": False,
            },
        },
        "verified_savings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "fingerprint": {"type": "string"},
                    "outcome": {"type": "string", "enum": ["confirmed", "not_visible_yet", "not_achieved", "unclear"]},
                    "observed_monthly_savings": {"anyOf": [{"type": "number"}, {"type": "null"}]},
                    "note": {"type": "string"},
                },
                "required": ["fingerprint", "outcome", "observed_monthly_savings", "note"],
                "additionalProperties": False,
            },
        },
        "questions": {"type": "array", "items": {"type": "string"}, "description": "What the team should answer to make the next run better."},
        "data_gaps": {"type": "array", "items": {"type": "string"}, "description": "Data you couldn't get (permissions, opt-ins) and what enabling it would unlock."},
    },
    "required": ["executive_summary", "current_monthly_spend", "achievable_monthly_spend", "target_assessment", "recommendations", "verified_savings", "questions", "data_gaps"],
    "additionalProperties": False,
}


# --- settings & spend helpers ----------------------------------------------------------------


def get_target(db: Session) -> float:
    row = db.get(models.CostAgentSetting, "target_monthly")
    return float(row.value) if row else DEFAULT_TARGET


def set_target(db: Session, value: float) -> None:
    row = db.get(models.CostAgentSetting, "target_monthly") or models.CostAgentSetting(key="target_monthly", value="0")
    row.value = str(value)
    db.merge(row)
    db.commit()


def spend_snapshot(db: Session) -> dict:
    """Estate spend for the header: last complete month and the last 30 days (cached data)."""
    this_month = datetime.now(timezone.utc).strftime("%Y-%m")
    by_month: dict[str, float] = {}
    for row in db.query(models.BillingMonthlySnapshot).all():
        by_month[row.month] = by_month.get(row.month, 0.0) + float(row.total_cost)
    complete = sorted(m for m in by_month if m < this_month)
    last_30 = sum(float(r.total_cost) for r in db.query(models.BillingSnapshot).all())
    return {
        "last_complete_month": complete[-1] if complete else None,
        "last_complete_month_total": round(by_month[complete[-1]], 2) if complete else None,
        "last_30_days_total": round(last_30, 2),
        "by_month": {m: round(by_month[m], 2) for m in sorted(by_month)[-12:]},
    }


def _first_message(db: Session) -> str:
    accounts = db.query(models.Account).all()
    snapshot = spend_snapshot(db)
    target = get_target(db)
    notes = db.query(models.CostAgentNote).order_by(models.CostAgentNote.topic).all()
    answered = db.query(models.CostAgentQuestion).filter(models.CostAgentQuestion.answer.isnot(None)).order_by(models.CostAgentQuestion.answered_at.desc()).limit(40).all()
    recs = db.query(models.CostAgentRecommendation).all()
    order = {"in_progress": 0, "accepted": 1, "done": 2, "open": 3, "dismissed": 4}
    recs.sort(key=lambda r: (order.get(r.status, 9), -float(r.est_monthly_savings)))

    lines = [
        f"Today is {datetime.now(timezone.utc):%Y-%m-%d}.",
        f"Target monthly spend set by the team: ${target:,.0f}.",
        f"Estate spend: last complete month {snapshot['last_complete_month']} = ${snapshot['last_complete_month_total'] or 0:,.0f}; "
        f"last 30 days = ${snapshot['last_30_days_total']:,.0f}.",
        f"Accounts connected ({len(accounts)}): " + "; ".join(f"id {a.id} = {a.name} (AWS {a.aws_account_id})" for a in accounts),
        "",
        "## Notes (team-written notes are facts; agent-written ones are your own earlier conclusions)",
        *([f"- [{n.source}] {n.topic}: {n.content}" for n in notes] or ["- none yet"]),
        "",
        "## Answers the team gave to your earlier questions",
        *([f"- Q: {q.question}\n  A ({q.answered_by}): {q.answer}" for q in answered] or ["- none yet"]),
        "",
        "## Recommendation history (status set by the team)",
    ]
    for r in recs[:150]:
        line = f"- [{r.status}] {r.fingerprint} | {r.title} | est ${float(r.est_monthly_savings):,.0f}/mo | seen in {r.times_seen} run(s)"
        if r.feedback:
            line += f" | team: {r.feedback}"
        if r.status == "done" and r.status_at:
            line += f" | marked done {r.status_at:%Y-%m-%d}"
            if r.verified is not None:
                line += f" | previously verified: {r.verified_note}"
        lines.append(line)
    if not recs:
        lines.append("- none yet: this is the first run")
    lines += ["", "Investigate the estate now and produce your report."]
    return "\n".join(lines)


# --- run lifecycle ------------------------------------------------------------------------------


def _step(db: Session, run: models.CostAgentRun, text: str) -> None:
    steps = json.loads(run.steps_json or "[]")
    steps.append({"at": datetime.now(timezone.utc).isoformat(), "text": text})
    run.steps_json = json.dumps(steps[-300:])
    db.commit()


def _add_usage(run: models.CostAgentRun, usage) -> None:
    run.input_tokens += usage.input_tokens or 0
    run.output_tokens += usage.output_tokens or 0
    run.cache_read_tokens += getattr(usage, "cache_read_input_tokens", 0) or 0
    run.cache_write_tokens += getattr(usage, "cache_creation_input_tokens", 0) or 0
    price = PRICES.get(MODEL)
    if price:
        cost = (run.input_tokens * price[0] + run.output_tokens * price[1] + run.cache_read_tokens * price[2] + run.cache_write_tokens * price[3]) / 1_000_000
        run.model_cost_usd = f"{cost:.2f}"


def _request(client: anthropic.Anthropic, messages: list, final: bool):
    return client.beta.messages.create(
        model=MODEL,
        max_tokens=MAX_TOKENS,
        system=SYSTEM_PROMPT,
        tools=tools.TOOLS,
        tool_choice={"type": "none"} if final else {"type": "auto"},
        messages=messages,
        thinking={"type": "adaptive"},
        output_config={"effort": EFFORT, "format": {"type": "json_schema", "schema": REPORT_SCHEMA}},
        cache_control={"type": "ephemeral"},  # caches the growing prefix: each turn re-reads history at ~5% of the price
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",  # if a request is declined, the API retries on Anthropic's recommended fallback model
    )


def _execute(db: Session, run: models.CostAgentRun) -> dict:
    client = anthropic.Anthropic(max_retries=4)
    budget = tools.RunBudget(MAX_COST_EXPLORER_CALLS)
    account_names = {a.id: a.name for a in db.query(models.Account).all()}
    messages: list = [{"role": "user", "content": _first_message(db)}]
    final = False
    cut_off_retries = 0

    while True:
        run.turns += 1
        response = _request(client, messages, final)
        _add_usage(run, response.usage)
        run.cost_explorer_calls = budget.cost_explorer_calls
        db.commit()

        if response.stop_reason == "refusal":
            raise RuntimeError(f"The model declined to continue ({getattr(response.stop_details, 'category', None) or 'no category'}).")

        # Append the assistant turn unchanged (thinking blocks included) — the history must stay append-only.
        messages.append({"role": "assistant", "content": response.content})

        if response.stop_reason == "pause_turn":
            continue

        if response.stop_reason == "max_tokens":
            cut_off_retries += 1
            if cut_off_retries > 2:
                raise RuntimeError("The report kept exceeding the length limit.")
            _step(db, run, "Response was too long — asking for a more concise version")
            # A cut-off turn can end in a half-written tool call; every tool_use needs a tool_result.
            unanswered = [{"type": "tool_result", "tool_use_id": b.id, "content": "Not run: the response was cut off.", "is_error": True}
                          for b in response.content if b.type == "tool_use"]
            messages.append({"role": "user", "content": [*unanswered, {"type": "text", "text": (
                "Your response was cut off at the length limit. Do not call more tools. Send the complete report again, "
                "more concisely: at most 30 recommendations, evidence under 500 characters each.")}]})
            final = True
            continue

        tool_uses = [b for b in response.content if b.type == "tool_use"]
        if response.stop_reason == "tool_use" and tool_uses:
            results = []
            for block in tool_uses:  # sequential: the tools share one DB session, which isn't thread-safe
                _step(db, run, tools.describe_call(block.name, block.input, account_names))
                try:
                    content, is_error = tools.compact(tools.run_tool(db, budget, block.name, block.input)), False
                except tools.ToolError as exc:
                    content, is_error = str(exc), True
                except Exception as exc:  # unexpected: tell the model, keep the run alive
                    log.exception("cost agent tool %s failed", block.name)
                    content, is_error = f"Tool failed: {exc}", True
                results.append({"type": "tool_result", "tool_use_id": block.id, "content": content, "is_error": is_error})
            if run.turns >= MAX_TURNS - 1 and not final:
                final = True
                _step(db, run, "Investigation budget reached — writing the report")
                results.append({"type": "text", "text": "You have reached the investigation budget for this run. "
                                                        "Do not call more tools: write the final report now from what you have."})
            messages.append({"role": "user", "content": results})
            continue

        text = "".join(b.text for b in response.content if b.type == "text")
        try:
            return json.loads(text)
        except json.JSONDecodeError:
            raise RuntimeError("The final report wasn't valid JSON.")


def _persist(db: Session, run: models.CostAgentRun, report: dict) -> None:
    now = datetime.now(timezone.utc)
    existing = {r.fingerprint: r for r in db.query(models.CostAgentRecommendation).all()}
    for rec in report["recommendations"]:
        fp = rec["fingerprint"].strip().lower()[:200]
        row = existing.get(fp)
        if row is None:
            row = models.CostAgentRecommendation(fingerprint=fp, first_seen_run_id=run.id, times_seen=0, status="open")
            db.add(row)
            existing[fp] = row
        # The team's status and feedback are never overwritten — only the agent's findings are refreshed.
        row.title = rec["title"][:300]
        row.category = rec["category"]
        row.account_ids_json = json.dumps(rec["account_ids"])
        row.resources_json = json.dumps(rec["resources"][:200])
        row.est_monthly_savings = str(round(rec["est_monthly_savings"], 2))
        row.confidence, row.effort, row.risk = rec["confidence"], rec["effort"], rec["risk"]
        row.evidence = rec["evidence"][:4000]
        row.steps_json = json.dumps(rec["steps"][:20])
        row.last_seen_run_id = run.id
        row.times_seen = (row.times_seen or 0) + 1
    for v in report["verified_savings"]:
        row = existing.get(v["fingerprint"].strip().lower())
        if row is not None:
            row.verified = v["outcome"] == "confirmed"
            row.verified_note = f"{v['outcome'].replace('_', ' ')}: {v['note']}"[:1000]
            row.observed_monthly_savings = None if v["observed_monthly_savings"] is None else str(v["observed_monthly_savings"])
    for q in report["questions"][:15]:
        db.add(models.CostAgentQuestion(run_id=run.id, question=q[:1000]))
    run.report_json = json.dumps(report)
    run.status = "done"
    run.finished_at = now
    db.commit()


def _worker(run_id: int) -> None:
    global _running_run_id
    db = SessionLocal()
    run = db.get(models.CostAgentRun, run_id)
    try:
        _step(db, run, "Starting: reading what earlier runs and the team have said")
        report = _execute(db, run)
        _step(db, run, f"Done: {len(report['recommendations'])} recommendations")
        _persist(db, run, report)
    except anthropic.AuthenticationError:
        _fail(db, run, "The Anthropic API key was rejected. Check ANTHROPIC_API_KEY in the backend environment.")
    except anthropic.PermissionDeniedError as exc:
        _fail(db, run, f"The Anthropic API key isn't allowed to use {MODEL}: {exc.message}")
    except anthropic.RateLimitError:
        _fail(db, run, "Anthropic API rate limit hit even after retries. Try again in a few minutes.")
    except anthropic.BadRequestError as exc:
        _fail(db, run, f"Request rejected by the Anthropic API: {exc.message}")
    except anthropic.APIStatusError as exc:
        _fail(db, run, f"Anthropic API error {exc.status_code}: {exc.message}")
    except anthropic.APIConnectionError:
        _fail(db, run, "Couldn't reach the Anthropic API (network).")
    except Exception as exc:
        log.exception("cost agent run %s failed", run_id)
        _fail(db, run, str(exc))
    finally:
        db.close()
        with _lock:
            _running_run_id = None


def _fail(db: Session, run: models.CostAgentRun, message: str) -> None:
    db.rollback()
    run.status = "failed"
    run.error = message[:2000]
    run.finished_at = datetime.now(timezone.utc)
    db.commit()


def start_run(db: Session, trigger: str) -> models.CostAgentRun:
    """Starts a run in the background. Raises RuntimeError if one is running or no API key."""
    global _running_run_id
    if not configured():
        raise RuntimeError("ANTHROPIC_API_KEY isn't set on the backend.")
    with _lock:
        if _running_run_id is not None:
            raise RuntimeError("A run is already in progress.")
        run = models.CostAgentRun(started_at=datetime.now(timezone.utc), status="running", trigger=trigger, model=MODEL, steps_json="[]")
        db.add(run)
        db.commit()
        db.refresh(run)
        _running_run_id = run.id
    # copy_context: AWS calls made by this run carry the requesting user in their User-Agent (see audit_context).
    threading.Thread(target=contextvars.copy_context().run, args=(_worker, run.id), daemon=True, name=f"cost-agent-{run.id}").start()
    return run


def running_run_id() -> int | None:
    return _running_run_id


def next_scheduled_at(db: Session) -> datetime | None:
    if not configured() or SCHEDULE_DAYS <= 0:
        return None
    last = db.query(models.CostAgentRun).order_by(models.CostAgentRun.started_at.desc()).first()
    if last is None:
        return None  # the schedule starts after the first manual run
    started = last.started_at if last.started_at.tzinfo else last.started_at.replace(tzinfo=timezone.utc)
    return started + timedelta(days=SCHEDULE_DAYS)


def start_scheduler() -> None:
    """Marks runs cut short by a restart, then checks hourly whether a scheduled run is due."""
    with SessionLocal() as db:
        for run in db.query(models.CostAgentRun).filter_by(status="running").all():
            run.status, run.error, run.finished_at = "interrupted", "The server restarted during this run.", datetime.now(timezone.utc)
        db.commit()

    def loop():
        time.sleep(300)
        while True:
            try:
                with SessionLocal() as db:
                    due = next_scheduled_at(db)
                    if due and datetime.now(timezone.utc) >= due and running_run_id() is None:
                        start_run(db, "schedule")
            except Exception:
                log.exception("cost agent scheduler check failed")
            time.sleep(3600)

    threading.Thread(target=loop, daemon=True, name="cost-agent-scheduler").start()


def run_cost(run: models.CostAgentRun) -> float:
    model = Decimal(run.model_cost_usd or "0")
    return float(model + Decimal(run.cost_explorer_calls) * Decimal("0.01"))
