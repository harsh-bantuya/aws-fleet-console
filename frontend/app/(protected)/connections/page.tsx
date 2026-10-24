"use client";

import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { RegionTopology, Topology, TopologyColumn, TopologyEdge, TopologyNode, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useSearch } from "@/lib/search-context";

const COLUMNS: { key: TopologyColumn; title: string }[] = [
  { key: "dns", title: "Domains" },
  { key: "entry", title: "Entry points" },
  { key: "target_group", title: "Target groups" },
  { key: "compute", title: "Compute" },
  { key: "database", title: "Databases" },
];

const KIND_BADGE: Record<TopologyNode["kind"], string> = {
  dns_record: "DNS",
  load_balancer: "LB",
  target_group: "TG",
  ec2: "EC2",
  ecs_service: "ECS",
  eks_cluster: "EKS",
  ip: "IP",
  lambda: "λ",
  alb: "ALB",
  rds: "RDS",
};

const LINK_LABEL: Record<TopologyEdge["kind"], string> = {
  dns: "DNS record",
  listener: "Listener / rule",
  registers: "Registers targets",
  target: "Target",
  network: "Allowed by security group (inferred)",
};

/** DOM key for a node — node ids (e.g. "rds:orders") repeat across accounts/regions. Search uses the same format. */
const nodeDomKey = (r: { account_id: number; region: string }, nodeId: string) => `${r.account_id}|${r.region}|${nodeId}`;
const regionKey = (r: { account_id: number; region: string }) => `${r.account_id}|${r.region}`;

/** Everything upstream and downstream of `start` — without wandering into siblings. */
function lineage(start: Set<string>, edges: TopologyEdge[]): Set<string> {
  const out = new Map<string, string[]>();
  const inc = new Map<string, string[]>();
  for (const e of edges) {
    out.set(e.source, [...(out.get(e.source) ?? []), e.target]);
    inc.set(e.target, [...(inc.get(e.target) ?? []), e.source]);
  }
  const seen = new Set(start);
  for (const adj of [out, inc]) {
    const queue = Array.from(start);
    const visited = new Set(start);
    while (queue.length) {
      for (const next of adj.get(queue.shift()!) ?? []) {
        if (!visited.has(next)) {
          visited.add(next);
          seen.add(next);
          queue.push(next);
        }
      }
    }
  }
  return seen;
}

/** Order each column by the average position of its parents, so lines cross as little as possible. */
function orderColumns(nodes: TopologyNode[], edges: TopologyEdge[]): Record<TopologyColumn, TopologyNode[]> {
  const parents = new Map<string, string[]>();
  for (const e of edges) parents.set(e.target, [...(parents.get(e.target) ?? []), e.source]);
  const pos = new Map<string, number>();
  const result = {} as Record<TopologyColumn, TopologyNode[]>;
  for (const { key } of COLUMNS) {
    const col = nodes.filter((n) => n.column === key);
    const weight = (n: TopologyNode) => {
      const ps = (parents.get(n.id) ?? []).map((p) => pos.get(p)).filter((v): v is number => v !== undefined);
      return ps.length ? ps.reduce((a, b) => a + b, 0) / ps.length : Number.POSITIVE_INFINITY;
    };
    col.sort((a, b) => weight(a) - weight(b) || a.label.localeCompare(b.label));
    col.forEach((n, i) => pos.set(n.id, i));
    result[key] = col;
  }
  return result;
}

function matches(n: TopologyNode, q: string) {
  return [n.label, n.sublabel, ...Object.values(n.meta)].some((v) => v.toLowerCase().includes(q));
}

