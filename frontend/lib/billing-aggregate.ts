import { BillingMonthly } from "./api";
import { categoryFor } from "./service-categories";

export type MonthPoint = { month: string; total: number; currency: string };
export type ServicePoint = { service: string; cost: number };
export type ServiceCompareRow = { service: string; costA: number; costB: number };
export type MoMChange = {
  currentMonth: string;
  previousMonth: string;
  current: number;
  previous: number;
  delta: number;
  deltaPct: number | null;
  currency: string;
};
export type AccountRank = {
  account_id: number;
  account_name: string;
  current: number;
  previous: number | null;
  deltaPct: number | null;
  currency: string;
  hasData: boolean; // false → no cached month yet (still syncing, or the fetch failed)
};

const CURRENCY_SYMBOLS: Record<string, string> = { USD: "$", INR: "₹", EUR: "€", GBP: "£" };

export function currencySymbol(code: string): string {
  return CURRENCY_SYMBOLS[code] ?? `${code} `;
}

// Compact, headline-friendly number ("$14.4K") — tables and tooltips keep full precision.
export function formatCompact(value: number, currency: string): string {
  const symbol = currencySymbol(currency);
  const abs = Math.abs(value);
  const sign = value < 0 ? "-" : "";
  if (abs >= 1_000_000) return `${sign}${symbol}${(abs / 1_000_000).toFixed(1)}M`;
  if (abs >= 1_000) return `${sign}${symbol}${(abs / 1_000).toFixed(1)}K`;
  return `${sign}${symbol}${abs.toFixed(0)}`;
}

function filterRows(rows: BillingMonthly[], accountId: number | "all") {
  return accountId === "all" ? rows : rows.filter((r) => r.account_id === accountId);
}

export function availableMonths(rows: BillingMonthly[], accountId: number | "all"): string[] {
  return [...new Set(filterRows(rows, accountId).map((r) => r.month))].sort();
}

export function monthlyTrend(rows: BillingMonthly[], accountId: number | "all"): MonthPoint[] {
  const byMonth = new Map<string, { total: number; currency: string }>();
  for (const r of filterRows(rows, accountId)) {
    const entry = byMonth.get(r.month) ?? { total: 0, currency: r.currency };
    entry.total += r.total_cost;
    byMonth.set(r.month, entry);
  }
  return [...byMonth.entries()]
    .map(([month, v]) => ({ month, total: v.total, currency: v.currency }))
    .sort((a, b) => a.month.localeCompare(b.month));
}

export function monthTotal(rows: BillingMonthly[], accountId: number | "all", month: string): { total: number; currency: string } {
  const filtered = filterRows(rows, accountId).filter((r) => r.month === month);
  return { total: filtered.reduce((sum, r) => sum + r.total_cost, 0), currency: filtered[0]?.currency ?? "USD" };
}

export function serviceTotalsForMonth(rows: BillingMonthly[], accountId: number | "all", month: string): ServicePoint[] {
  const totals = new Map<string, number>();
  for (const r of filterRows(rows, accountId).filter((r) => r.month === month)) {
    for (const s of r.by_service) totals.set(s.service, (totals.get(s.service) ?? 0) + s.cost);
  }
  return [...totals.entries()].map(([service, cost]) => ({ service, cost })).sort((a, b) => b.cost - a.cost);
}

export function formatMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString(undefined, { month: "short", year: "numeric", timeZone: "UTC" });
}

