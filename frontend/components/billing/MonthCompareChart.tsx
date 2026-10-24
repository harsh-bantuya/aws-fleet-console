"use client";

import { useRef, useState } from "react";
import { ServiceCompareRow } from "@/lib/billing-aggregate";

// Dataviz categorical slots 1 & 2 (blue, orange), theme-aware CSS vars — the fixed-order
// pair reads distinct under color-vision deficiency; identity also carries a legend.
const COLOR_A = "var(--viz-1)";
const COLOR_B = "var(--viz-2)";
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

type Hover = { row: number; series: "A" | "B"; x: number; y: number };

export default function MonthCompareChart({
  rows,
  labelA,
  labelB,
  currency,
}: {
  rows: ServiceCompareRow[];
  labelA: string;
  labelB: string;
  currency: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<Hover | null>(null);

  if (rows.length === 0) {
    return <p className="text-xs text-text-dim">No service data cached for these months.</p>;
  }

  const width = Math.max(420, rows.length * 90);
  const height = 240;
  const padding = { top: 16, right: 12, bottom: 34, left: 44 };
  const plotW = width - padding.left - padding.right;
  const plotH = height - padding.top - padding.bottom;

  const maxVal = Math.max(1, ...rows.flatMap((r) => [r.costA, r.costB]));
  const step = niceStep(maxVal);
  const axisMax = Math.max(step, Math.ceil(maxVal / step) * step);
  const ticks: number[] = [];
  for (let v = 0; v <= axisMax + 0.0001; v += step) ticks.push(v);

  const groupSlot = plotW / rows.length;
  const barWidth = Math.min(24, (groupSlot - 16) / 2);
  const gap = 2;

  function fmtCost(v: number) {
    return `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  }

  function trackMouse(e: React.MouseEvent, row: number, series: "A" | "B") {
    const rect = containerRef.current?.getBoundingClientRect();
    setHover({ row, series, x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) });
  }

  function bar(x: number, valueY: number, barH: number, color: string, key: string) {
    return (
      <g key={key}>
        <rect x={x} y={valueY} width={barWidth} height={barH} rx={4} fill={color} />
        {barH > 4 && <rect x={x} y={valueY + barH - 4} width={barWidth} height={4} fill={color} />}
      </g>
    );
  }

  return (
    <div>
      <div className="flex items-center gap-4 mb-2 text-xs text-text-secondary">
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: COLOR_A }} />
          {labelA}
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block w-2.5 h-2.5 rounded-sm" style={{ backgroundColor: COLOR_B }} />
          {labelB}
        </span>
      </div>
      <div ref={containerRef} className="relative">
        <svg viewBox={`0 0 ${width} ${height}`} className="w-full" style={{ maxHeight: 260 }} preserveAspectRatio="xMidYMid meet">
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
          {rows.map((row, i) => {
            const groupX = padding.left + i * groupSlot + (groupSlot - (barWidth * 2 + gap)) / 2;
            const barHA = Math.max((row.costA / axisMax) * plotH, row.costA > 0 ? 1 : 0);
            const barHB = Math.max((row.costB / axisMax) * plotH, row.costB > 0 ? 1 : 0);
            const yA = padding.top + plotH - barHA;
            const yB = padding.top + plotH - barHB;
            const isHoverA = hover?.row === i && hover.series === "A";
            const isHoverB = hover?.row === i && hover.series === "B";
            return (
              <g key={row.service}>
                <g
                  onMouseEnter={(e) => trackMouse(e, i, "A")}
                  onMouseMove={(e) => trackMouse(e, i, "A")}
                  onMouseLeave={() => setHover(null)}
                  style={{ cursor: "pointer" }}
                >
                  <rect x={groupX} y={padding.top} width={barWidth} height={plotH} fill="transparent" />
                  {bar(groupX, yA, barHA, COLOR_A, "a")}
                  {isHoverA && (
                    <rect x={groupX} y={yA} width={barWidth} height={barHA} rx={4} fill="none" stroke="rgb(var(--c-text-primary))" strokeWidth={1} />
                  )}
                </g>
                <g
                  onMouseEnter={(e) => trackMouse(e, i, "B")}
                  onMouseMove={(e) => trackMouse(e, i, "B")}
                  onMouseLeave={() => setHover(null)}
                  style={{ cursor: "pointer" }}
                >
                  <rect x={groupX + barWidth + gap} y={padding.top} width={barWidth} height={plotH} fill="transparent" />
                  {bar(groupX + barWidth + gap, yB, barHB, COLOR_B, "b")}
                  {isHoverB && (
                    <rect
                      x={groupX + barWidth + gap}
                      y={yB}
                      width={barWidth}
                      height={barHB}
                      rx={4}
                      fill="none"
                      stroke="rgb(var(--c-text-primary))"
                      strokeWidth={1}
                    />
                  )}
                </g>
                <text
                  x={groupX + barWidth + gap / 2}
                  y={height - padding.bottom + 14}
                  textAnchor="middle"
                  fontSize={9}
                  fill={LABEL_TEXT}
                >
                  {row.service.length > 14 ? `${row.service.slice(0, 13)}…` : row.service}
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
              {rows[hover.row].service} · {hover.series === "A" ? labelA : labelB}
            </div>
            <div className="font-mono text-text-primary">{fmtCost(hover.series === "A" ? rows[hover.row].costA : rows[hover.row].costB)}</div>
          </div>
        )}
      </div>
    </div>
  );
}
