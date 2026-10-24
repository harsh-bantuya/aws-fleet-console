"use client";

import { useRef, useState } from "react";
import { formatCompact } from "@/lib/billing-aggregate";

export type DonutSegment = { key: string; label: string; value: number; color: string };

// Part-to-whole at a glance only: at most MAX_SEGMENTS slices, the rest fold into a
// neutral "Other" (never a generated extra hue). Colors are passed in by the caller
// so they follow the entity (category / account), not its rank in this chart.
const MAX_SEGMENTS = 6;
const OTHER_KEY = "__other";

function fold(segments: DonutSegment[]): DonutSegment[] {
  const positive = segments.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  if (positive.length <= MAX_SEGMENTS) return positive;
  const kept = positive.slice(0, MAX_SEGMENTS - 1);
  const rest = positive.slice(MAX_SEGMENTS - 1).reduce((sum, s) => sum + s.value, 0);
  // An explicit "Other" entity among the kept ones absorbs the fold instead of duplicating it.
  const existingOther = kept.find((s) => s.key === "Other");
  if (existingOther) return kept.map((s) => (s === existingOther ? { ...s, value: s.value + rest } : s));
  return [...kept, { key: OTHER_KEY, label: "Other", value: rest, color: "var(--viz-other)" }];
}

function arcPath(cx: number, cy: number, r: number, inner: number, start: number, end: number): string {
  const large = end - start > Math.PI ? 1 : 0;
  const p = (radius: number, angle: number) => `${cx + radius * Math.sin(angle)} ${cy - radius * Math.cos(angle)}`;
  return [
    `M ${p(r, start)}`,
    `A ${r} ${r} 0 ${large} 1 ${p(r, end)}`,
    `L ${p(inner, end)}`,
    `A ${inner} ${inner} 0 ${large} 0 ${p(inner, start)}`,
    "Z",
  ].join(" ");
}

export default function DonutChart({
  segments,
  currency,
  centerLabel,
  emptyText = "No cost data for this period.",
}: {
  segments: DonutSegment[];
  currency: string;
  centerLabel: string;
  emptyText?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [hover, setHover] = useState<{ key: string; x: number; y: number } | null>(null);
  const slices = fold(segments);
  const total = slices.reduce((sum, s) => sum + s.value, 0);

  if (total <= 0) return <p className="text-xs text-text-dim py-8 text-center">{emptyText}</p>;

  const size = 180;
  const c = size / 2;
  const outer = 84;
  const inner = 58;
  let angle = 0;
  const arcs = slices.map((s) => {
    const sweep = (s.value / total) * Math.PI * 2;
    const arc = { ...s, start: angle, end: angle + sweep };
    angle += sweep;
    return arc;
  });
  const active = hover ? slices.find((s) => s.key === hover.key) ?? null : null;
  const pct = (v: number) => (v / total) * 100;
  const fmtFull = (v: number) => `${currency} ${v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  function track(e: React.MouseEvent, key: string) {
    const rect = ref.current?.getBoundingClientRect();
    setHover({ key, x: e.clientX - (rect?.left ?? 0), y: e.clientY - (rect?.top ?? 0) });
  }

  return (
    <div ref={ref} className="relative flex flex-col sm:flex-row items-center gap-5">
      <svg viewBox={`0 0 ${size} ${size}`} className="w-44 h-44 shrink-0" role="img" aria-label={`${centerLabel}: ${fmtFull(total)}`}>
        {arcs.length === 1 ? (
          <circle cx={c} cy={c} r={(outer + inner) / 2} fill="none" stroke={arcs[0].color} strokeWidth={outer - inner}
            onMouseMove={(e) => track(e, arcs[0].key)} onMouseLeave={() => setHover(null)} />
        ) : (
          arcs.map((a) => (
            <path
              key={a.key}
              d={arcPath(c, c, active?.key === a.key ? outer + 3 : outer, inner, a.start, a.end)}
              fill={a.color}
              // 2px surface-colored gap between adjacent slices
              stroke="rgb(var(--c-bg))"
              strokeWidth={2}
              opacity={active && active.key !== a.key ? 0.35 : 1}
              style={{ transition: "opacity 120ms, d 120ms", cursor: "pointer" }}
              onMouseEnter={(e) => track(e, a.key)}
              onMouseMove={(e) => track(e, a.key)}
              onMouseLeave={() => setHover(null)}
            />
          ))
        )}
        <text x={c} y={c - 4} textAnchor="middle" fontSize={17} fontWeight={600} fill="rgb(var(--c-text-primary))">
          {formatCompact(active ? active.value : total, currency)}
        </text>
        <text x={c} y={c + 14} textAnchor="middle" fontSize={10} fill="rgb(var(--c-text-dim))">
          {active ? `${pct(active.value).toFixed(1)}% · ${active.label.length > 16 ? `${active.label.slice(0, 15)}…` : active.label}` : centerLabel}
        </text>
      </svg>

      {/* Legend doubles as the table view: every slice's value and share as text */}
      <ul className="w-full min-w-0 space-y-1.5">
        {slices.map((s) => (
          <li
            key={s.key}
            onMouseEnter={() => setHover({ key: s.key, x: -1, y: -1 })}
            onMouseLeave={() => setHover(null)}
            className={`flex items-center gap-2 text-xs rounded px-1.5 py-1 ${active?.key === s.key ? "bg-surfaceRaised" : ""}`}
          >
            <span className="w-2.5 h-2.5 rounded-sm shrink-0" style={{ background: s.color }} aria-hidden />
            <span className="text-text-secondary truncate flex-1">{s.label}</span>
            <span className="font-mono text-text-primary tabular-nums">{formatCompact(s.value, currency)}</span>
            <span className="font-mono text-text-dim tabular-nums w-11 text-right">{pct(s.value).toFixed(1)}%</span>
          </li>
        ))}
      </ul>

      {hover && active && hover.x >= 0 && (
        <div
          className="absolute pointer-events-none z-10 rounded border border-border bg-surfaceRaised px-2 py-1 text-xs shadow-lg"
          style={{ left: hover.x + 12, top: Math.max(hover.y - 40, 0) }}
        >
          <div className="text-text-secondary">{active.label}</div>
          <div className="font-mono text-text-primary">
            {fmtFull(active.value)} <span className="text-text-dim">· {pct(active.value).toFixed(1)}%</span>
          </div>
        </div>
      )}
    </div>
  );
}
