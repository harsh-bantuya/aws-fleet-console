"use client";

import { useRef, useState } from "react";
import { MonthPoint, formatMonth, isCurrentMonth } from "@/lib/billing-aggregate";

// Dataviz categorical slot 1 (blue) — theme-aware via CSS vars in globals.css. Single series here, so no legend is needed (see marks-and-anatomy).
const BAR_COLOR = "var(--viz-1)";
const GRID_COLOR = "rgb(var(--c-border))";
const AXIS_TEXT = "rgb(var(--c-text-dim))";
const LABEL_TEXT = "rgb(var(--c-text-secondary))";

function niceStep(max: number, targetTicks = 4): number {
  if (max <= 0) return 1;
  const rough = max / targetTicks;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rough)));
  const residual = rough / magnitude;
  if (residual > 5) return 10 * magnitude;
  if (residual > 2) return 5 * magnitude;
  if (residual > 1) return 2 * magnitude;
  return magnitude;
}

function formatTick(v: number): string {
  if (v >= 1000) return `${(v / 1000).toFixed(v % 1000 === 0 ? 0 : 1)}k`;
  return `${v}`;
}

export default function MonthlyTrendChart({ points }: { points: MonthPoint[] }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ index: number; x: number; y: number } | null>(null);

  if (points.length === 0) {
    return <p className="text-xs text-text-dim">No monthly history cached yet — refresh to fetch it.</p>;
  }

  const width = Math.max(360, points.length * 64);
  const height = 220;
  const padding = { top: 16, right: 12, bottom: 26, left: 44 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  const maxVal = Math.max(1, ...points.map((p) => p.total));
  const step = niceStep(maxVal);
  const axisMax = Math.max(step, Math.ceil(maxVal / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= axisMax + 0.0001; v += step) ticks.push(v);

  const barSlot = plotW / points.length;
  const barWidth = Math.min(24, barSlot * 0.55);
  const currency = points[0]?.currency ?? "USD";

  function fmtCost(v: number) {
    return `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function trackMouse(e: React.MouseEvent, index: number) {
    const rect = containerRef.current?.getBoundingClientRect();
    setHover({ index, x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) });
  }

  return (
    <div ref={containerRef} className="relative">
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ maxHeight: 240 }} preserveAspectRatio="xMidYMid meet">
        {ticks.map((t) => {
          const y = padding.top + plotH - (t / axisMax) * plotH;
          return (
            <g key={t}>
              <line x1={padding.left} x2={width - padding.right} y1={y} y2={y} stroke={GRID_COLOR} strokeWidth={1} />
              <text x={padding.left - 6} y={y + 3} textAnchor="end" fontSize={9} fill={AXIS_TEXT}>
                {formatTick(t)}
              </text>
            </g>
          );
        })}
        {points.map((p, i) => {
          const x = padding.left + i * barSlot + (barSlot - barWidth) / 2;
          const barH = Math.max((p.total / axisMax) * plotH, p.total > 0 ? 1 : 0);
          const y = padding.top + plotH - barH;
          const isHover = hover?.index === i;
          const mtd = isCurrentMonth(p.month);
          const opacity = mtd ? 0.5 : isHover ? 1 : 0.85;
          return (
            <g
              key={p.month}
              onMouseEnter={(e) => trackMouse(e, i)}
              onMouseMove={(e) => trackMouse(e, i)}
              onMouseLeave={() => setHover(null)}
              style={{ cursor: "pointer" }}
            >
              <rect x={x} y={padding.top} width={barWidth} height={plotH} fill="transparent" />
              <rect x={x} y={y} width={barWidth} height={barH} rx={4} fill={BAR_COLOR} opacity={opacity} />
              {barH > 4 && <rect x={x} y={y + barH - 4} width={barWidth} height={4} fill={BAR_COLOR} opacity={opacity} />}
              {mtd && (
                <rect x={x} y={y} width={barWidth} height={barH} rx={4} fill="none" stroke={BAR_COLOR} strokeWidth={1} strokeDasharray="3 2" />
              )}
              <text x={x + barWidth / 2} y={height - padding.bottom + 14} textAnchor="middle" fontSize={9} fill={LABEL_TEXT}>
                {formatMonth(p.month)}
                {mtd ? "*" : ""}
              </text>
            </g>
          );
        })}
      </svg>
      {hover && (
        <div
          className="absolute pointer-events-none z-10 rounded border border-border bg-surfaceRaised px-2 py-1 text-xs shadow-lg"
          style={{ left: hover.x + 10, top: Math.max(hover.y - 36, 0) }}
        >
          <div className="text-text-dim">
            {formatMonth(points[hover.index].month)}
            {isCurrentMonth(points[hover.index].month) ? " (month to date)" : ""}
          </div>
          <div className="font-mono text-text-primary">{fmtCost(points[hover.index].total)}</div>
        </div>
      )}
      {points.some((p) => isCurrentMonth(p.month)) && (
        <p className="text-[10px] text-text-dim mt-1">* Current month is still in progress — not yet a full month of spend.</p>
      )}
    </div>
  );
}
