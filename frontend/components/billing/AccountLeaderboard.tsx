"use client";

import { AccountRank, formatCompact } from "@/lib/billing-aggregate";

// Why an account has no bar: its cost data is still being fetched, or the fetch failed.
export type AccountDataStatus = { kind: "syncing" } | { kind: "failed"; message: string };

export default function AccountLeaderboard({
  rows,
  onSelect,
  statusFor,
}: {
  rows: AccountRank[];
  onSelect?: (accountId: number) => void;
  statusFor?: (accountId: number) => AccountDataStatus | null;
}) {
  if (rows.length === 0) {
    return <p className="text-xs text-text-dim">No accounts yet.</p>;
  }

  const maxVal = Math.max(1, ...rows.map((r) => r.current));
  let rank = 0;

  return (
    <div className="space-y-2.5">
      {rows.map((r) => {
        const widthPct = Math.max(2, (r.current / maxVal) * 100);
        const status = r.hasData ? null : statusFor?.(r.account_id) ?? null;
        if (r.hasData) rank += 1;
        return (
          <button
            key={r.account_id}
            onClick={() => onSelect?.(r.account_id)}
            disabled={!onSelect}
            className="w-full text-left group disabled:cursor-default"
          >
            <div className="flex items-center justify-between text-xs mb-1">
              <span className={`group-hover:text-signal truncate ${r.hasData ? "text-text-primary" : "text-text-secondary"}`}>
                {r.hasData ? `${rank}. ` : ""}
                {r.account_name}
              </span>
              <span className="flex items-center gap-2 shrink-0 ml-2">
                {r.hasData ? (
                  <>
                    {r.deltaPct !== null && (
                      <span className={r.deltaPct > 0 ? "text-error" : r.deltaPct < 0 ? "text-running" : "text-text-dim"}>
                        {r.deltaPct > 0 ? "▲" : r.deltaPct < 0 ? "▼" : "—"} {Math.abs(r.deltaPct).toFixed(0)}%
                      </span>
                    )}
                    <span className="font-mono text-text-secondary">{formatCompact(r.current, r.currency)}</span>
                  </>
                ) : status?.kind === "failed" ? (
                  <span className="text-error" title={status.message}>
                    Couldn’t fetch cost data
                  </span>
                ) : (
                  <span className="text-pending">{status?.kind === "syncing" ? "Fetching cost data…" : "No cost data yet"}</span>
                )}
              </span>
            </div>
            <div className="h-2 rounded bg-surface overflow-hidden">
              {r.hasData ? (
                <div className="h-full rounded bg-signal" style={{ width: `${widthPct}%` }} />
              ) : (
                status?.kind === "syncing" && <div className="h-full w-1/3 rounded bg-pending/40 animate-pulse" />
              )}
            </div>
            {status?.kind === "failed" && <p className="text-[11px] text-text-dim mt-1 truncate">{status.message}</p>}
          </button>
        );
      })}
    </div>
  );
}
