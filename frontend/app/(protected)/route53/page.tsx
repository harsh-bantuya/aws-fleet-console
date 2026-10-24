"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { Route53Record, Route53RecordPage, Route53Zone, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useExpandOnSearchFocus } from "@/lib/search-context";

const zoneKey = (z: { account_id: number; zone_id: string }) => `${z.account_id}-${z.zone_id}`;
// Must match the record focus key built in lib/search-index.ts.
const recordKey = (z: Route53Zone, r: Route53Record) => `${zoneKey(z)}|${r.name}|${r.type}|${r.set_identifier ?? ""}`;

/** What an alias / CNAME target is, from its AWS hostname suffix. */
function targetKind(host: string | null) {
  if (!host) return null;
  const h = host.toLowerCase();
  if (h.includes(".elb.amazonaws.com")) return "Load balancer";
  if (h.endsWith(".cloudfront.net")) return "CloudFront";
  if (h.includes("s3-website") || h.includes(".s3.")) return "S3";
  if (h.includes(".execute-api.")) return "API Gateway";
  if (h.includes(".rds.amazonaws.com")) return "RDS";
  if (h.includes(".elasticbeanstalk.com")) return "Beanstalk";
  if (h.includes(".awsglobalaccelerator.com")) return "Global Accelerator";
  if (h.includes(".amplifyapp.com")) return "Amplify";
  if (h.includes(".vpce.amazonaws.com")) return "VPC endpoint";
  return null;
}

