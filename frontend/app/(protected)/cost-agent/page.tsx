"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { CostAgentNote, CostAgentQuestion, CostAgentRec, CostAgentRun, CostAgentStatus, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";

const BIG_WIN = 1000; // $/month — the split between "big wins" and "smaller savings"

const STATUS_LABEL: Record<CostAgentRec["status"], string> = {
  open: "Open",
  accepted: "Accepted",
  in_progress: "In progress",
  done: "Done",
  dismissed: "Dismissed",
};

const LEVEL_CLS = { low: "text-running", medium: "text-pending", high: "text-error" } as const;
const CONF_CLS = { high: "text-running", medium: "text-pending", low: "text-text-dim" } as const;

const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;
const usdExact = (n: number) => `$${n.toFixed(2)}`;
const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString([], { dateStyle: "medium", timeStyle: "short" }) : "—");

export default function CostAgentPage() {
  const { hasPermission } = useAuth();
  const canManage = hasPermission("cost_agent.manage");
  const [status, setStatus] = useState<CostAgentStatus | null>(null);
  const [recs, setRecs] = useState<CostAgentRec[]>([]);
  const [questions, setQuestions] = useState<CostAgentQuestion[]>([]);
  const [notes, setNotes] = useState<CostAgentNote[]>([]);
  const [runs, setRuns] = useState<CostAgentRun[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [s, r, q, n, h] = await Promise.all([
        api.costAgentStatus(),
        api.costAgentRecommendations(),
        api.costAgentQuestions(),
        api.costAgentNotes(),
        api.costAgentRuns(),
      ]);
      setStatus(s);
      setRecs(r);
      setQuestions(q);
      setNotes(n);
      setRuns(h);
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the cost agent.");
    }
  }, []);

  useEffect(() => {
    loadAll();
  }, [loadAll]);

  // While a run is going, poll for its progress; reload everything once it finishes.
  const running = status?.running_run ?? null;
  useEffect(() => {
    if (!running) return;
    const t = setInterval(async () => {
      try {
        const s = await api.costAgentStatus();
        setStatus(s);
        if (!s.running_run) loadAll();
      } catch {
        /* transient — next tick retries */
      }
    }, 3000);
    return () => clearInterval(t);
  }, [running, loadAll]);

  async function runNow() {
    if (!confirm("Start a cost analysis now? It reads every account (read-only) and uses the Anthropic API — typically a few dollars per run.")) return;
    setStarting(true);
    try {
      await api.startCostAgentRun();
      await loadAll();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't start the run.");
    } finally {
      setStarting(false);
    }
  }

  function replaceRec(updated: CostAgentRec) {
    setRecs((prev) => prev.map((r) => (r.id === updated.id ? updated : r)));
  }

  if (error && !status) return <p className="text-sm text-error">{error}</p>;
  if (!status) return <p className="text-sm text-text-dim">Loading…</p>;

  const report = status.latest_run?.report ?? null;
  const openQuestions = questions.filter((q) => !q.answer);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-text-primary">Cost Agent</h2>
          <p className="text-xs text-text-dim mt-0.5 max-w-3xl">
            An AI analyst (Claude) that reads your spend and inventory across every account — read-only — and ranks what to cut, biggest first.
            It remembers what you accept, reject, and finish, and checks whether finished savings actually show up on the bill.
          </p>
        </div>
        {canManage && status.configured && (
          <button
            onClick={runNow}
            disabled={!!running || starting}
            className="text-xs px-3 py-1.5 rounded bg-signal text-bg font-medium disabled:opacity-50"
          >
            {running ? "Analysing…" : starting ? "Starting…" : status.latest_run ? "Run analysis now" : "Run first analysis"}
          </button>
        )}
      </div>

      {!status.configured && (
        <div className="rounded border border-pending/50 bg-pending/5 px-4 py-3 text-sm text-text-secondary">
          The agent is switched off: the backend has no Anthropic API key. Add <span className="font-mono">ANTHROPIC_API_KEY</span> (from
          console.anthropic.com) to the <span className="font-mono">.env</span> next to <span className="font-mono">docker-compose.yml</span> and restart
          the backend.
        </div>
      )}

      <TargetTracker status={status} recs={recs} canManage={canManage} onChanged={loadAll} />

      {running && <RunProgress run={running} />}

      {status.latest_run && !running && <LatestRunLine run={status.latest_run} status={status} />}

      {report && (
        <section className="rounded border border-border bg-surface px-4 py-3 text-sm">
          <h3 className="text-sm font-medium text-text-primary mb-1.5">Latest assessment</h3>
          <p className="text-text-secondary leading-relaxed">{report.executive_summary}</p>
          <p className="text-text-secondary leading-relaxed mt-2">
            <span className="text-text-primary">Against your target: </span>
            {report.target_assessment}
          </p>
          {report.data_gaps.length > 0 && (
            <details className="mt-2 text-xs text-text-dim">
              <summary className="cursor-pointer hover:text-text-secondary">
                {report.data_gaps.length} thing{report.data_gaps.length === 1 ? "" : "s"} the agent couldn&apos;t see — enabling them improves the next run
              </summary>
              <ul className="mt-1.5 list-disc pl-4 space-y-0.5">
                {report.data_gaps.map((g) => (
                  <li key={g}>{g}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {openQuestions.length > 0 && <Questions questions={openQuestions} canManage={canManage} onAnswered={loadAll} />}

      <Recommendations recs={recs} canManage={canManage} onUpdated={replaceRec} />

      <Notes notes={notes} canManage={canManage} onChanged={loadAll} />

      <RunHistory runs={runs} />
    </div>
  );
}

function TargetTracker({ status, recs, canManage, onChanged }: { status: CostAgentStatus; recs: CostAgentRec[]; canManage: boolean; onChanged: () => void }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState(String(status.target_monthly));

  const current = status.spend.last_complete_month_total ?? status.spend.last_30_days_total;
  const target = status.target_monthly;
  const sum = (rows: CostAgentRec[]) => rows.reduce((n, r) => n + r.est_monthly_savings, 0);
  const pipeline = recs.filter((r) => ["open", "accepted", "in_progress"].includes(r.status));
  const done = recs.filter((r) => r.status === "done");
  const confirmed = done.reduce((n, r) => n + (r.observed_monthly_savings ?? 0), 0);
  const identified = sum(pipeline);
  // Done items are already in (or about to reach) the bill, so only the not-yet-done pipeline comes off today's spend.
  const afterAll = Math.max(0, current - identified);
  const gap = Math.max(0, afterAll - target);
  const scale = Math.max(current, 1);

  async function save() {
    const n = Number(value);
    if (!(n > 0)) return;
    await api.setCostAgentTarget(n);
    setEditing(false);
    onChanged();
  }

  return (
    <section className="rounded border border-border p-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-3">
        <h3 className="text-sm font-medium text-text-primary">Progress to target</h3>
        <div className="text-xs text-text-dim">
          Target{" "}
          {editing ? (
            <span className="inline-flex items-center gap-1">
              $
              <input
                value={value}
                onChange={(e) => setValue(e.target.value)}
                inputMode="numeric"
                className="w-24 bg-bg border border-border rounded px-1.5 py-0.5 text-text-primary"
              />
              /month
              <button onClick={save} className="text-signal ml-1">
                Save
              </button>
            </span>
          ) : (
            <>
              <span className="text-text-primary">{usd(target)}/month</span>
              {canManage && (
                <button onClick={() => setEditing(true)} className="ml-1.5 text-signal hover:underline">
                  change
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-4">
        <Stat label={status.spend.last_complete_month ? `Spend in ${status.spend.last_complete_month}` : "Last 30 days"} value={usd(current)} />
        <Stat label="Savings identified (not yet done)" value={`${usd(identified)}/mo`} sub={`${pipeline.length} items`} />
        <Stat label="Done · confirmed on the bill" value={`${usd(confirmed)}/mo`} sub={`${done.length} done, ${done.filter((r) => r.verified).length} confirmed`} />
        <Stat
          label="If everything identified is done"
          value={`${usd(afterAll)}/mo`}
          sub={gap > 0 ? `${usd(gap)} above target` : "at or below target"}
          tone={gap > 0 ? "warn" : "good"}
        />
      </div>

      {/* Horizontal bar: today's spend, with the identified savings carved out and the target marked. */}
      <div className="relative h-6 rounded bg-surfaceRaised overflow-hidden" aria-hidden>
        <div className="absolute inset-y-0 left-0 bg-text-dim/30" style={{ width: "100%" }} />
        <div className="absolute inset-y-0 left-0 bg-signal/70" style={{ width: `${(afterAll / scale) * 100}%` }} />
        <div className="absolute inset-y-0 w-0.5 bg-running" style={{ left: `${Math.min(100, (target / scale) * 100)}%` }} />
      </div>
      <div className="flex flex-wrap justify-between gap-2 mt-1.5 text-[11px] text-text-dim">
        <span>
          <span className="inline-block w-2 h-2 rounded-sm bg-signal/70 mr-1" />
          spend after identified savings
        </span>
        <span>
          <span className="inline-block w-2 h-2 rounded-sm bg-text-dim/30 mr-1" />
          savings identified
        </span>
        <span>
          <span className="inline-block w-0.5 h-2 bg-running mr-1" />
          target
        </span>
      </div>
    </section>
  );
}

function Stat({ label, value, sub, tone }: { label: string; value: string; sub?: string; tone?: "warn" | "good" }) {
  return (
    <div>
      <p className="text-[11px] text-text-dim">{label}</p>
      <p className={`text-lg font-medium ${tone === "warn" ? "text-pending" : tone === "good" ? "text-running" : "text-text-primary"}`}>{value}</p>
      {sub && <p className="text-[11px] text-text-dim">{sub}</p>}
    </div>
  );
}

function RunProgress({ run }: { run: CostAgentRun }) {
  const steps = run.steps.slice(-12);
  return (
    <section className="rounded border border-signal/40 bg-signal/5 px-4 py-3 text-sm">
      <p className="text-text-primary mb-1.5">
        Analysing — started {when(run.started_at)} · {run.turns} step{run.turns === 1 ? "" : "s"} · {usdExact(run.run_cost_usd)} so far
      </p>
      <ol className="space-y-0.5 text-xs text-text-secondary">
        {steps.map((s, i) => (
          <li key={`${s.at}-${i}`} className={i === steps.length - 1 ? "text-text-primary" : ""}>
            <span className="text-text-dim font-mono mr-2">{new Date(s.at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", second: "2-digit" })}</span>
            {s.text}
          </li>
        ))}
      </ol>
      <p className="text-[11px] text-text-dim mt-2">A full run usually takes a few minutes. You can leave this page; it keeps going.</p>
    </section>
  );
}

function LatestRunLine({ run, status }: { run: CostAgentRun; status: CostAgentStatus }) {
  return (
    <p className="text-xs text-text-dim">
      Last analysis {when(run.finished_at)} ({run.trigger.startsWith("manual:") ? `run by ${run.trigger.slice(7)}` : "scheduled"}) · cost {usdExact(run.run_cost_usd)}
      {status.next_scheduled_at
        ? ` · next automatic run ${when(status.next_scheduled_at)}`
        : status.schedule_days > 0
          ? ""
          : " · automatic runs are off"}
    </p>
  );
}

function Questions({ questions, canManage, onAnswered }: { questions: CostAgentQuestion[]; canManage: boolean; onAnswered: () => void }) {
  const [drafts, setDrafts] = useState<Record<number, string>>({});
  async function send(q: CostAgentQuestion) {
    const text = (drafts[q.id] ?? "").trim();
    if (!text) return;
    await api.answerCostAgentQuestion(q.id, text);
    onAnswered();
  }
  return (
    <section className="rounded border border-border p-4">
      <h3 className="text-sm font-medium text-text-primary">The agent needs your input</h3>
      <p className="text-xs text-text-dim mb-3">Answers are remembered and used from the next run on — they&apos;re the fastest way to make its advice sharper.</p>
      <ul className="space-y-3">
        {questions.map((q) => (
          <li key={q.id} className="text-sm">
            <p className="text-text-secondary">{q.question}</p>
            {canManage && (
              <div className="flex gap-2 mt-1.5">
                <input
                  value={drafts[q.id] ?? ""}
                  onChange={(e) => setDrafts((d) => ({ ...d, [q.id]: e.target.value }))}
                  onKeyDown={(e) => e.key === "Enter" && send(q)}
                  placeholder="Your answer"
                  className="flex-1 text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
                />
                <button onClick={() => send(q)} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:border-signal hover:text-signal">
                  Answer
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}

type RecFilter = "active" | "done" | "dismissed" | "all";

function Recommendations({ recs, canManage, onUpdated }: { recs: CostAgentRec[]; canManage: boolean; onUpdated: (r: CostAgentRec) => void }) {
  const { accounts } = useAccountFilter();
  const [filter, setFilter] = useState<RecFilter>("active");
  const accountName = useMemo(() => new Map(accounts.map((a) => [a.id, a.name])), [accounts]);

  const filtered = recs.filter((r) =>
    filter === "all" ? true : filter === "active" ? ["open", "accepted", "in_progress"].includes(r.status) : r.status === filter
  );
  const big = filtered.filter((r) => r.est_monthly_savings >= BIG_WIN);
  const small = filtered.filter((r) => r.est_monthly_savings < BIG_WIN);
  const counts = {
    active: recs.filter((r) => ["open", "accepted", "in_progress"].includes(r.status)).length,
    done: recs.filter((r) => r.status === "done").length,
    dismissed: recs.filter((r) => r.status === "dismissed").length,
    all: recs.length,
  };

  return (
    <section>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
        <div className="flex rounded border border-border overflow-hidden text-xs">
          {(["active", "done", "dismissed", "all"] as const).map((f) => (
            <button
              key={f}
              onClick={() => setFilter(f)}
              className={`px-3 py-1.5 ${filter === f ? "bg-surfaceRaised text-signal" : "text-text-secondary hover:text-text-primary"}`}
            >
              {{ active: "To do", done: "Done", dismissed: "Dismissed", all: "All" }[f]} ({counts[f]})
            </button>
          ))}
        </div>
        <ExportButton
          name="Cost agent recommendations"
          rows={filtered}
          columns={[
            { header: "Title", value: (r) => r.title },
            { header: "Est. monthly savings (USD)", value: (r) => r.est_monthly_savings },
            { header: "Category", value: (r) => r.category },
            { header: "Accounts", value: (r) => r.account_ids.map((id) => accountName.get(id) ?? id) },
            { header: "Confidence", value: (r) => r.confidence },
            { header: "Effort", value: (r) => r.effort },
            { header: "Risk", value: (r) => r.risk },
            { header: "Status", value: (r) => STATUS_LABEL[r.status] },
            { header: "Team note", value: (r) => r.feedback },
            { header: "Evidence", value: (r) => r.evidence },
            { header: "Steps", value: (r) => r.steps },
            { header: "Resources", value: (r) => r.resources },
            { header: "Verified on bill", value: (r) => r.verified_note },
          ]}
        />
      </div>

      {filtered.length === 0 ? (
        <p className="text-sm text-text-secondary">
          {recs.length === 0 ? "No recommendations yet — run the first analysis." : "Nothing in this list."}
        </p>
      ) : (
        <div className="space-y-6">
          {big.length > 0 && (
            <RecGroup title={`Big wins (${usd(BIG_WIN)}+/month each)`} rows={big} accountName={accountName} canManage={canManage} onUpdated={onUpdated} />
          )}
          {small.length > 0 && (
            <RecGroup title="Smaller savings" rows={small} accountName={accountName} canManage={canManage} onUpdated={onUpdated} />
          )}
        </div>
      )}
    </section>
  );
}

function RecGroup({
  title,
  rows,
  accountName,
  canManage,
  onUpdated,
}: {
  title: string;
  rows: CostAgentRec[];
  accountName: Map<number, string>;
  canManage: boolean;
  onUpdated: (r: CostAgentRec) => void;
}) {
  const total = rows.reduce((n, r) => n + r.est_monthly_savings, 0);
  return (
    <div>
      <p className="text-[11px] font-medium uppercase tracking-wider text-text-dim mb-2">
        {title} · {rows.length} · {usd(total)}/month
      </p>
      <div className="space-y-2">
        {rows.map((r) => (
          <RecCard key={r.id} rec={r} accountName={accountName} canManage={canManage} onUpdated={onUpdated} />
        ))}
      </div>
    </div>
  );
}

function RecCard({ rec, accountName, canManage, onUpdated }: { rec: CostAgentRec; accountName: Map<number, string>; canManage: boolean; onUpdated: (r: CostAgentRec) => void }) {
  const [open, setOpen] = useState(false);
  const [feedback, setFeedback] = useState(rec.feedback ?? "");
  const [saving, setSaving] = useState(false);

  async function update(payload: { status?: string; feedback?: string }) {
    setSaving(true);
    try {
      onUpdated(await api.updateCostAgentRec(rec.id, payload));
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't save.");
    } finally {
      setSaving(false);
    }
  }

  const accounts = rec.account_ids.map((id) => accountName.get(id) ?? `#${id}`).join(", ");
  return (
    <div className={`border rounded ${rec.status === "dismissed" ? "border-border opacity-70" : "border-border"}`}>
      <button onClick={() => setOpen((o) => !o)} className="w-full flex items-start justify-between gap-3 px-4 py-2.5 text-left">
        <div className="min-w-0">
          <p className="text-sm text-text-primary">{rec.title}</p>
          <p className="text-xs text-text-dim mt-0.5">
            {accounts || "multiple accounts"} · {rec.category.replace(/_/g, " ")} · <span className={CONF_CLS[rec.confidence]}>{rec.confidence} confidence</span> ·
            effort <span className={LEVEL_CLS[rec.effort]}>{rec.effort}</span> · risk <span className={LEVEL_CLS[rec.risk]}>{rec.risk}</span>
            {!rec.in_latest_run && rec.status !== "done" && rec.status !== "dismissed" && <span className="text-pending"> · not found in the latest run</span>}
            {rec.status !== "open" && <span> · {STATUS_LABEL[rec.status]}</span>}
            {rec.status === "done" && rec.verified !== null && (
              <span className={rec.verified ? "text-running" : "text-pending"}> · {rec.verified ? "confirmed on bill" : "not visible on bill yet"}</span>
            )}
          </p>
        </div>
        <p className="shrink-0 text-sm font-medium text-text-primary whitespace-nowrap">{usd(rec.est_monthly_savings)}/mo</p>
      </button>

      {open && (
        <div className="border-t border-border px-4 py-3 grid gap-4 lg:grid-cols-2 text-xs">
          <div className="space-y-3 min-w-0">
            <div>
              <p className="text-text-dim mb-0.5">Evidence</p>
              <p className="text-text-secondary leading-relaxed whitespace-pre-line">{rec.evidence}</p>
            </div>
            {rec.steps.length > 0 && (
              <div>
                <p className="text-text-dim mb-0.5">How to do it</p>
                <ol className="list-decimal pl-4 text-text-secondary space-y-0.5">
                  {rec.steps.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ol>
              </div>
            )}
            {rec.resources.length > 0 && (
              <div>
                <p className="text-text-dim mb-0.5">Resources ({rec.resources.length})</p>
                <p className="font-mono text-text-secondary break-all">{rec.resources.slice(0, 40).join(", ")}{rec.resources.length > 40 && " …"}</p>
              </div>
            )}
            {rec.verified_note && (
              <div>
                <p className="text-text-dim mb-0.5">Checked against the bill</p>
                <p className="text-text-secondary">{rec.verified_note}</p>
              </div>
            )}
          </div>

          <div className="space-y-2">
            <p className="text-text-dim">Your decision {rec.status_by && <span>· last set by {rec.status_by} {when(rec.status_at)}</span>}</p>
            {canManage ? (
              <>
                <div className="flex flex-wrap gap-1">
                  {(Object.keys(STATUS_LABEL) as CostAgentRec["status"][]).map((s) => (
                    <button
                      key={s}
                      disabled={saving}
                      onClick={() => update({ status: s })}
                      className={`px-2 py-1 rounded border ${rec.status === s ? "border-signal text-signal" : "border-border text-text-secondary hover:text-text-primary"}`}
                    >
                      {STATUS_LABEL[s]}
                    </button>
                  ))}
                </div>
                <textarea
                  value={feedback}
                  onChange={(e) => setFeedback(e.target.value)}
                  rows={3}
                  placeholder="Tell the agent why — e.g. “needed for month-end batch”, “client approved, scheduled for Friday”. It reads this next run."
                  className="w-full bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
                />
                <button
                  disabled={saving || feedback === (rec.feedback ?? "")}
                  onClick={() => update({ feedback })}
                  className="px-3 py-1.5 rounded border border-border text-text-secondary hover:border-signal hover:text-signal disabled:opacity-50"
                >
                  Save note
                </button>
              </>
            ) : (
              <p className="text-text-secondary">
                {STATUS_LABEL[rec.status]}
                {rec.feedback && ` — ${rec.feedback}`}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function Notes({ notes, canManage, onChanged }: { notes: CostAgentNote[]; canManage: boolean; onChanged: () => void }) {
  const [topic, setTopic] = useState("");
  const [content, setContent] = useState("");

  async function add(e: React.FormEvent) {
    e.preventDefault();
    if (!topic.trim() || !content.trim()) return;
    await api.saveCostAgentNote(topic, content);
    setTopic("");
    setContent("");
    onChanged();
  }

  async function remove(n: CostAgentNote) {
    if (!confirm(`Forget "${n.topic}"?`)) return;
    await api.deleteCostAgentNote(n.id);
    onChanged();
  }

  return (
    <details className="rounded border border-border">
      <summary className="cursor-pointer px-4 py-2.5 text-sm text-text-primary">
        What the agent knows <span className="text-text-dim text-xs">· {notes.length} note{notes.length === 1 ? "" : "s"} it reads at the start of every run</span>
      </summary>
      <div className="px-4 pb-4 text-xs space-y-3">
        {notes.length === 0 ? (
          <p className="text-text-dim">Nothing yet. The agent saves what it learns here, and you can add facts it should always know.</p>
        ) : (
          <ul className="space-y-1.5">
            {notes.map((n) => (
              <li key={n.id} className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-text-primary">{n.topic}</span>{" "}
                  <span className="text-text-dim">({n.source.startsWith("team:") ? `from ${n.source.slice(5)}` : "learned by agent"})</span>
                  <p className="text-text-secondary">{n.content}</p>
                </div>
                {canManage && (
                  <button onClick={() => remove(n)} className="shrink-0 text-text-dim hover:text-error">
                    Forget
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
        {canManage && (
          <form onSubmit={add} className="flex flex-col sm:flex-row gap-2 pt-1">
            <input
              value={topic}
              onChange={(e) => setTopic(e.target.value)}
              placeholder="Topic, e.g. Acme-DR account"
              className="sm:w-56 bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            <input
              value={content}
              onChange={(e) => setContent(e.target.value)}
              placeholder="Fact, e.g. warm standby for Acme Prod — low usage is expected, never stop it"
              className="flex-1 bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            <button type="submit" className="px-3 py-1.5 rounded border border-border text-text-secondary hover:border-signal hover:text-signal">
              Add
            </button>
          </form>
        )}
      </div>
    </details>
  );
}

function RunHistory({ runs }: { runs: CostAgentRun[] }) {
  if (runs.length === 0) return null;
  const total = runs.reduce((n, r) => n + r.run_cost_usd, 0);
  return (
    <details className="rounded border border-border">
      <summary className="cursor-pointer px-4 py-2.5 text-sm text-text-primary">
        Run history <span className="text-text-dim text-xs">· {runs.length} runs · {usdExact(total)} spent on analysis in total</span>
      </summary>
      <div className="px-4 pb-4 overflow-x-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-1.5 pr-4">Started</th>
              <th className="font-normal py-1.5 pr-4">Trigger</th>
              <th className="font-normal py-1.5 pr-4">Status</th>
              <th className="font-normal py-1.5 pr-4 text-right">Steps</th>
              <th className="font-normal py-1.5 pr-4 text-right">Cost Explorer calls</th>
              <th className="font-normal py-1.5 text-right">Run cost</th>
            </tr>
          </thead>
          <tbody>
            {runs.map((r) => (
              <tr key={r.id} className="border-b border-border/40 align-top">
                <td className="py-1.5 pr-4 text-text-secondary whitespace-nowrap">{when(r.started_at)}</td>
                <td className="py-1.5 pr-4 text-text-secondary">{r.trigger.startsWith("manual:") ? r.trigger.slice(7) : "scheduled"}</td>
                <td className={`py-1.5 pr-4 ${r.status === "done" ? "text-running" : r.status === "running" ? "text-signal" : "text-error"}`}>
                  {r.status}
                  {r.error && <div className="text-text-dim max-w-md">{r.error}</div>}
                </td>
                <td className="py-1.5 pr-4 text-right text-text-secondary">{r.turns}</td>
                <td className="py-1.5 pr-4 text-right text-text-secondary">{r.cost_explorer_calls}</td>
                <td className="py-1.5 text-right text-text-secondary">{usdExact(r.run_cost_usd)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}
