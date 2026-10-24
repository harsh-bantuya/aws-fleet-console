"use client";

import { useEffect, useState, useCallback, useMemo } from "react";
import { Billing, BillingMonthly, BillingSyncStatus, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import {
  accountColors,
  accountLeaderboard,
  accountShareForMonth,
  currencyForMonth,
  availableMonths,
  categoryTotalsForMonth,
  changeNarrative,
  compareServices,
  formatMonth,
  isCurrentMonth,
  forecastMonthTotal,
  monthOverMonth,
  monthTotal,
  monthlyTrend,
  serviceTotalsForMonth,
  topMover,
} from "@/lib/billing-aggregate";
import MonthlyTrendChart from "@/components/billing/MonthlyTrendChart";
import MonthCompareChart from "@/components/billing/MonthCompareChart";
import ExecutiveSummary from "@/components/billing/ExecutiveSummary";
import DonutChart from "@/components/billing/DonutChart";
import { CATEGORY_COLOR, Category } from "@/lib/service-categories";
import AccountLeaderboard, { AccountDataStatus } from "@/components/billing/AccountLeaderboard";
import InvoicesPanel from "@/components/billing/InvoicesPanel";

export default function BillingPage() {
  const { accounts, selectedAccountId, setSelectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canRefresh = hasPermission("billing.refresh");
  const [rows, setRows] = useState<Billing[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [refreshing, setRefreshing] = useState<number | null>(null);

  const [monthlyRows, setMonthlyRows] = useState<BillingMonthly[]>([]);
  const [loadingMonthly, setLoadingMonthly] = useState(true);
  const [monthlyError, setMonthlyError] = useState<string | null>(null);
  const [refreshingMonthly, setRefreshingMonthly] = useState(false);
  const [monthA, setMonthA] = useState<string>("");
  const [monthB, setMonthB] = useState<string>("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setRows(await api.billingSummary());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load billing data.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadMonthly = useCallback(async () => {
    setLoadingMonthly(true);
    setMonthlyError(null);
    try {
      setMonthlyRows(await api.billingMonthlySummary());
    } catch (err) {
      setMonthlyError(err instanceof Error ? err.message : "Couldn't load monthly billing history.");
    } finally {
      setLoadingMonthly(false);
    }
  }, []);

  // Reload whenever the account list changes (e.g. an account was just added) —
  // the backend queues a cost fetch for new accounts on its own.
  const accountKey = accounts.map((a) => a.id).join(",");
  useEffect(() => {
    load();
    loadMonthly();
  }, [load, loadMonthly, accountKey]);

  // Background cost sync: poll while it's filling accounts, reload once it finishes.
  const [sync, setSync] = useState<BillingSyncStatus | null>(null);
  const syncBusy = !!sync && (sync.running || sync.pending_account_ids.length > 0);
  useEffect(() => {
    let cancelled = false;
    let wasBusy = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    async function poll() {
      try {
        const status = await api.billingSyncStatus();
        if (cancelled) return;
        setSync(status);
        const busy = status.running || status.pending_account_ids.length > 0;
        if (wasBusy && !busy) {
          load();
          loadMonthly();
        }
        wasBusy = busy;
        timer = setTimeout(poll, busy ? 4000 : 30000);
      } catch {
        if (!cancelled) timer = setTimeout(poll, 30000);
      }
    }
    poll();
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [load, loadMonthly, accountKey]);

  const statusFor = useCallback(
    (accountId: number): AccountDataStatus | null => {
      if (!sync) return null;
      const failed = sync.failed.find((f) => f.account_id === accountId);
      if (failed) return { kind: "failed", message: failed.message };
      if (sync.pending_account_ids.includes(accountId) || sync.running) return { kind: "syncing" };
      return null;
    },
    [sync]
  );

  const monthOptions = useMemo(() => availableMonths(monthlyRows, selectedAccountId), [monthlyRows, selectedAccountId]);
  const trendPoints = useMemo(() => monthlyTrend(monthlyRows, selectedAccountId), [monthlyRows, selectedAccountId]);
  const latestMonth = trendPoints.length > 0 ? trendPoints[trendPoints.length - 1].month : null;

  // --- executive overview: this month vs last month, projected month-end, biggest driver ---
  const mom = useMemo(() => monthOverMonth(trendPoints), [trendPoints]);

  const forecast = useMemo(() => {
    if (!mom || !latestMonth) return null;
    return forecastMonthTotal(mom.current, latestMonth);
  }, [mom, latestMonth]);

  const currentCategoryTotals = useMemo(
    () => (latestMonth ? categoryTotalsForMonth(monthlyRows, selectedAccountId, latestMonth) : []),
    [monthlyRows, selectedAccountId, latestMonth]
  );
  const topDriver = currentCategoryTotals[0] ?? null;

  const overviewMover = useMemo(() => {
    if (!mom) return null;
    const rows = compareServices(
      categoryTotalsForMonth(monthlyRows, selectedAccountId, mom.previousMonth),
      categoryTotalsForMonth(monthlyRows, selectedAccountId, mom.currentMonth),
      8
    );
    return topMover(rows);
  }, [monthlyRows, selectedAccountId, mom]);

  const overviewNarrative = mom
    ? changeNarrative({ delta: mom.delta, deltaPct: mom.deltaPct, mover: overviewMover, currency: mom.currency, suffix: "versus last month" })
    : null;

  // --- portfolio: rank every account by this month's spend (only meaningful across all accounts) ---
  const leaderboard = useMemo(() => {
    if (selectedAccountId !== "all") return [];
    return accountLeaderboard(monthlyRows, accounts, latestMonth ?? "", mom?.previousMonth ?? null);
  }, [monthlyRows, accounts, selectedAccountId, latestMonth, mom]);

  // --- where the money goes: part-to-whole for one month (defaults to the latest) ---
  const [shareMonth, setShareMonth] = useState<string>("");
  const pieMonth = shareMonth && monthOptions.includes(shareMonth) ? shareMonth : latestMonth ?? "";
  const colorsByAccount = useMemo(() => accountColors(monthlyRows), [monthlyRows]);
  const categorySegments = useMemo(
    () =>
      pieMonth
        ? categoryTotalsForMonth(monthlyRows, selectedAccountId, pieMonth).map((c) => ({
            key: c.service,
            label: c.service,
            value: c.cost,
            color: CATEGORY_COLOR[c.service as Category] ?? "var(--viz-other)",
          }))
        : [],
    [monthlyRows, selectedAccountId, pieMonth]
  );
  const accountSegments = useMemo(
    () => (pieMonth && selectedAccountId === "all" ? accountShareForMonth(monthlyRows, accounts, pieMonth, colorsByAccount) : []),
    [monthlyRows, accounts, selectedAccountId, pieMonth, colorsByAccount]
  );
  const pieCurrency = pieMonth ? currencyForMonth(monthlyRows, pieMonth) : "USD";

  // --- two-month comparison: category rollup by default, exact AWS service names available on demand ---
  useEffect(() => {
    if (monthOptions.length === 0) return;
    if (!monthOptions.includes(monthA) || !monthOptions.includes(monthB) || monthA === monthB) {
      setMonthB(monthOptions[monthOptions.length - 1]);
      setMonthA(monthOptions[Math.max(0, monthOptions.length - 2)]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [monthOptions.join(",")]);

  const totalA = monthA ? monthTotal(monthlyRows, selectedAccountId, monthA) : null;
  const totalB = monthB ? monthTotal(monthlyRows, selectedAccountId, monthB) : null;
  const delta = totalA && totalB ? totalB.total - totalA.total : null;
  const deltaPct = totalA && totalB && totalA.total !== 0 ? (delta! / totalA.total) * 100 : null;

  const compareCategoryRows = useMemo(() => {
    if (!monthA || !monthB) return [];
    return compareServices(
      categoryTotalsForMonth(monthlyRows, selectedAccountId, monthA),
      categoryTotalsForMonth(monthlyRows, selectedAccountId, monthB),
      8
    );
  }, [monthlyRows, selectedAccountId, monthA, monthB]);

  const compareServiceRows = useMemo(() => {
    if (!monthA || !monthB) return [];
    return compareServices(
      serviceTotalsForMonth(monthlyRows, selectedAccountId, monthA),
      serviceTotalsForMonth(monthlyRows, selectedAccountId, monthB),
      10
    );
  }, [monthlyRows, selectedAccountId, monthA, monthB]);

  const compareMover = useMemo(() => topMover(compareCategoryRows), [compareCategoryRows]);
  const compareNarrative =
    totalA && totalB && monthA && monthB
      ? changeNarrative({
          delta: delta!,
          deltaPct,
          mover: compareMover,
          currency: totalB.currency,
          suffix: `from ${formatMonth(monthA)} to ${formatMonth(monthB)}`,
        })
      : null;

  async function handleRefreshMonthly() {
    if (selectedAccountId === "all") return;
    if (
      !confirm(
        "Fetch up to 12 months of billing history from AWS Cost Explorer for this account now? This calls a billed API directly (~$0.01), instead of waiting for the daily cache cycle."
      )
    )
      return;
    setRefreshingMonthly(true);
    try {
      const refreshed = await api.refreshBillingMonthly(selectedAccountId);
      setMonthlyRows((prev) => [...prev.filter((r) => r.account_id !== selectedAccountId), ...refreshed]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't refresh monthly billing history.");
    } finally {
      setRefreshingMonthly(false);
    }
  }

  async function ensureLoaded(accountId: number) {
    // Populates the cache for an account that hasn't been fetched yet — this is the
    // free lazy-refresh path (only calls Cost Explorer if the cache is missing/stale).
    if (!rows.some((r) => r.account_id === accountId)) {
      const row = await api.getBilling(accountId);
      setRows((prev) => [...prev.filter((r) => r.account_id !== accountId), row]);
    }
  }

  async function handleRefresh(accountId: number) {
    if (!confirm("Refresh from AWS Cost Explorer now? This calls a billed API directly (~$0.01), instead of waiting for the daily cache cycle.")) return;
    setRefreshing(accountId);
    try {
      const row = await api.refreshBilling(accountId);
      setRows((prev) => [...prev.filter((r) => r.account_id !== accountId), row]);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't refresh billing data.");
    } finally {
      setRefreshing(null);
    }
  }

  const visibleAccounts = selectedAccountId === "all" ? accounts : accounts.filter((a) => a.id === selectedAccountId);
  const scopeLabel = selectedAccountId === "all" ? "All accounts, summed" : accounts.find((a) => a.id === selectedAccountId)?.name ?? "";

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Billing</h2>
          <p className="text-xs text-text-dim mt-0.5">
            Last 30 days, cached — Cost Explorer is billed per API call, so each account refreshes automatically at most
            once a day. New accounts are fetched as soon as they’re added.
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButton
            name="Cost by service (30 days)"
            label="Export 30-day costs"
            rows={rows
              .filter((r) => selectedAccountId === "all" || r.account_id === selectedAccountId)
              .flatMap((r) => r.by_service.map((svc) => ({ ...r, svc })))}
            columns={[
              { header: "Period start", value: (x) => x.period_start },
              { header: "Period end", value: (x) => x.period_end },
              { header: "Service", value: (x) => x.svc.service },
              { header: "Cost", value: (x) => x.svc.cost },
              { header: "Currency", value: (x) => x.currency },
              { header: "Data as of", value: (x) => x.fetched_at },
            ]}
          />
          <ExportButton
            name="Monthly cost history"
            label="Export monthly history"
            rows={monthlyRows
              .filter((r) => selectedAccountId === "all" || r.account_id === selectedAccountId)
              .flatMap((r) => (r.by_service.length ? r.by_service : [{ service: "(total)", cost: r.total_cost }]).map((svc) => ({ ...r, svc })))}
            columns={[
              { header: "Month", value: (x) => x.month },
              { header: "Service", value: (x) => x.svc.service },
              { header: "Cost", value: (x) => x.svc.cost },
              { header: "Month total", value: (x) => x.total_cost },
              { header: "Currency", value: (x) => x.currency },
            ]}
          />
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh list (cache only)
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      <div className="border border-border rounded p-4 mb-6">
        <h3 className="text-sm font-medium text-text-primary mb-3">Overview</h3>
        {loadingMonthly ? (
          <p className="text-xs text-text-dim">Loading…</p>
        ) : (
          <ExecutiveSummary scopeLabel={scopeLabel} mom={mom} forecast={forecast} topDriver={topDriver} narrative={overviewNarrative} />
        )}
      </div>

      {selectedAccountId === "all" && leaderboard.length > 0 && (
        <div className="border border-border rounded p-4 mb-6">
          <div className="mb-3">
            <h3 className="text-sm font-medium text-text-primary">Spend by account</h3>
            <p className="text-xs text-text-dim mt-0.5">
              {latestMonth ? `${formatMonth(latestMonth)} · ` : ""}ranked highest to lowest · click an account to drill in
              {syncBusy && " · fetching cost data for some accounts…"}
            </p>
          </div>
          <AccountLeaderboard rows={leaderboard} onSelect={(id) => setSelectedAccountId(id)} statusFor={statusFor} />
        </div>
      )}

      {pieMonth && (
        <div className="border border-border rounded p-4 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-medium text-text-primary">Where the money goes</h3>
              <p className="text-xs text-text-dim mt-0.5">
                {scopeLabel} · share of {formatMonth(pieMonth)} spend{isCurrentMonth(pieMonth) ? " so far (month to date)" : ""}
              </p>
            </div>
            <select
              value={pieMonth}
              onChange={(e) => setShareMonth(e.target.value)}
              aria-label="Month"
              className="text-xs bg-surface border border-border rounded px-2 py-1.5 text-text-primary"
            >
              {[...monthOptions].reverse().map((m) => (
                <option key={m} value={m}>
                  {formatMonth(m)}
                </option>
              ))}
            </select>
          </div>
          <div className={`grid grid-cols-1 gap-6 ${accountSegments.length > 0 ? "lg:grid-cols-2" : ""}`}>
            <div>
              <p className="text-xs font-medium text-text-secondary mb-3">By service category</p>
              <DonutChart segments={categorySegments} currency={pieCurrency} centerLabel="total" />
            </div>
            {accountSegments.length > 0 && (
              <div>
                <p className="text-xs font-medium text-text-secondary mb-3">By account</p>
                <DonutChart segments={accountSegments} currency={pieCurrency} centerLabel="all accounts" />
              </div>
            )}
          </div>
        </div>
      )}

      <div className="border border-border rounded p-4 mb-6">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
          <div>
            <h3 className="text-sm font-medium text-text-primary">Spending trend</h3>
            <p className="text-xs text-text-dim mt-0.5">
              {scopeLabel} · {trendPoints.length} cached month{trendPoints.length === 1 ? "" : "s"}
            </p>
          </div>
          {canRefresh && (
            <button
              disabled={selectedAccountId === "all" || refreshingMonthly}
              onClick={handleRefreshMonthly}
              title={selectedAccountId === "all" ? "Select a single account to refresh its monthly history" : undefined}
              className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50 whitespace-nowrap"
            >
              {refreshingMonthly ? "Refreshing…" : "Refresh history (calls AWS)"}
            </button>
          )}
        </div>
        {monthlyError && <p className="text-sm text-error mb-3">{monthlyError}</p>}
        {loadingMonthly ? (
          <p className="text-xs text-text-dim">Loading monthly history…</p>
        ) : (
          <MonthlyTrendChart points={trendPoints} />
        )}
      </div>

      <div className="border border-border rounded p-4 mb-6">
        <h3 className="text-sm font-medium text-text-primary mb-3">Compare two months</h3>
        {loadingMonthly ? (
          <p className="text-xs text-text-dim">Loading…</p>
        ) : monthOptions.length < 2 ? (
          <p className="text-xs text-text-secondary">
            Need at least two cached months to compare — refresh spending history above first.
          </p>
        ) : (
          <>
            <div className="flex flex-wrap items-center gap-3 mb-4">
              <select
                value={monthA}
                onChange={(e) => setMonthA(e.target.value)}
                className="text-xs bg-surface border border-border rounded px-2 py-1.5 text-text-primary"
              >
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {formatMonth(m)}
                  </option>
                ))}
              </select>
              <span className="text-xs text-text-dim">vs</span>
              <select
                value={monthB}
                onChange={(e) => setMonthB(e.target.value)}
                className="text-xs bg-surface border border-border rounded px-2 py-1.5 text-text-primary"
              >
                {monthOptions.map((m) => (
                  <option key={m} value={m}>
                    {formatMonth(m)}
                  </option>
                ))}
              </select>
            </div>

            {totalA && totalB && (
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
                <div className="border border-border rounded p-3">
                  <p className="text-xs text-text-dim mb-1">{formatMonth(monthA)}</p>
                  <p className="text-lg font-medium text-text-primary font-mono">
                    {totalA.currency} {totalA.total.toFixed(2)}
                  </p>
                </div>
                <div className="border border-border rounded p-3">
                  <p className="text-xs text-text-dim mb-1">{formatMonth(monthB)}</p>
                  <p className="text-lg font-medium text-text-primary font-mono">
                    {totalB.currency} {totalB.total.toFixed(2)}
                  </p>
                </div>
                <div className="border border-border rounded p-3">
                  <p className="text-xs text-text-dim mb-1">Change</p>
                  <p className={`text-lg font-medium font-mono ${delta! > 0 ? "text-error" : delta! < 0 ? "text-running" : "text-text-primary"}`}>
                    {delta! > 0 ? "+" : ""}
                    {totalB.currency} {delta!.toFixed(2)}
                    {deltaPct !== null && (
                      <span className="text-xs ml-1">
                        ({deltaPct > 0 ? "+" : ""}
                        {deltaPct.toFixed(1)}%)
                      </span>
                    )}
                  </p>
                </div>
              </div>
            )}

            {compareNarrative && <p className="text-xs text-text-secondary mb-4">{compareNarrative}</p>}

            <MonthCompareChart
              rows={compareCategoryRows}
              labelA={formatMonth(monthA)}
              labelB={formatMonth(monthB)}
              currency={totalA?.currency ?? totalB?.currency ?? "USD"}
            />

            {compareCategoryRows.length > 0 && (
              <table className="w-full text-xs mt-4">
                <thead>
                  <tr className="text-left text-text-dim border-b border-border/60">
                    <th className="font-normal py-1.5 pr-4">Category</th>
                    <th className="font-normal py-1.5 text-right pr-4">{formatMonth(monthA)}</th>
                    <th className="font-normal py-1.5 text-right pr-4">{formatMonth(monthB)}</th>
                    <th className="font-normal py-1.5 text-right">Change</th>
                  </tr>
                </thead>
                <tbody>
                  {compareCategoryRows.map((r) => {
                    const rowDelta = r.costB - r.costA;
                    return (
                      <tr key={r.service} className="border-b border-border/40">
                        <td className="py-1.5 pr-4 text-text-secondary">{r.service}</td>
                        <td className="py-1.5 pr-4 text-right text-text-secondary font-mono">{r.costA.toFixed(2)}</td>
                        <td className="py-1.5 pr-4 text-right text-text-secondary font-mono">{r.costB.toFixed(2)}</td>
                        <td className={`py-1.5 text-right font-mono ${rowDelta > 0 ? "text-error" : rowDelta < 0 ? "text-running" : "text-text-secondary"}`}>
                          {rowDelta > 0 ? "+" : ""}
                          {rowDelta.toFixed(2)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            )}

            {compareServiceRows.length > 0 && (
              <details className="mt-4">
                <summary className="text-xs text-text-dim cursor-pointer hover:text-text-secondary">
                  Show exact AWS service names
                </summary>
                <table className="w-full text-xs mt-2">
                  <thead>
                    <tr className="text-left text-text-dim border-b border-border/60">
                      <th className="font-normal py-1.5 pr-4">AWS service</th>
                      <th className="font-normal py-1.5 text-right pr-4">{formatMonth(monthA)}</th>
                      <th className="font-normal py-1.5 text-right pr-4">{formatMonth(monthB)}</th>
                      <th className="font-normal py-1.5 text-right">Change</th>
                    </tr>
                  </thead>
                  <tbody>
                    {compareServiceRows.map((r) => {
                      const rowDelta = r.costB - r.costA;
                      return (
                        <tr key={r.service} className="border-b border-border/40">
                          <td className="py-1.5 pr-4 text-text-secondary">{r.service}</td>
                          <td className="py-1.5 pr-4 text-right text-text-secondary font-mono">{r.costA.toFixed(2)}</td>
                          <td className="py-1.5 pr-4 text-right text-text-secondary font-mono">{r.costB.toFixed(2)}</td>
                          <td className={`py-1.5 text-right font-mono ${rowDelta > 0 ? "text-error" : rowDelta < 0 ? "text-running" : "text-text-secondary"}`}>
                            {rowDelta > 0 ? "+" : ""}
                            {rowDelta.toFixed(2)}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </details>
            )}
          </>
        )}
      </div>

      <InvoicesPanel selectedAccountId={selectedAccountId} />

      <h3 className="text-sm font-medium text-text-primary mb-2">By account</h3>

      {loading ? (
        <p className="text-sm text-text-dim">Loading billing data…</p>
      ) : visibleAccounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its cost here.</p>
      ) : (
        <div className="space-y-2">
          {visibleAccounts.map((a) => {
            const row = rows.find((r) => r.account_id === a.id);
            const isOpen = expanded === a.id;
            return (
              <div key={a.id} className="border border-border rounded">
                <button
                  onClick={() => {
                    setExpanded(isOpen ? null : a.id);
                    if (!isOpen) ensureLoaded(a.id);
                  }}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-left"
                >
                  <span className="text-sm text-text-primary">{a.name}</span>
                  <span className="text-sm text-text-secondary font-mono">
                    {row ? `${row.currency} ${row.total_cost.toFixed(2)}` : "—"}
                  </span>
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 border-t border-border pt-3 space-y-3">
                    {!row ? (
                      <p className="text-xs text-text-dim">Loading…</p>
                    ) : (
                      <>
                        <p className="text-xs text-text-dim">
                          {row.period_start} → {row.period_end} · last fetched {new Date(row.fetched_at).toLocaleString()}{" "}
                          {row.from_cache ? "(cached)" : "(just refreshed)"}
                        </p>
                        {row.by_service.length === 0 ? (
                          <p className="text-xs text-text-secondary">No cost recorded for this period.</p>
                        ) : (
                          <table className="w-full text-xs">
                            <thead>
                              <tr className="text-left text-text-dim border-b border-border/60">
                                <th className="font-normal py-1.5 pr-4">Service</th>
                                <th className="font-normal py-1.5 text-right">Cost</th>
                              </tr>
                            </thead>
                            <tbody>
                              {row.by_service.map((s) => (
                                <tr key={s.service} className="border-b border-border/40">
                                  <td className="py-1.5 pr-4 text-text-secondary">{s.service}</td>
                                  <td className="py-1.5 text-right text-text-secondary font-mono">
                                    {row.currency} {s.cost.toFixed(2)}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        )}
                        {canRefresh && (
                          <button
                            disabled={refreshing === a.id}
                            onClick={() => handleRefresh(a.id)}
                            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
                          >
                            {refreshing === a.id ? "Refreshing…" : "Refresh now (calls AWS, small charge)"}
                          </button>
                        )}
                      </>
                    )}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