export default function Route53Page() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const [zones, setZones] = useState<Route53Zone[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  const [records, setRecords] = useState<Record<string, Route53RecordPage | { error: string } | "loading">>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setRecords({});
    try {
      setZones(await api.listAllRoute53Zones());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load Route 53 zones.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadRecords = useCallback(
    async (z: Route53Zone) => {
      const key = zoneKey(z);
      if (records[key]) return;
      setRecords((prev) => ({ ...prev, [key]: "loading" }));
      try {
        const page = await api.listRoute53Records(z.account_id, z.zone_id);
        setRecords((prev) => ({ ...prev, [key]: page }));
      } catch (err) {
        setRecords((prev) => ({ ...prev, [key]: { error: err instanceof Error ? err.message : "Couldn't load records." } }));
      }
    },
    [records]
  );

  function toggle(z: Route53Zone) {
    const key = zoneKey(z);
    if (expanded === key) return setExpanded(null);
    setExpanded(key);
    loadRecords(z);
  }

  const inScope = selectedAccountId === "all" ? zones : zones.filter((z) => z.account_id === selectedAccountId);
  const failures = inScope.filter((z) => z.zone_id === "ERROR");
  const q = query.trim().toLowerCase();
  const visible = inScope
    .filter((z) => z.zone_id !== "ERROR")
    .filter((z) => !q || [z.name, z.zone_id, z.account_name, z.comment ?? ""].some((v) => v.toLowerCase().includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name) || a.account_name.localeCompare(b.account_name));

  // A search hit on a record carries "<zone key>|<record key>": open its zone, the row then flashes.
  useExpandOnSearchFocus(
    (key) => {
      const z = visible.find((x) => zoneKey(x) === key.split("|")[0]);
      if (z) {
        setQuery("");
        setExpanded(zoneKey(z));
        loadRecords(z);
      }
    },
    (key) => inScope.some((x) => zoneKey(x) === key.split("|")[0])
  );

  const publicCount = visible.filter((z) => !z.private).length;
  const totalRecords = visible.reduce((n, z) => n + z.record_count, 0);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Route 53</h2>
          <p className="text-xs text-text-dim mt-0.5">
            {visible.length} hosted zone{visible.length === 1 ? "" : "s"} ({publicCount} public, {visible.length - publicCount} private) · {totalRecords} records ·
            read-only
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter zones"
            className="text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
          />
          <ExportButton
            name="Route 53 zones"
            rows={visible}
            columns={[
              { header: "Zone", value: (z) => z.name },
              { header: "Zone ID", value: (z) => z.zone_id },
              { header: "Private", value: (z) => z.private },
              { header: "VPCs", value: (z) => z.vpcs },
              { header: "Records", value: (z) => z.record_count },
              { header: "Comment", value: (z) => z.comment },
            ]}
          />
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}
      {failures.length > 0 && (
        <details className="mb-4 text-xs text-text-dim">
          <summary className="cursor-pointer text-pending">
            Couldn&apos;t read Route 53 in {failures.length} account{failures.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 space-y-1">
            {failures.map((f) => (
              <li key={f.account_id} className="font-mono break-all">
                {f.account_name}: {f.name}
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading hosted zones…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its Route 53 zones here.</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">{q ? "No zones match." : "No hosted zones found."}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">Zone</th>
              <th className="font-normal py-2 pr-4">Account</th>
              <th className="font-normal py-2 pr-4">Type</th>
              <th className="font-normal py-2 pr-4 text-right">Records</th>
              <th className="font-normal py-2">Comment</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((z) => {
              const key = zoneKey(z);
              const open = expanded === key;
              return (
                <Fragment key={key}>
                  <tr
                    data-search-key={key}
                    onClick={() => toggle(z)}
                    className={`border-b border-border/60 cursor-pointer align-top ${open ? "bg-surfaceRaised/50" : "hover:bg-surfaceRaised/30"}`}
                  >
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary">
                        <span className="text-text-dim mr-1.5">{open ? "▾" : "▸"}</span>
                        {z.name}
                      </div>
                      <div className="text-xs text-text-dim font-mono">{z.zone_id}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">{z.account_name}</td>
                    <td className="py-2.5 pr-4 text-xs">
                      {z.private ? (
                        <span className="text-text-secondary" title={z.vpcs.join("\n")}>
                          Private · {z.vpcs.length} VPC{z.vpcs.length === 1 ? "" : "s"}
                        </span>
                      ) : (
                        <span className="text-signal">Public</span>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-text-secondary">{z.record_count}</td>
                    <td className="py-2.5 text-xs text-text-dim">{z.comment ?? "—"}</td>
                  </tr>
                  {open && (
                    <tr className="border-b border-border/60 bg-surfaceRaised/20">
                      <td colSpan={5} className="px-3 py-3">
                        {z.private && z.vpcs.length > 0 && <p className="text-xs text-text-dim mb-2">Resolves inside: {z.vpcs.join(", ")}</p>}
                        <RecordList zone={z} state={records[key]} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}
    </div>
  );
}

function RecordList({ zone, state }: { zone: Route53Zone; state: Route53RecordPage | { error: string } | "loading" | undefined }) {
  const [filter, setFilter] = useState("");
  const [type, setType] = useState("");

  if (!state || state === "loading") return <p className="text-xs text-text-dim">Loading records…</p>;
  if ("error" in state) return <p className="text-xs text-error">{state.error}</p>;

  const types = Array.from(new Set(state.records.map((r) => r.type))).sort();
  const f = filter.trim().toLowerCase();
  const shown = state.records.filter(
    (r) => (!type || r.type === type) && (!f || [r.name, r.alias_target ?? "", ...r.values].some((v) => v.toLowerCase().includes(f)))
  );

  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-center gap-2 mb-2">
        <input
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder="Filter records (name or value)"
          className="flex-1 min-w-[12rem] bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
        />
        <select value={type} onChange={(e) => setType(e.target.value)} className="bg-bg border border-border rounded px-2 py-1.5 text-text-secondary">
          <option value="">All types</option>
          {types.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </select>
        <span className="text-text-dim">
          {shown.length} of {state.records.length}
          {state.truncated && " (zone truncated at 2000)"}
        </span>
        <ExportButton
          name={`DNS records ${zone.name}`}
          label="Export records CSV"
          className="ml-auto"
          rows={shown}
          columns={[
            { header: "Zone", value: (r) => r.zone_name },
            { header: "Name", value: (r) => r.name },
            { header: "Type", value: (r) => r.type },
            { header: "TTL", value: (r) => r.ttl },
            { header: "Alias target", value: (r) => r.alias_target },
            { header: "Values", value: (r) => r.values },
            { header: "Routing", value: (r) => r.routing },
            { header: "Set identifier", value: (r) => r.set_identifier },
            { header: "Health check", value: (r) => r.health_check_id },
          ]}
        />
      </div>
      <table className="w-full">
        <thead>
          <tr className="text-left text-text-dim border-b border-border">
            <th className="font-normal py-1.5 pr-4">Name</th>
            <th className="font-normal py-1.5 pr-4">Type</th>
            <th className="font-normal py-1.5 pr-4">Points to</th>
            <th className="font-normal py-1.5 pr-4">Routing</th>
            <th className="font-normal py-1.5 text-right">TTL</th>
          </tr>
        </thead>
        <tbody>
          {shown.map((r) => {
            const key = recordKey(zone, r);
            const kind = targetKind(r.alias_target ?? (r.type === "CNAME" ? r.values[0] : null));
            return (
              <tr key={key} data-search-key={key} className="border-b border-border/40 align-top">
                <td className="py-1.5 pr-4 font-mono text-text-primary break-all">{r.name}</td>
                <td className="py-1.5 pr-4">
                  <span className="font-mono px-1.5 rounded bg-surfaceRaised text-text-secondary">{r.type}</span>
                  {r.alias_target && <span className="ml-1 text-text-dim">alias</span>}
                </td>
                <td className="py-1.5 pr-4 font-mono text-text-secondary break-all">
                  {kind && <span className="font-sans mr-1.5 px-1.5 rounded border border-signal/40 text-signal">{kind}</span>}
                  {r.alias_target ?? (
                    <>
                      {r.values.slice(0, 4).join(", ")}
                      {r.values.length > 4 && <span className="text-text-dim"> +{r.values.length - 4} more</span>}
                    </>
                  )}
                </td>
                <td className="py-1.5 pr-4 text-text-secondary">
                  {r.routing ?? <span className="text-text-dim">simple</span>}
                  {r.set_identifier && <div className="text-text-dim">{r.set_identifier}</div>}
                  {r.health_check_id && <div className="text-text-dim">health check {r.health_check_id.slice(0, 8)}…</div>}
                </td>
                <td className="py-1.5 text-right text-text-secondary">{r.ttl ?? (r.alias_target ? "—" : "")}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