export function compareServices(a: ServicePoint[], b: ServicePoint[], topN = 7): ServiceCompareRow[] {
  const mapA = new Map(a.map((s) => [s.service, s.cost]));
  const mapB = new Map(b.map((s) => [s.service, s.cost]));
  const combined = new Map<string, number>();
  for (const service of new Set([...mapA.keys(), ...mapB.keys()])) {
    combined.set(service, (mapA.get(service) ?? 0) + (mapB.get(service) ?? 0));
  }
  const ordered = [...combined.keys()].sort((x, y) => combined.get(y)! - combined.get(x)!);
  const rows: ServiceCompareRow[] = ordered
    .slice(0, topN)
    .map((service) => ({ service, costA: mapA.get(service) ?? 0, costB: mapB.get(service) ?? 0 }));
  const rest = ordered.slice(topN);
  if (rest.length > 0) {
    rows.push({
      service: "Other",
      costA: rest.reduce((sum, s) => sum + (mapA.get(s) ?? 0), 0),
      costB: rest.reduce((sum, s) => sum + (mapB.get(s) ?? 0), 0),
    });
  }
  return rows;
}

export function isCurrentMonth(month: string, today: Date = new Date()): boolean {
  const [y, m] = month.split("-").map(Number);
  return today.getFullYear() === y && today.getMonth() + 1 === m;
}

export function monthProgress(month: string, today: Date = new Date()): { fraction: number; daysElapsed: number; daysInMonth: number } {
  const [y, m] = month.split("-").map(Number);
  const daysInMonth = new Date(y, m, 0).getDate();
  const daysElapsed = isCurrentMonth(month, today) ? today.getDate() : daysInMonth;
  return { fraction: Math.min(1, daysElapsed / daysInMonth), daysElapsed, daysInMonth };
}

// Naive straight-line projection: assumes the rest of the month spends at the same
// average daily rate seen so far. Clearly labeled "Projected" wherever it's shown —
// Cost Explorer only gives us a monthly total, not a daily breakdown, so this is an
// estimate, not AWS's own (more sophisticated) forecast.
export function forecastMonthTotal(partialTotal: number, month: string, today: Date = new Date()): number | null {
  const { fraction, daysElapsed, daysInMonth } = monthProgress(month, today);
  if (daysElapsed >= daysInMonth || fraction <= 0) return null;
  return partialTotal / fraction;
}

export function monthOverMonth(points: MonthPoint[]): MoMChange | null {
  if (points.length < 2) return null;
  const current = points[points.length - 1];
  const previous = points[points.length - 2];
  const delta = current.total - previous.total;
  return {
    currentMonth: current.month,
    previousMonth: previous.month,
    current: current.total,
    previous: previous.total,
    delta,
    deltaPct: previous.total !== 0 ? (delta / previous.total) * 100 : null,
    currency: current.currency,
  };
}

export function categoryTotalsForMonth(rows: BillingMonthly[], accountId: number | "all", month: string): ServicePoint[] {
  const totals = new Map<string, number>();
  for (const r of serviceTotalsForMonth(rows, accountId, month)) {
    const category = categoryFor(r.service);
    totals.set(category, (totals.get(category) ?? 0) + r.cost);
  }
  return [...totals.entries()].map(([service, cost]) => ({ service, cost })).sort((a, b) => b.cost - a.cost);
}

// The single category whose spend moved the most (up or down) between two months —
// the one-line "why" behind a month-over-month change.
export function topMover(rows: ServiceCompareRow[]): { name: string; delta: number } | null {
  if (rows.length === 0) return null;
  let best = rows[0];
  for (const r of rows) {
    if (Math.abs(r.costB - r.costA) > Math.abs(best.costB - best.costA)) best = r;
  }
  const delta = best.costB - best.costA;
  return delta === 0 ? null : { name: best.service, delta };
}

function accountTotals(rows: BillingMonthly[], month: string): Map<number, { total: number; currency: string }> {
  const map = new Map<number, { total: number; currency: string }>();
  for (const r of rows.filter((r) => r.month === month)) {
    const entry = map.get(r.account_id) ?? { total: 0, currency: r.currency };
    entry.total += r.total_cost;
    map.set(r.account_id, entry);
  }
  return map;
}

