"use client";

import { MoMChange, ServicePoint, formatCompact, formatMonth, isCurrentMonth } from "@/lib/billing-aggregate";

type Tile = { label: string; value: string; sub?: string; deltaPct?: number | null };

function StatTile({ tile }: { tile: Tile }) {
  return (
    <div className="border border-border rounded p-3">
      <p className="text-xs text-text-dim mb-1">{tile.label}</p>
      <p className="text-xl font-medium text-text-primary">{tile.value}</p>
      {tile.deltaPct !== undefined && tile.deltaPct !== null && (
        <p className={`text-xs mt-1 ${tile.deltaPct > 0 ? "text-error" : tile.deltaPct < 0 ? "text-running" : "text-text-secondary"}`}>
          {tile.deltaPct > 0 ? "▲" : tile.deltaPct < 0 ? "▼" : "—"} {Math.abs(tile.deltaPct).toFixed(0)}% vs last month
        </p>
      )}
      {tile.sub && <p className="text-xs text-text-dim mt-1">{tile.sub}</p>}
    </div>
  );
}

export default function ExecutiveSummary({
  scopeLabel,
  mom,
  forecast,
  topDriver,
  narrative,
}: {
  scopeLabel: string;
  mom: MoMChange | null;
  forecast: number | null;
  topDriver: ServicePoint | null;
  narrative: string | null;
}) {
  if (!mom) {
    return <p className="text-xs text-text-dim">No monthly history cached yet — refresh to see an overview here.</p>;
  }

  const mtd = isCurrentMonth(mom.currentMonth);
  const tiles: Tile[] = [
    {
      label: `${formatMonth(mom.currentMonth)} spend${mtd ? " (to date)" : ""}`,
      value: formatCompact(mom.current, mom.currency),
      deltaPct: mom.deltaPct,
    },
  ];

  if (forecast !== null) {
    tiles.push({
      label: "Projected month-end",
      value: formatCompact(forecast, mom.currency),
      sub: "if spending keeps pace with the days elapsed so far",
    });
  }

  if (topDriver) {
    const share = mom.current > 0 ? (topDriver.cost / mom.current) * 100 : 0;
    tiles.push({
      label: "Biggest cost driver",
      value: topDriver.service,
      sub: `${formatCompact(topDriver.cost, mom.currency)} · ${share.toFixed(0)}% of this month's spend`,
    });
  }

  return (
    <div>
      <p className="text-xs text-text-dim mb-3">{scopeLabel}</p>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 mb-3">
        {tiles.map((tile) => (
          <StatTile key={tile.label} tile={tile} />
        ))}
      </div>
      {narrative && <p className="text-xs text-text-secondary">{narrative}</p>}
    </div>
  );
}
