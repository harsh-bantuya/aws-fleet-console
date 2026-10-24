"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { BillingMonthly, BillingSyncStatus, Finding, LatestFindings, ReportJob, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/lib/auth-context";
import { useAccountFilter } from "@/lib/account-context";
import {
  accountColors,
  accountShareForMonth,
  compareServices,
  currencyForMonth,
  forecastMonthTotal,
  formatCompact,
  formatMonth,
  isCurrentMonth,
  monthlyTrend,
  serviceTotalsForMonth,
} from "@/lib/billing-aggregate";
import MonthlyTrendChart from "@/components/billing/MonthlyTrendChart";
import DonutChart from "@/components/billing/DonutChart";

// An account's spend is flagged as "rising" past both thresholds, so tiny accounts
// with a big % jump on a few dollars don't crowd out real movers.
const RISING_PCT = 15;
const RISING_ABS = 50;

const SEVERITY: Record<Finding["severity"], { label: string; className: string; icon: string }> = {
  critical: { label: "Critical", className: "text-error border-error/40 bg-error/10", icon: "M12 9v4M12 17h.01M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z" },
  high: { label: "High", className: "text-pending border-pending/40 bg-pending/10", icon: "M12 8v4M12 16h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" },
  medium: { label: "Medium", className: "text-text-secondary border-border bg-surfaceRaised", icon: "M12 16v-4M12 8h.01M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18z" },
};
const SEVERITY_ORDER = { critical: 0, high: 1, medium: 2 };

function SeverityBadge({ severity }: { severity: Finding["severity"] }) {
  const s = SEVERITY[severity];
  return (
    <span className={`inline-flex items-center gap-1 rounded border px-1.5 py-0.5 text-[11px] font-medium ${s.className}`}>
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3" aria-hidden>
        <path d={s.icon} />
      </svg>
      {s.label}
    </span>
  );
}

function StatTile({
  label,
  value,
  sub,
  delta,
}: {
  label: string;
  value: string;
  sub?: React.ReactNode;
  delta?: { pct: number; vs: string } | null;
}) {
  return (
    <div className="border border-border rounded p-4 bg-surface">
      <p className="text-xs text-text-dim">{label}</p>
      <p className="text-2xl font-semibold text-text-primary mt-1">{value}</p>
      {delta && (
        <p className={`text-xs mt-1 ${delta.pct > 0 ? "text-error" : delta.pct < 0 ? "text-running" : "text-text-secondary"}`}>
          {delta.pct > 0 ? "▲" : delta.pct < 0 ? "▼" : "—"} {Math.abs(delta.pct).toFixed(0)}% {delta.vs}
        </p>
      )}
      {sub && <p className="text-xs mt-1 text-text-secondary">{sub}</p>}
    </div>
  );
}

type FindingItem = NonNullable<Finding["items"]>[number];
const ITEMS_PAGE = 50;