// Ranks accounts by current-month spend with a month-over-month trend per account —
// "which client/account is costing the most, and is it trending up" at a glance.
export function accountLeaderboard(
  rows: BillingMonthly[],
  accounts: { id: number; name: string }[],
  currentMonth: string,
  previousMonth: string | null
): AccountRank[] {
  const currentTotals = accountTotals(rows, currentMonth);
  const previousTotals = previousMonth ? accountTotals(rows, previousMonth) : new Map<number, { total: number; currency: string }>();
  const withData = new Set(rows.map((r) => r.account_id));
  return accounts
    .map((a) => {
      const cur = currentTotals.get(a.id);
      const prev = previousTotals.get(a.id);
      return {
        account_id: a.id,
        account_name: a.name,
        current: cur?.total ?? 0,
        previous: prev?.total ?? null,
        deltaPct: cur && prev && prev.total !== 0 ? ((cur.total - prev.total) / prev.total) * 100 : null,
        currency: cur?.currency ?? prev?.currency ?? "USD",
        hasData: withData.has(a.id),
      };
    })
    // Every account is listed — accounts with data by spend, then the ones still missing it.
    .sort((a, b) => Number(b.hasData) - Number(a.hasData) || b.current - a.current || a.account_name.localeCompare(b.account_name));
}

// One plain-language sentence explaining a change — the same wording used for the
// month-over-month overview and for an arbitrary two-month comparison.
export function changeNarrative(opts: {
  delta: number;
  deltaPct: number | null;
  mover: { name: string; delta: number } | null;
  currency: string;
  suffix?: string;
}): string {
  const { delta, deltaPct, mover, currency, suffix } = opts;
  const magnitude = Math.abs(deltaPct ?? 0);
  const flat = deltaPct !== null && magnitude < 0.5;
  const dir = flat ? "stayed about flat" : delta > 0 ? "increased" : delta < 0 ? "decreased" : "stayed flat";
  let sentence = `Spend ${dir}`;
  if (!flat && deltaPct !== null) sentence += ` ${magnitude.toFixed(0)}%`;
  if (!flat) sentence += ` (${delta >= 0 ? "+" : "-"}${formatCompact(Math.abs(delta), currency)})`;
  if (suffix) sentence += ` ${suffix}`;
  if (mover && !flat) {
    sentence += `, mainly driven by ${mover.name} (${mover.delta >= 0 ? "+" : "-"}${formatCompact(Math.abs(mover.delta), currency)})`;
  }
  return `${sentence}.`;
}

// --- part-to-whole (donut) inputs ---

const SLOT_COLORS = ["var(--viz-1)", "var(--viz-2)", "var(--viz-3)", "var(--viz-4)", "var(--viz-5)", "var(--viz-6)", "var(--viz-7)"];

// A color per account that follows the account, not its rank in any one month:
// slots go by total spend across all cached months, so a month switch never
// repaints an account. Accounts past the 7th slot share the neutral "other" gray.
export function accountColors(rows: BillingMonthly[]): Map<number, string> {
  const totals = new Map<number, number>();
  for (const r of rows) totals.set(r.account_id, (totals.get(r.account_id) ?? 0) + r.total_cost);
  const ranked = [...totals.entries()].sort((a, b) => b[1] - a[1]).map(([id]) => id);
  return new Map(ranked.map((id, i) => [id, SLOT_COLORS[i] ?? "var(--viz-other)"]));
}

export function accountShareForMonth(
  rows: BillingMonthly[],
  accounts: { id: number; name: string }[],
  month: string,
  colors: Map<number, string>
): { key: string; label: string; value: number; color: string }[] {
  const totals = accountTotals(rows, month);
  return accounts
    .map((a) => ({ key: String(a.id), label: a.name, value: totals.get(a.id)?.total ?? 0, color: colors.get(a.id) ?? "var(--viz-other)" }))
    .filter((s) => s.value > 0);
}

export function currencyForMonth(rows: BillingMonthly[], month: string): string {
  return rows.find((r) => r.month === month)?.currency ?? "USD";
}
