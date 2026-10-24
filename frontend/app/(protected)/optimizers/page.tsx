"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import { EnrollmentResult, OptimizerAccountStatus, OptimizerFinding, OptimizerFindings, OptimizerService, OptimizerState, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";

const SERVICE_LABEL: Record<OptimizerService, string> = {
  cost_optimization_hub: "Cost Optimization Hub",
  compute_optimizer: "Compute Optimizer",
};

const OFF_WARNING: Record<OptimizerService, string> = {
  cost_optimization_hub: "Its recommendations stop updating and disappear from this page.",
  compute_optimizer: "AWS deletes this account's Compute Optimizer recommendations and collected metrics; turning it back on starts from scratch (~30 hours).",
};

const usd = (n: number) => `$${Math.round(n).toLocaleString()}`;

function StateBadge({ state }: { state: OptimizerState }) {
  const cls =
    state.status === "Active"
      ? "text-running border-running/40"
      : state.status === "Pending"
        ? "text-pending border-pending/40"
        : state.status === "Unknown" || state.status === "Failed"
          ? "text-error border-error/40"
          : "text-text-dim border-border";
  const label = state.status === "Active" ? "On" : state.status === "Inactive" ? "Off" : state.status;
  return (
    <span title={state.error ?? state.reason ?? undefined} className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${cls}`}>
      {label}
    </span>
  );
}

export default function OptimizersPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canManage = hasPermission("optimizer.manage");

  const [statuses, setStatuses] = useState<OptimizerAccountStatus[] | null>(null);
  const [findings, setFindings] = useState<OptimizerFindings | null>(null);
  const [loadingFindings, setLoadingFindings] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null); // "<service>:<accountId|all>"
  const [results, setResults] = useState<EnrollmentResult[] | null>(null);
  const [actionFilter, setActionFilter] = useState("all");
  const [query, setQuery] = useState("");

  const loadStatus = useCallback(async () => {
    try {
      setStatuses(await api.optimizerStatus());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read optimizer status.");
    }
  }, []);

  const loadFindings = useCallback(async (refresh = false) => {
    setLoadingFindings(true);
    try {
      setFindings(await api.optimizerFindings(refresh));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load findings.");
    } finally {
      setLoadingFindings(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
    loadFindings();
  }, [loadStatus, loadFindings]);

  async function setEnrollment(service: OptimizerService, active: boolean, accountId?: number) {
    const who = accountId === undefined ? "every connected account" : accounts.find((a) => a.id === accountId)?.name ?? "this account";
    const message = active
      ? `Turn on ${SERVICE_LABEL[service]} for ${who}? It's free. Findings appear within about a day.`
      : `Turn off ${SERVICE_LABEL[service]} for ${who}? ${OFF_WARNING[service]}`;
    if (!confirm(message)) return;
    setBusy(`${service}:${accountId ?? "all"}`);
    try {
      const res = await api.setOptimizerEnrollment(service, active, accountId === undefined ? undefined : [accountId]);
      setResults(res);
      await loadStatus();
      loadFindings();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't change the setting.");
    } finally {
      setBusy(null);
    }
  }

  const scopedStatuses = (statuses ?? []).filter((s) => selectedAccountId === "all" || s.account_id === selectedAccountId);
  const scopedFindingAccounts = (findings?.accounts ?? []).filter((a) => selectedAccountId === "all" || a.account_id === selectedAccountId);
  const allFindings = useMemo(() => scopedFindingAccounts.flatMap((a) => a.findings), [scopedFindingAccounts]);
  const actions = useMemo(() => Array.from(new Set(allFindings.map((f) => f.action ?? "Other"))).sort(), [allFindings]);

  const q = query.trim().toLowerCase();
  const visible = allFindings
    .filter((f) => actionFilter === "all" || (f.action ?? "Other") === actionFilter)
    .filter((f) => !q || [f.account_name, f.resource_id, f.resource_type, f.region, f.current, f.recommended].some((v) => (v ?? "").toLowerCase().includes(q)))
    .sort((a, b) => (b.est_monthly_savings ?? 0) - (a.est_monthly_savings ?? 0));

  // Per account: the Hub's own deduplicated total when it gave one, else the sum of findings.
  const savingsByAccount = new Map(
    scopedFindingAccounts.map((a) => [a.account_id, a.deduped_monthly_savings ?? a.findings.reduce((n, f) => n + (f.est_monthly_savings ?? 0), 0)])
  );
  const totalSavings = Array.from(savingsByAccount.values()).reduce((n, v) => n + v, 0);
  const hubOn = scopedStatuses.filter((s) => s.cost_optimization_hub.status === "Active").length;
  const coOn = scopedStatuses.filter((s) => s.compute_optimizer.status === "Active").length;
  const neither = scopedStatuses.filter((s) => s.cost_optimization_hub.status !== "Active" && s.compute_optimizer.status !== "Active");
  const unreadable = scopedStatuses.filter((s) => s.cost_optimization_hub.error || s.compute_optimizer.error);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-medium text-text-primary">AWS Optimizers</h2>
          <p className="text-xs text-text-dim mt-0.5 max-w-3xl">
            AWS&apos;s own free cost recommendations — Cost Optimization Hub (rightsizing, idle resources, Graviton, gp3, Savings Plans and Reserved
            Instances, with overlaps removed) and Compute Optimizer (EC2/EBS rightsizing and idle resources). Turn them on per account here.
          </p>
        </div>
        <button
          onClick={() => {
            loadStatus();
            loadFindings(true);
          }}
          disabled={loadingFindings}
          className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
        >
          {loadingFindings ? "Reading AWS…" : "Refresh from AWS"}
        </button>
      </div>

      {error && <p className="text-sm text-error">{error}</p>}

      {statuses && (
        <div className="rounded border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
          <p>
            Cost Optimization Hub is on in <span className="text-text-primary">{hubOn}</span> of {scopedStatuses.length} accounts, Compute Optimizer in{" "}
            <span className="text-text-primary">{coOn}</span>.{" "}
            {findings && (
              <>
                AWS currently identifies about <span className="text-text-primary">{usd(totalSavings)}/month</span> of savings across{" "}
                {allFindings.length} recommendation{allFindings.length === 1 ? "" : "s"}.
              </>
            )}
          </p>
          <ul className="mt-1.5 space-y-0.5 text-xs">
            {neither.length > 0 && (
              <li className="text-pending">
                {neither.length} account{neither.length === 1 ? " has" : "s have"} neither turned on, so AWS isn&apos;t looking for savings there:{" "}
                {neither.map((s) => s.account_name).join(", ")}.
              </li>
            )}
            {unreadable.length > 0 && (
              <li className="text-error">
                {unreadable.length} account{unreadable.length === 1 ? "" : "s"} couldn&apos;t be checked — hover the red status for the reason (usually a
                missing permission on the stored key).
              </li>
            )}
            <li className="text-text-dim">
              Newly turned-on accounts show findings after about a day (Compute Optimizer needs ~30 hours of metrics). Both are free.
            </li>
          </ul>
        </div>
      )}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
          <h3 className="text-sm font-medium text-text-primary">Accounts</h3>
          {canManage && (
            <div className="flex flex-wrap gap-2">
              {(Object.keys(SERVICE_LABEL) as OptimizerService[]).map((svc) => (
                <button
                  key={svc}
                  onClick={() => setEnrollment(svc, true)}
                  disabled={busy !== null}
                  className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-signal hover:border-signal disabled:opacity-50"
                >
                  {busy === `${svc}:all` ? "Turning on…" : `Turn on ${SERVICE_LABEL[svc]} everywhere`}
                </button>
              ))}
            </div>
          )}
        </div>

        {results && results.some((r) => !r.ok) && (
          <div className="mb-3 rounded border border-error/40 bg-error/5 px-3 py-2 text-xs">
            <p className="text-error mb-1">
              {results.filter((r) => !r.ok).length} of {results.length} account{results.length === 1 ? "" : "s"} couldn&apos;t be changed:
            </p>
            <ul className="space-y-0.5 text-text-secondary">
              {results
                .filter((r) => !r.ok)
                .map((r) => (
                  <li key={`${r.account_id}-${r.service}`}>
                    <span className="text-text-primary">{r.account_name}</span> — {r.error}
                  </li>
                ))}
            </ul>
            <p className="text-text-dim mt-1">
              Turning these on needs the account&apos;s key to allow <span className="font-mono">cost-optimization-hub:UpdateEnrollmentStatus</span>,{" "}
              <span className="font-mono">compute-optimizer:UpdateEnrollmentStatus</span> and <span className="font-mono">iam:CreateServiceLinkedRole</span>{" "}
              (see the backend README).
            </p>
          </div>
        )}
        {results && results.every((r) => r.ok) && (
          <p className="mb-3 text-xs text-running">
            Done — {results.length} account{results.length === 1 ? "" : "s"} updated.
          </p>
        )}

        {!statuses ? (
          <p className="text-sm text-text-dim">Checking every account…</p>
        ) : scopedStatuses.length === 0 ? (
          <p className="text-sm text-text-secondary">Add an AWS account from the sidebar first.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Cost Optimization Hub</th>
                <th className="font-normal py-2 pr-4">Compute Optimizer</th>
                <th className="font-normal py-2 pr-4 text-right">Findings</th>
                <th className="font-normal py-2 text-right">Savings / month</th>
              </tr>
            </thead>
            <tbody>
              {scopedStatuses.map((s) => {
                const fa = scopedFindingAccounts.find((a) => a.account_id === s.account_id);
                return (
                  <tr key={s.account_id} data-search-key={`opt-${s.account_id}`} className="border-b border-border/60 align-top">
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary">{s.account_name}</div>
                      <div className="text-xs text-text-dim font-mono">{s.aws_account_id}</div>
                    </td>
                    {(Object.keys(SERVICE_LABEL) as OptimizerService[]).map((svc) => {
                      const state = s[svc];
                      const on = state.status === "Active" || state.status === "Pending";
                      return (
                        <td key={svc} className="py-2.5 pr-4">
                          <div className="flex items-center gap-2">
                            <StateBadge state={state} />
                            {canManage && state.status !== "Unknown" && (
                              <button
                                onClick={() => setEnrollment(svc, !on, s.account_id)}
                                disabled={busy !== null}
                                className={`text-xs ${on ? "text-text-dim hover:text-error" : "text-signal hover:underline"} disabled:opacity-50`}
                              >
                                {busy === `${svc}:${s.account_id}` ? "…" : on ? "Turn off" : "Turn on"}
                              </button>
                            )}
                          </div>
                          {state.error && <div className="text-xs text-error mt-1 max-w-xs break-words">{state.error}</div>}
                        </td>
                      );
                    })}
                    <td className="py-2.5 pr-4 text-right text-text-secondary">{fa ? fa.findings.length : loadingFindings ? "…" : "—"}</td>
                    <td className="py-2.5 text-right text-text-primary">
                      {fa && (savingsByAccount.get(s.account_id) ?? 0) > 0 ? usd(savingsByAccount.get(s.account_id) ?? 0) : "—"}
                      {fa?.deduped_monthly_savings != null && <div className="text-[11px] text-text-dim">overlaps removed</div>}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
          <h3 className="text-sm font-medium text-text-primary">Findings</h3>
          <div className="flex flex-wrap items-center gap-2">
            <select value={actionFilter} onChange={(e) => setActionFilter(e.target.value)} className="text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-secondary">
              <option value="all">All actions ({allFindings.length})</option>
              {actions.map((a) => (
                <option key={a} value={a}>
                  {a} ({allFindings.filter((f) => (f.action ?? "Other") === a).length})
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter: resource, type, region"
              className="text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
            />
            <ExportButton
              name="AWS optimizer findings"
              rows={visible}
              columns={[
                { header: "Action", value: (f) => f.action },
                { header: "Resource type", value: (f) => f.resource_type },
                { header: "Resource", value: (f) => f.resource_id },
                { header: "Region", value: (f) => f.region },
                { header: "Current", value: (f) => f.current },
                { header: "Recommended", value: (f) => f.recommended },
                { header: "Est. monthly savings (USD)", value: (f) => f.est_monthly_savings },
                { header: "Savings %", value: (f) => f.savings_percent },
                { header: "Effort", value: (f) => f.effort },
                { header: "Restart needed", value: (f) => f.restart_needed },
                { header: "Rollback possible", value: (f) => f.rollback_possible },
                { header: "Source", value: (f) => f.source },
              ]}
            />
          </div>
        </div>

        {loadingFindings && !findings ? (
          <p className="text-sm text-text-dim">Reading recommendations from every account…</p>
        ) : visible.length === 0 ? (
          <p className="text-sm text-text-secondary">
            {allFindings.length === 0
              ? "No findings yet. Turn the optimizers on above; recommendations appear within about a day."
              : "No findings match these filters."}
          </p>
        ) : (
          <FindingsTable rows={visible} />
        )}
        {scopedFindingAccounts.some((a) => a.errors.length) && (
          <details className="mt-2 text-xs text-text-dim">
            <summary className="cursor-pointer text-pending">Some regions couldn&apos;t be read</summary>
            <ul className="mt-1 space-y-0.5">
              {scopedFindingAccounts.flatMap((a) => a.errors.map((e) => <li key={`${a.account_id}-${e}`}>{a.account_name}: {e}</li>))}
            </ul>
          </details>
        )}
      </section>
    </div>
  );
}

function FindingsTable({ rows }: { rows: OptimizerFinding[] }) {
  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-text-dim border-b border-border">
          <th className="font-normal py-2 pr-4">Action</th>
          <th className="font-normal py-2 pr-4">Resource</th>
          <th className="font-normal py-2 pr-4">Account</th>
          <th className="font-normal py-2 pr-4">Change</th>
          <th className="font-normal py-2 pr-4 text-right">Savings / month</th>
          <th className="font-normal py-2">Effort</th>
        </tr>
      </thead>
      <tbody>
        {rows.slice(0, 500).map((f, i) => (
          <tr key={`${f.account_id}-${f.resource_id}-${f.action}-${i}`} className="border-b border-border/60 align-top">
            <td className="py-2.5 pr-4 text-text-primary whitespace-nowrap">{f.action ?? "—"}</td>
            <td className="py-2.5 pr-4">
              <div className="font-mono text-xs text-text-primary break-all">{f.resource_id ?? "—"}</div>
              <div className="text-xs text-text-dim">{[f.resource_type, f.region].filter(Boolean).join(" · ")}</div>
            </td>
            <td className="py-2.5 pr-4 text-text-secondary">{f.account_name}</td>
            <td className="py-2.5 pr-4 text-xs text-text-secondary">
              {f.current ?? "—"}
              {f.recommended && <span className="text-text-dim"> → </span>}
              {f.recommended && <span className="text-text-primary">{f.recommended}</span>}
            </td>
            <td className="py-2.5 pr-4 text-right whitespace-nowrap">
              <div className="text-text-primary">{f.est_monthly_savings != null ? `$${f.est_monthly_savings.toLocaleString(undefined, { maximumFractionDigits: 0 })}` : "—"}</div>
              {f.savings_percent != null && <div className="text-[11px] text-text-dim">{Math.round(f.savings_percent)}%</div>}
            </td>
            <td className="py-2.5 text-xs text-text-secondary">
              {f.effort ?? "—"}
              {f.restart_needed && <div className="text-pending">restart needed</div>}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