// One expandable problem row: what it is, where it lies (accounts), and — expanded —
// the exact resources, filterable by account.
function ProblemRow({
  severity,
  title,
  kind,
  count,
  where,
  waste,
  items,
  children,
}: {
  severity: Finding["severity"];
  title: string;
  kind: string;
  count: number;
  where: { account_name: string; count: number }[];
  waste?: number | null;
  items?: FindingItem[];
  children?: React.ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const [account, setAccount] = useState<string | null>(null);
  const [limit, setLimit] = useState(ITEMS_PAGE);
  const shown = (items ?? []).filter((i) => !account || i.account_name === account);

  return (
    <div className="py-3">
      <button onClick={() => setOpen((o) => !o)} aria-expanded={open} className="w-full text-left">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
          <SeverityBadge severity={severity} />
          <span className="text-sm text-text-primary flex-1 min-w-[12rem]">{title}</span>
          <span className="text-xs text-text-dim">{kind}</span>
          {waste != null && <span className="text-xs font-mono text-text-secondary">~{formatCompact(waste, "USD")}/mo</span>}
          <span className="text-sm font-mono font-semibold text-text-primary w-12 text-right">{count}</span>
          <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} className={`w-3.5 h-3.5 text-text-dim transition-transform ${open ? "rotate-180" : ""}`} aria-hidden>
            <path d="M6 9l6 6 6-6" />
          </svg>
        </div>
        <p className="text-xs text-text-dim mt-1.5 pl-0.5">
          <span className="text-text-secondary">Where: </span>
          {where.slice(0, 4).map((w, i) => (
            <span key={w.account_name}>
              {i > 0 && ", "}
              {w.account_name} <span className="font-mono">({w.count})</span>
            </span>
          ))}
          {where.length > 4 && ` +${where.length - 4} more account${where.length - 4 === 1 ? "" : "s"}`}
        </p>
      </button>

      {open && (
        <div className="mt-3 pl-0.5">
          {children}
          {items === undefined ? (
            !children && <p className="text-xs text-text-dim">This scan predates resource-level detail — run a new scan to see each affected resource.</p>
          ) : (
            <>
              {where.length > 1 && (
                <div className="flex flex-wrap gap-1.5 mb-2">
                  <button
                    onClick={() => setAccount(null)}
                    className={`text-xs rounded px-2 py-0.5 border ${!account ? "border-signal text-signal" : "border-border text-text-secondary hover:text-text-primary"}`}
                  >
                    All <span className="font-mono">{count}</span>
                  </button>
                  {where.map((w) => (
                    <button
                      key={w.account_name}
                      onClick={() => {
                        setAccount(w.account_name);
                        setLimit(ITEMS_PAGE);
                      }}
                      className={`text-xs rounded px-2 py-0.5 border ${account === w.account_name ? "border-signal text-signal" : "border-border text-text-secondary hover:text-text-primary"}`}
                    >
                      {w.account_name} <span className="font-mono">{w.count}</span>
                    </button>
                  ))}
                </div>
              )}
              <div className="max-h-80 overflow-auto rounded border border-border/60">
                <table className="w-full text-xs">
                  <thead className="sticky top-0 bg-surface">
                    <tr className="text-left text-text-dim border-b border-border/60">
                      <th className="font-normal py-1.5 px-2">Account</th>
                      <th className="font-normal py-1.5 px-2">Region</th>
                      <th className="font-normal py-1.5 px-2">Resource</th>
                      <th className="font-normal py-1.5 px-2">Detail</th>
                    </tr>
                  </thead>
                  <tbody>
                    {shown.slice(0, limit).map((i, idx) => (
                      <tr key={`${i.account_name}-${i.resource}-${idx}`} className="border-b border-border/40">
                        <td className="py-1.5 px-2 text-text-secondary">{i.account_name}</td>
                        <td className="py-1.5 px-2 text-text-dim font-mono">{i.region}</td>
                        <td className="py-1.5 px-2 text-text-primary font-mono">{i.resource}</td>
                        <td className="py-1.5 px-2 text-text-secondary">{i.detail}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {shown.length > limit && (
                <button onClick={() => setLimit((l) => l + ITEMS_PAGE * 4)} className="text-xs text-signal mt-2 hover:underline">
                  Show more ({shown.length - limit} remaining)
                </button>
              )}
              {count > (items?.length ?? 0) && !account && (
                <p className="text-[11px] text-text-dim mt-1">Showing the first {items?.length} — the full list is in the report’s sheet.</p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function pctChange(cur: number, prev: number): number | null {
  return prev > 0 ? ((cur - prev) / prev) * 100 : null;
}

export default function DashboardPage() {
  const { hasPermission } = useAuth();
  const { accounts, setSelectedAccountId } = useAccountFilter();
  const canBilling = hasPermission("billing.view");
  const canScan = hasPermission("reports.generate");

  const [monthly, setMonthly] = useState<BillingMonthly[]>([]);
  const [sync, setSync] = useState<BillingSyncStatus | null>(null);
  const [findings, setFindings] = useState<LatestFindings>(null);
  const [scanJob, setScanJob] = useState<ReportJob | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const accountKey = accounts.map((a) => a.id).join(",");
  const load = useCallback(async () => {
    setError(null);
    try {
      const [m, st, f, jobs] = await Promise.all([
        canBilling ? api.billingMonthlySummary() : Promise.resolve([]),
        canBilling ? api.billingSyncStatus() : Promise.resolve(null),
        canScan ? api.latestFindings() : Promise.resolve(null),
        canScan ? api.listReports() : Promise.resolve([]),
      ]);
      setMonthly(m);
      setSync(st);
      setFindings(f);
      setScanJob(jobs.find((j) => j.status === "running") ?? null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load the dashboard.");
    } finally {
      setLoading(false);
    }
  }, [canBilling, canScan]);

  useEffect(() => {
    load();
  }, [load, accountKey]);

  // While a scan (or the cost sync) is running, poll; reload everything when it ends.
  const busy = !!scanJob || (!!sync && (sync.running || sync.pending_account_ids.length > 0));
  useEffect(() => {
    if (!busy) return;
    const t = setInterval(async () => {
      try {
        const [jobs, st] = await Promise.all([canScan ? api.listReports() : Promise.resolve([]), canBilling ? api.billingSyncStatus() : Promise.resolve(null)]);
        const running = jobs.find((j) => j.status === "running") ?? null;
        const syncBusy = !!st && (st.running || st.pending_account_ids.length > 0);
        setScanJob(running);
        setSync(st);
        if (!running && !syncBusy) load();
      } catch {
        // transient — try again next tick
      }
    }, 4000);
    return () => clearInterval(t);
  }, [busy, canScan, canBilling, load]);

  async function runScan() {
    try {
      setScanJob(await api.startReport());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start a scan.");
    }
  }

  // --- cost figures (all accounts) ---
  const trend = useMemo(() => monthlyTrend(monthly, "all"), [monthly]);
  const current = trend[trend.length - 1] ?? null;
  const currentIsPartial = !!current && isCurrentMonth(current.month);
  const forecast = current && currentIsPartial ? forecastMonthTotal(current.total, current.month) : null;
  // Trend comparisons use the last two *complete* months — a partial month vs a full
  // one would always look like a drop.
  const complete = trend.filter((p) => !isCurrentMonth(p.month));
  const lastFull = complete[complete.length - 1] ?? null;
  const prevFull = complete[complete.length - 2] ?? null;
  const currency = current?.currency ?? "USD";
  const fullChange = lastFull && prevFull ? pctChange(lastFull.total, prevFull.total) : null;
  const forecastChange = forecast !== null && lastFull ? pctChange(forecast, lastFull.total) : null;

  const colors = useMemo(() => accountColors(monthly), [monthly]);
  const shareSegments = useMemo(
    () => (current ? accountShareForMonth(monthly, accounts, current.month, colors) : []),
    [monthly, accounts, current, colors]
  );

  const serviceMovers = useMemo(() => {
    if (!lastFull || !prevFull) return [];
    return compareServices(serviceTotalsForMonth(monthly, "all", prevFull.month), serviceTotalsForMonth(monthly, "all", lastFull.month), 40)
      .map((r) => ({ ...r, delta: r.costB - r.costA }))
      .filter((r) => Math.abs(r.delta) >= 1)
      .sort((a, b) => Math.abs(b.delta) - Math.abs(a.delta))
      .slice(0, 6);
  }, [monthly, lastFull, prevFull]);

  const risingAccounts = useMemo(() => {
    if (!lastFull || !prevFull) return [];
    return accounts
      .map((a) => {
        const cur = monthly.filter((r) => r.account_id === a.id && r.month === lastFull.month).reduce((s, r) => s + r.total_cost, 0);
        const prev = monthly.filter((r) => r.account_id === a.id && r.month === prevFull.month).reduce((s, r) => s + r.total_cost, 0);
        return { id: a.id, name: a.name, cur, prev, delta: cur - prev, pct: pctChange(cur, prev) };
      })
      .filter((r) => r.delta >= RISING_ABS && (r.pct === null || r.pct >= RISING_PCT))
      .sort((a, b) => b.delta - a.delta);
  }, [accounts, monthly, lastFull, prevFull]);

  const sortedFindings = useMemo(
    () => (findings?.findings ?? []).filter((f) => f.count > 0).sort((a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity] || b.count - a.count),
    [findings]
  );
  const urgentFindings = sortedFindings.filter((f) => f.severity !== "medium");
  const mediumFindings = sortedFindings.filter((f) => f.severity === "medium");
  // One per problem row: each critical/high finding, sharply rising spend, failed cost fetches.
  const urgentCount = urgentFindings.length + (risingAccounts.length > 0 ? 1 : 0) + (sync && sync.failed.length > 0 ? 1 : 0);
  const totalWaste = sortedFindings.reduce((s, f) => s + (f.est_monthly_waste ?? 0), 0);

  if (!canBilling && !canScan) {
    return <p className="text-sm text-text-secondary">You don’t have access to billing or reports, so there’s nothing to show here yet.</p>;
  }

  return (
    <div className="max-w-7xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
        <div>
          <h2 className="text-base font-medium text-text-primary">Overview</h2>
          <p className="text-xs text-text-dim mt-0.5">Spend trends and the things that need attention, across all {accounts.length} accounts.</p>
        </div>
        {busy && <span className="text-xs text-pending">{scanJob ? `Scanning accounts… ${scanJob.done}/${scanJob.total}` : "Fetching cost data…"}</span>}
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {/* Headline numbers */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-4">
        {canBilling && (
          <>
            <StatTile
              label={current ? `${formatMonth(current.month)} spend${currentIsPartial ? " so far" : ""}` : "This month"}
              value={loading ? "…" : current ? formatCompact(current.total, currency) : "—"}
              // A partial month is compared by its projected month-end total — raw
              // month-to-date vs a full month would always read as a drop.
              delta={
                currentIsPartial
                  ? forecastChange !== null && lastFull
                    ? { pct: forecastChange, vs: `vs ${formatMonth(lastFull.month)} (projected)` }
                    : null
                  : current && lastFull && prevFull
                    ? { pct: fullChange ?? 0, vs: `vs ${formatMonth(prevFull.month)}` }
                    : null
              }
              sub={forecast !== null ? `On track for ~${formatCompact(forecast, currency)} by month end` : undefined}
            />
            <StatTile
              label={lastFull ? `${formatMonth(lastFull.month)} (last full month)` : "Last full month"}
              value={loading ? "…" : lastFull ? formatCompact(lastFull.total, currency) : "—"}
              delta={fullChange !== null && prevFull ? { pct: fullChange, vs: `vs ${formatMonth(prevFull.month)}` } : null}
            />
          </>
        )}
        <StatTile
          label="Accounts"
          value={String(accounts.length)}
          sub={
            sync?.failed.length
              ? `${sync.failed.length} couldn’t fetch cost data`
              : findings
                ? `${findings.totals.ec2_running ?? 0} servers running · ${findings.totals.rds_instances ?? 0} databases`
                : "All cost data up to date"
          }
        />
      </div>

      <div className="border border-border rounded p-4 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-medium text-text-primary">
              Needs attention <span className="font-mono text-error ml-1">{loading ? "…" : urgentCount}</span>
            </h3>
            <p className="text-xs text-text-dim mt-0.5">
              {canScan
                ? findings
                  ? `Critical and high items first · security & waste from the scan at ${new Date(findings.generated_at).toLocaleString()}`
                  : "Run a scan to check every account for security and waste problems (read-only, ~3 minutes)."
                : "Cost items only — security checks need the reports permission."}
              {totalWaste > 0 && ` · ~${formatCompact(totalWaste, "USD")}/mo in idle resources (approx.)`}
            </p>
          </div>
          {canScan && (
            <div className="flex flex-wrap gap-2">
              <ExportButton
                name="Findings"
                label="Export findings"
                rows={sortedFindings.flatMap((f) =>
                  f.items?.length ? f.items.map((item) => ({ f, item })) : [{ f, item: null as NonNullable<Finding["items"]>[number] | null }]
                )}
                columns={[
                  { header: "Severity", value: (x) => x.f.severity },
                  { header: "Category", value: (x) => x.f.category },
                  { header: "Finding", value: (x) => x.f.title },
                  { header: "Account", value: (x) => x.item?.account_name ?? x.f.by_account.map((a) => `${a.account_name} (${a.count})`) },
                  { header: "Region", value: (x) => x.item?.region },
                  { header: "Resource", value: (x) => x.item?.resource },
                  { header: "Detail", value: (x) => x.item?.detail },
                  { header: "Est. monthly waste (USD, whole finding)", value: (x) => x.f.est_monthly_waste },
                ]}
              />
              <Link href="/reports" className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
                Full report
              </Link>
              <button onClick={runScan} disabled={!!scanJob} className="text-xs px-3 py-1.5 rounded bg-signal text-bg font-medium disabled:opacity-50">
                {scanJob ? `Scanning… ${Math.round((scanJob.done / Math.max(1, scanJob.total)) * 100)}%` : findings ? "Run new scan" : "Run first scan"}
              </button>
            </div>
          )}
        </div>

        {!loading && urgentCount === 0 && mediumFindings.length === 0 ? (
          <p className="text-xs text-text-secondary mt-3">Nothing needs attention right now.</p>
        ) : (
          <div className="divide-y divide-border/60 mt-1">
            {sync && sync.failed.length > 0 && (
              <ProblemRow
                severity="high"
                title="Cost data couldn’t be fetched"
                kind="Billing"
                count={sync.failed.length}
                where={sync.failed.map((f) => ({ account_name: accounts.find((a) => a.id === f.account_id)?.name ?? String(f.account_id), count: 1 }))}
                items={sync.failed.map((f) => ({
                  account_name: accounts.find((a) => a.id === f.account_id)?.name ?? String(f.account_id),
                  region: "global",
                  resource: "Cost Explorer",
                  detail: f.message,
                }))}
              />
            )}
            {risingAccounts.length > 0 && (
              <ProblemRow
                severity="high"
                title={`Spend rose sharply in ${formatMonth(lastFull!.month)}`}
                kind="Cost trend"
                count={risingAccounts.length}
                where={risingAccounts.map((r) => ({ account_name: r.name, count: 1 }))}
                items={risingAccounts.map((r) => ({
                  account_name: r.name,
                  region: "all",
                  resource: `${formatCompact(r.prev, currency)} → ${formatCompact(r.cur, currency)}`,
                  detail: `▲ ${r.pct !== null ? `${r.pct.toFixed(0)}%` : "new spend"} (+${formatCompact(r.delta, currency)}) vs ${formatMonth(prevFull!.month)}`,
                }))}
              />
            )}
            {[...urgentFindings, ...mediumFindings].map((f) => (
              <ProblemRow
                key={f.key}
                severity={f.severity}
                title={f.title}
                kind={f.category === "cost" ? "Waste" : "Security"}
                count={f.count}
                where={f.by_account}
                waste={f.est_monthly_waste}
                items={f.items}
              />
            ))}
          </div>
        )}
      </div>

      {canBilling && (
        <div className="grid grid-cols-1 xl:grid-cols-5 gap-4 mb-6">
          <div className="xl:col-span-3 border border-border rounded p-4">
            <h3 className="text-sm font-medium text-text-primary">Spending trend</h3>
            <p className="text-xs text-text-dim mt-0.5 mb-3">All accounts · monthly</p>
            {loading ? <p className="text-xs text-text-dim">Loading…</p> : <MonthlyTrendChart points={trend} />}
          </div>
          <div className="xl:col-span-2 border border-border rounded p-4">
            <h3 className="text-sm font-medium text-text-primary">Share by account</h3>
            <p className="text-xs text-text-dim mt-0.5 mb-4">
              {current ? `${formatMonth(current.month)}${currentIsPartial ? " so far" : ""}` : "—"}
            </p>
            <DonutChart segments={shareSegments} currency={current ? currencyForMonth(monthly, current.month) : "USD"} centerLabel="all accounts" />
          </div>
        </div>
      )}

      <div className="grid grid-cols-1 xl:grid-cols-2 gap-4 mb-6">
        {canBilling && (
          <>
            <div className="border border-border rounded p-4">
              <h3 className="text-sm font-medium text-text-primary">Accounts with rising spend</h3>
              <p className="text-xs text-text-dim mt-0.5 mb-3">
                {lastFull && prevFull
                  ? `${formatMonth(lastFull.month)} vs ${formatMonth(prevFull.month)} · up ≥${RISING_PCT}% and ≥$${RISING_ABS}`
                  : "Needs two complete months of history"}
              </p>
              {risingAccounts.length === 0 ? (
                <p className="text-xs text-text-secondary">No account’s spend rose sharply.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {risingAccounts.map((r) => (
                    <li key={r.id}>
                      <Link
                        href="/billing"
                        onClick={() => setSelectedAccountId(r.id)}
                        className="flex items-center justify-between gap-3 py-2 text-xs hover:text-signal"
                      >
                        <span className="text-text-primary truncate">{r.name}</span>
                        <span className="flex items-center gap-3 shrink-0 font-mono">
                          <span className="text-text-dim">
                            {formatCompact(r.prev, currency)} → {formatCompact(r.cur, currency)}
                          </span>
                          <span className="text-error">
                            ▲ {r.pct !== null ? `${r.pct.toFixed(0)}%` : "new"} (+{formatCompact(r.delta, currency)})
                          </span>
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border border-border rounded p-4">
              <h3 className="text-sm font-medium text-text-primary">Biggest cost changes by service</h3>
              <p className="text-xs text-text-dim mt-0.5 mb-3">
                {lastFull && prevFull ? `${formatMonth(lastFull.month)} vs ${formatMonth(prevFull.month)} · all accounts` : "Needs two complete months of history"}
              </p>
              {serviceMovers.length === 0 ? (
                <p className="text-xs text-text-secondary">No notable changes.</p>
              ) : (
                <ul className="divide-y divide-border/60">
                  {serviceMovers.map((r) => (
                    <li key={r.service} className="flex items-center justify-between gap-3 py-2 text-xs">
                      <span className="text-text-secondary truncate">{r.service}</span>
                      <span className="flex items-center gap-3 shrink-0 font-mono">
                        <span className="text-text-dim">{formatCompact(r.costB, currency)}</span>
                        <span className={r.delta > 0 ? "text-error" : "text-running"}>
                          {r.delta > 0 ? "▲ +" : "▼ -"}
                          {formatCompact(Math.abs(r.delta), currency)}
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