export default function ConnectionsPage() {
  const { accounts, selectedAccountId, setSelectedAccountId } = useAccountFilter();
  const { focus } = useSearch();
  const [data, setData] = useState<Topology | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [view, setView] = useState<"flow" | "databases">("flow");
  const [regionFilter, setRegionFilter] = useState<string>("all");
  const [query, setQuery] = useState("");
  const [showUnconnected, setShowUnconnected] = useState(false);
  const [selected, setSelected] = useState<string | null>(null); // nodeDomKey

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    try {
      setData(await api.topology(refresh));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the connections map.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // Arriving from search or an ECS/EKS "Connections →" button: show and select that node.
  useEffect(() => {
    if (!focus || focus.path !== "/connections") return;
    const [accountId] = focus.key.split("|");
    setView("flow");
    setRegionFilter("all");
    setQuery("");
    setShowUnconnected(true);
    setSelected(focus.key);
    if (selectedAccountId !== "all" && String(selectedAccountId) !== accountId) setSelectedAccountId(Number(accountId));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  const scoped = useMemo(
    () => (data?.regions ?? []).filter((r) => selectedAccountId === "all" || r.account_id === selectedAccountId),
    [data, selectedAccountId]
  );
  const failed = scoped.filter((r) => r.error);
  const withResources = scoped.filter((r) => !r.error && r.nodes.length > 0);
  const shown = regionFilter === "all" ? withResources : withResources.filter((r) => regionKey(r) === regionFilter);

  const summary = useMemo(() => {
    const all = withResources.flatMap((r) => r.nodes.map((n) => ({ r, n })));
    const count = (pred: (n: TopologyNode) => boolean) => all.filter(({ n }) => pred(n)).length;
    const dbs = all.filter(({ n }) => n.kind === "rds");
    const dbsWithClients = dbs.filter(({ r, n }) => r.edges.some((e) => e.target === n.id)).length;
    return {
      domains: count((n) => n.kind === "dns_record"),
      lbs: count((n) => n.kind === "load_balancer"),
      tgs: count((n) => n.kind === "target_group"),
      compute: count((n) => n.column === "compute"),
      dbs: dbs.length,
      orphanDbs: dbs.length - dbsWithClients,
      openDbs: dbs.filter(({ n }) => n.meta.open_to_internet).length,
      emptyTgs: all.filter(({ r, n }) => n.kind === "target_group" && !r.edges.some((e) => e.target === n.id)).length,
    };
  }, [withResources]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Connections</h2>
          <p className="text-xs text-text-dim mt-0.5">
            How traffic flows from domains to load balancers, target groups, compute, and the databases that compute can reach.
            {data && ` Built ${new Date(data.generated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}.`}
          </p>
        </div>
        <button
          onClick={() => load(true)}
          disabled={loading || refreshing}
          className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
        >
          {refreshing ? "Rebuilding…" : "Rebuild map"}
        </button>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Mapping load balancers, target groups, compute, and databases across every account and region… this can take a little while.</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to map its connections here.</p>
      ) : (
        <>
          <div className="mb-4 rounded border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
            <p>
              {summary.domains > 0 && (
                <>
                  <span className="text-text-primary">{summary.domains}</span> DNS record{summary.domains === 1 ? "" : "s"} lead in;{" "}
                </>
              )}
              <span className="text-text-primary">{summary.lbs}</span> load balancer{summary.lbs === 1 ? "" : "s"} route to{" "}
              <span className="text-text-primary">{summary.tgs}</span> target group{summary.tgs === 1 ? "" : "s"}, serving{" "}
              <span className="text-text-primary">{summary.compute}</span> compute resource{summary.compute === 1 ? "" : "s"};{" "}
              <span className="text-text-primary">{summary.dbs}</span> database{summary.dbs === 1 ? "" : "s"} mapped.
            </p>
            {(summary.openDbs > 0 || summary.orphanDbs > 0 || summary.emptyTgs > 0) && (
              <ul className="mt-1.5 space-y-0.5 text-xs">
                {summary.openDbs > 0 && (
                  <li className="text-error">
                    {summary.openDbs} database{summary.openDbs === 1 ? " has" : "s have"} a security group rule open to 0.0.0.0/0 on the DB port.
                  </li>
                )}
                {summary.orphanDbs > 0 && (
                  <li className="text-pending">
                    {summary.orphanDbs} database{summary.orphanDbs === 1 ? "" : "s"} with no visible client in the same region — possibly unused, or reached from
                    elsewhere (peered VPC, VPN, Lambda).
                  </li>
                )}
                {summary.emptyTgs > 0 && (
                  <li className="text-text-dim">
                    {summary.emptyTgs} target group{summary.emptyTgs === 1 ? "" : "s"} with no listener pointing at {summary.emptyTgs === 1 ? "it" : "them"}.
                  </li>
                )}
              </ul>
            )}
            <details className="mt-2 text-xs text-text-dim">
              <summary className="cursor-pointer hover:text-text-secondary">How are database links worked out?</summary>
              <p className="mt-1.5 leading-relaxed">
                Domain → load balancer → target group → target links come straight from AWS (Route 53 records are matched to load balancers, database endpoints, and instance public IPs). AWS has no record of which server talks to which database, so
                compute → database links (dashed) are <em>inferred</em>: the database&apos;s security groups allow that resource in on the database port,
                either by naming one of its security groups or by a CIDR containing its private IP (CIDRs wider than /16 are ignored as too broad to mean
                anything). A dashed line means &ldquo;is allowed to connect&rdquo;, not &ldquo;is connected right now&rdquo; — VPC Flow Logs would be needed for that.
              </p>
            </details>
          </div>

          {failed.length > 0 && (
            <details className="mb-4 text-xs text-text-dim">
              <summary className="cursor-pointer text-pending">
                Couldn&apos;t map {failed.length} account/region{failed.length === 1 ? "" : "s"}
              </summary>
              <ul className="mt-2 space-y-1">
                {failed.map((f) => (
                  <li key={regionKey(f)} className="font-mono break-all">
                    {f.account_name} · {f.region}: {f.error}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-4">
            <div className="flex rounded border border-border overflow-hidden text-xs">
              {(["flow", "databases"] as const).map((v) => (
                <button
                  key={v}
                  onClick={() => setView(v)}
                  className={`px-3 py-1.5 ${view === v ? "bg-surfaceRaised text-signal" : "text-text-secondary hover:text-text-primary"}`}
                >
                  {v === "flow" ? "Flow" : "Database access"}
                </button>
              ))}
            </div>
            <select
              value={regionFilter}
              onChange={(e) => setRegionFilter(e.target.value)}
              className="text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-secondary"
            >
              <option value="all">All accounts &amp; regions ({withResources.length})</option>
              {withResources.map((r) => (
                <option key={regionKey(r)} value={regionKey(r)}>
                  {r.account_name} · {r.region}
                </option>
              ))}
            </select>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter: name, IP, endpoint, sg-…"
              className="flex-1 min-w-[12rem] text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
            />
            {view === "flow" && (
              <label className="flex items-center gap-1.5 text-xs text-text-secondary">
                <input type="checkbox" checked={showUnconnected} onChange={(e) => setShowUnconnected(e.target.checked)} />
                Show unconnected
              </label>
            )}
            {view === "flow" ? (
              <ExportButton
                name="Connections"
                rows={shown.flatMap((r) => {
                  const byId = new Map(r.nodes.map((n) => [n.id, n]));
                  return r.edges
                    .filter((e) => byId.has(e.source) && byId.has(e.target))
                    .map((e) => ({ account_id: r.account_id, account_name: r.account_name, region: r.region, edge: e, from: byId.get(e.source)!, to: byId.get(e.target)! }))
                    .filter((x) => !query.trim() || matches(x.from, query.trim().toLowerCase()) || matches(x.to, query.trim().toLowerCase()));
                })}
                columns={[
                  { header: "Region", value: (x) => x.region },
                  { header: "From", value: (x) => x.from.label },
                  { header: "From type", value: (x) => KIND_BADGE[x.from.kind] },
                  { header: "To", value: (x) => x.to.label },
                  { header: "To type", value: (x) => KIND_BADGE[x.to.kind] },
                  { header: "Link", value: (x) => LINK_LABEL[x.edge.kind] },
                  { header: "Detail", value: (x) => x.edge.label },
                ]}
              />
            ) : (
              <ExportButton
                name="Database access"
                rows={databaseAccessRows(shown, query.trim().toLowerCase()).flatMap(({ region, db, clients }) =>
                  (clients.length ? clients : [null]).map((c) => ({ account_id: region.account_id, account_name: region.account_name, region: region.region, db, c }))
                )}
                columns={[
                  { header: "Region", value: (x) => x.region },
                  { header: "Database", value: (x) => x.db.label },
                  { header: "Engine / class", value: (x) => x.db.sublabel },
                  { header: "Endpoint", value: (x) => (x.db.meta.endpoint ? `${x.db.meta.endpoint}:${x.db.meta.port}` : null) },
                  { header: "Open to internet", value: (x) => !!x.db.meta.open_to_internet },
                  { header: "Reachable from", value: (x) => x.c?.node?.label ?? "(no visible client)" },
                  { header: "Client type", value: (x) => (x.c?.node ? KIND_BADGE[x.c.node.kind] : null) },
                  { header: "Allowed by", value: (x) => x.c?.reason },
                  { header: "Behind", value: (x) => x.c?.via },
                ]}
              />
            )}
          </div>

          {shown.length === 0 ? (
            <p className="text-sm text-text-secondary">No load balancers, target groups, containers, or databases found in this scope.</p>
          ) : view === "flow" ? (
            <div className="space-y-6">
              {shown.map((r) => (
                <FlowSection
                  key={regionKey(r)}
                  region={r}
                  query={query.trim().toLowerCase()}
                  showUnconnected={showUnconnected}
                  selected={selected}
                  onSelect={setSelected}
                />
              ))}
            </div>
          ) : (
            <DatabaseAccess regions={shown} query={query.trim().toLowerCase()} />
          )}
        </>
      )}
    </div>
  );
}

function FlowSection({
  region,
  query,
  showUnconnected,
  selected,
  onSelect,
}: {
  region: RegionTopology;
  query: string;
  showUnconnected: boolean;
  selected: string | null;
  onSelect: (key: string | null) => void;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [paths, setPaths] = useState<{ key: string; d: string; edge: TopologyEdge }[]>([]);

  const nodeIds = useMemo(() => new Set(region.nodes.map((n) => n.id)), [region]);
  const edges = useMemo(() => region.edges.filter((e) => nodeIds.has(e.source) && nodeIds.has(e.target)), [region, nodeIds]);

  const { columns, hiddenCount } = useMemo(() => {
    const connected = new Set(edges.flatMap((e) => [e.source, e.target]));
    let nodes = region.nodes;
    if (query) {
      const keep = lineage(new Set(region.nodes.filter((m) => matches(m, query)).map((m) => m.id)), edges);
      nodes = nodes.filter((n) => keep.has(n.id));
    }
    const hidden = showUnconnected ? [] : nodes.filter((n) => !connected.has(n.id));
    if (!showUnconnected) nodes = nodes.filter((n) => connected.has(n.id));
    const ids = new Set(nodes.map((n) => n.id));
    return { columns: orderColumns(nodes, edges.filter((e) => ids.has(e.source) && ids.has(e.target))), hiddenCount: hidden.length };
  }, [region, edges, query, showUnconnected]);

  const visibleIds = useMemo(() => new Set(Object.values(columns).flat().map((n) => n.id)), [columns]);
  const visibleEdges = useMemo(() => edges.filter((e) => visibleIds.has(e.source) && visibleIds.has(e.target)), [edges, visibleIds]);

  const selectedId = selected?.startsWith(`${regionKey(region)}|`) ? selected.slice(regionKey(region).length + 1) : null;
  const lit = useMemo(() => (selectedId ? lineage(new Set([selectedId]), visibleEdges) : null), [selectedId, visibleEdges]);

  // Measure card positions and draw a curve from each source's right edge to its target's left edge.
  const measure = useCallback(() => {
    const box = containerRef.current;
    if (!box) return;
    const origin = box.getBoundingClientRect();
    const rectOf = (id: string) =>
      box.querySelector<HTMLElement>(`[data-node="${CSS.escape(id)}"]`)?.getBoundingClientRect();
    const next = visibleEdges.flatMap((edge) => {
      const s = rectOf(edge.source);
      const t = rectOf(edge.target);
      if (!s || !t) return [];
      const x1 = s.right - origin.left;
      const y1 = s.top + s.height / 2 - origin.top;
      const x2 = t.left - origin.left;
      const y2 = t.top + t.height / 2 - origin.top;
      const dx = Math.max(24, (x2 - x1) / 2);
      return [{ key: `${edge.source}->${edge.target}`, d: `M${x1},${y1} C${x1 + dx},${y1} ${x2 - dx},${y2} ${x2},${y2}`, edge }];
    });
    setPaths((prev) => (JSON.stringify(prev.map((p) => p.d)) === JSON.stringify(next.map((p) => p.d)) ? prev : next));
  }, [visibleEdges]);

  useLayoutEffect(() => {
    measure();
  }, [measure, columns, selected]);

  useEffect(() => {
    const box = containerRef.current;
    if (!box) return;
    const ro = new ResizeObserver(() => measure());
    ro.observe(box);
    return () => ro.disconnect();
  }, [measure]);

  const nodeById = useMemo(() => new Map(region.nodes.map((n) => [n.id, n])), [region]);
  const selectedNode = selectedId ? nodeById.get(selectedId) : undefined;

  if (visibleIds.size === 0) {
    return query || hiddenCount === 0 ? null : (
      <section className="border border-border rounded">
        <SectionHeader region={region} />
        <p className="px-4 py-3 text-xs text-text-dim">
          {hiddenCount} unconnected resource{hiddenCount === 1 ? "" : "s"} hidden — tick &ldquo;Show unconnected&rdquo; to see them.
        </p>
      </section>
    );
  }

  return (
    <section className="border border-border rounded">
      <SectionHeader region={region} hiddenCount={hiddenCount} />
      <div className="overflow-x-auto">
        <div ref={containerRef} className="relative grid grid-cols-5 gap-x-12 px-4 py-4 min-w-[1100px]">
          <svg className="absolute inset-0 w-full h-full pointer-events-none overflow-visible" aria-hidden>
            {paths.map(({ key, d, edge }) => {
              const on = lit ? lit.has(edge.source) && lit.has(edge.target) : false;
              return (
                <g key={key}>
                  <path
                    d={d}
                    fill="none"
                    stroke={on ? "rgb(var(--c-signal))" : "rgb(var(--c-text-dim))"}
                    strokeOpacity={lit && !on ? 0.15 : on ? 1 : 0.55}
                    strokeWidth={on ? 2 : 1.25}
                    strokeDasharray={edge.kind === "network" ? "5 4" : undefined}
                  />
                  {/* wide invisible stroke so the hover tooltip is easy to hit */}
                  <path d={d} fill="none" stroke="transparent" strokeWidth={10} className="pointer-events-auto">
                    <title>{edge.label || edge.kind}</title>
                  </path>
                </g>
              );
            })}
          </svg>

          {COLUMNS.map(({ key, title }) => (
            <div key={key} className="relative flex flex-col gap-2 min-w-0">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-dim mb-1">{title}</p>
              {columns[key].length === 0 && <p className="text-xs text-text-dim">—</p>}
              {columns[key].map((n) => {
                const domKey = nodeDomKey(region, n.id);
                const isSelected = selected === domKey;
                const dim = lit && !lit.has(n.id);
                const warn = n.meta.open_to_internet;
                return (
                  <button
                    key={n.id}
                    data-node={n.id}
                    data-search-key={domKey}
                    onClick={() => onSelect(isSelected ? null : domKey)}
                    title={n.label}
                    className={`text-left rounded border px-2.5 py-2 bg-surface transition-opacity ${
                      isSelected ? "border-signal" : warn ? "border-error/60" : "border-border hover:border-text-dim"
                    } ${dim ? "opacity-35" : ""}`}
                  >
                    <div className="flex items-center gap-1.5 min-w-0">
                      <span className="shrink-0 text-[10px] font-mono px-1 rounded bg-surfaceRaised text-text-secondary">{KIND_BADGE[n.kind] ?? n.kind}</span>
                      <span className="text-xs text-text-primary truncate">{n.label}</span>
                    </div>
                    {n.sublabel && <div className="text-[11px] text-text-dim truncate mt-0.5">{n.sublabel}</div>}
                  </button>
                );
              })}
            </div>
          ))}
        </div>
      </div>

      {selectedNode && (
        <NodeDetails node={selectedNode} edges={edges} nodeById={nodeById} onSelect={(id) => onSelect(nodeDomKey(region, id))} />
      )}
    </section>
  );
}

function SectionHeader({ region, hiddenCount = 0 }: { region: RegionTopology; hiddenCount?: number }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5 border-b border-border">
      <p className="text-sm text-text-primary">
        {region.account_name} <span className="text-text-dim font-mono text-xs">· {region.region}</span>
      </p>
      {hiddenCount > 0 && <p className="text-[11px] text-text-dim">{hiddenCount} unconnected hidden</p>}
    </div>
  );
}

function NodeDetails({
  node,
  edges,
  nodeById,
  onSelect,
}: {
  node: TopologyNode;
  edges: TopologyEdge[];
  nodeById: Map<string, TopologyNode>;
  onSelect: (id: string) => void;
}) {
  const incoming = edges.filter((e) => e.target === node.id);
  const outgoing = edges.filter((e) => e.source === node.id);
  const link = (id: string, label: string) => {
    const other = nodeById.get(id);
    return (
      <li key={id} className="flex flex-wrap items-baseline gap-x-2">
        <button onClick={() => onSelect(id)} className="text-signal hover:underline">
          {other?.label ?? id}
        </button>
        <span className="text-text-dim">{KIND_BADGE[other?.kind ?? "ip"]}</span>
        {label && <span className="text-text-secondary font-mono">{label}</span>}
      </li>
    );
  };
  return (
    <div className="border-t border-border px-4 py-3 grid gap-4 sm:grid-cols-3 text-xs">
      <div className="min-w-0">
        <p className="text-text-primary text-sm mb-1 break-all">{node.label}</p>
        <dl className="space-y-0.5">
          {Object.entries(node.meta).map(([k, v]) => (
            <div key={k} className="flex gap-2">
              <dt className="text-text-dim shrink-0">{k.replace(/_/g, " ")}</dt>
              <dd className={`font-mono break-all ${k === "open_to_internet" ? "text-error" : "text-text-secondary"}`}>{v}</dd>
            </div>
          ))}
        </dl>
      </div>
      <div>
        <p className="text-text-dim mb-1">Receives from</p>
        {incoming.length ? <ul className="space-y-1">{incoming.map((e) => link(e.source, e.label))}</ul> : <p className="text-text-dim">—</p>}
      </div>
      <div>
        <p className="text-text-dim mb-1">{node.column === "compute" ? "Can reach" : "Sends to"}</p>
        {outgoing.length ? <ul className="space-y-1">{outgoing.map((e) => link(e.target, e.label))}</ul> : <p className="text-text-dim">—</p>}
      </div>
    </div>
  );
}

/** Each database with the compute its security groups let in, and what sits in front of each. */
function databaseAccessRows(regions: RegionTopology[], query: string) {
  const rows = regions.flatMap((r) => {
    const byId = new Map(r.nodes.map((n) => [n.id, n]));
    const into = (id: string) => r.edges.filter((e) => e.target === id);
    // The full chain in front of a client, e.g. "main (LB) → api (TG)".
    const upstream = (id: string): string[] =>
      into(id).flatMap((e) => {
        const src = byId.get(e.source);
        if (!src) return [];
        const before = upstream(src.id);
        const self = `${src.label} (${KIND_BADGE[src.kind]})`;
        return before.length ? before.map((b) => `${b} → ${self}`) : [self];
      });
    return r.nodes
      .filter((n) => n.kind === "rds")
      .map((db) => ({
        region: r,
        db,
        clients: into(db.id).map((e) => ({ node: byId.get(e.source), reason: e.label, via: byId.get(e.source) ? upstream(e.source) : [] })),
      }));
  });

  return query ? rows.filter(({ db, clients }) => matches(db, query) || clients.some((c) => c.node && matches(c.node, query))) : rows;
}

function DatabaseAccess({ regions, query }: { regions: RegionTopology[]; query: string }) {
  const visible = databaseAccessRows(regions, query);

  if (visible.length === 0) return <p className="text-sm text-text-secondary">No databases match.</p>;

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-text-dim border-b border-border">
          <th className="font-normal py-2 pr-4">Database</th>
          <th className="font-normal py-2 pr-4">Account · Region</th>
          <th className="font-normal py-2">Reachable from (allowed by security groups)</th>
        </tr>
      </thead>
      <tbody>
        {visible.map(({ region, db, clients }) => (
          <tr key={nodeDomKey(region, db.id)} className="border-b border-border/60 align-top">
            <td className="py-2.5 pr-4">
              <div className="text-text-primary">{db.label}</div>
              <div className="text-xs text-text-dim">{db.sublabel}</div>
              {db.meta.endpoint && (
                <div className="text-xs text-text-dim font-mono break-all">
                  {db.meta.endpoint}:{db.meta.port}
                </div>
              )}
              {db.meta.open_to_internet && <div className="text-xs text-error mt-0.5">Open to 0.0.0.0/0 on the DB port</div>}
              {db.meta.publicly_accessible && !db.meta.open_to_internet && <div className="text-xs text-pending mt-0.5">Publicly accessible endpoint</div>}
            </td>
            <td className="py-2.5 pr-4 text-text-secondary">
              {region.account_name}
              <div className="text-xs text-text-dim font-mono">{region.region}</div>
            </td>
            <td className="py-2.5">
              {clients.length === 0 ? (
                <span className="text-xs text-text-dim">No compute in this region is let in by its security groups.</span>
              ) : (
                <ul className="space-y-1.5">
                  {clients.map((c, i) => (
                    <li key={c.node?.id ?? i} className="text-xs">
                      <span className="text-text-primary">{c.node?.label}</span>{" "}
                      <span className="text-text-dim">
                        {c.node ? KIND_BADGE[c.node.kind] : ""} · {c.node?.sublabel}
                      </span>
                      <div className="text-text-secondary font-mono">{c.reason}</div>
                      {c.via.length > 0 && <div className="text-text-dim">behind {c.via.join("; ")}</div>}
                    </li>
                  ))}
                </ul>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
