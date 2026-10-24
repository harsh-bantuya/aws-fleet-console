"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { AuditEvent, AuditFacets, AuditFilters, CloudTrailCrossCheck, CloudTrailEvent, api } from "@/lib/api";
import { useAccountFilter } from "@/lib/account-context";

const PAGE_SIZE = 100;

const WINDOWS: { label: string; hours: number | null }[] = [
  { label: "Last hour", hours: 1 },
  { label: "Last 24 hours", hours: 24 },
  { label: "Last 7 days", hours: 24 * 7 },
  { label: "Last 30 days", hours: 24 * 30 },
  { label: "All time", hours: null },
];

const OUTCOME_STYLE: Record<AuditEvent["outcome"], string> = {
  success: "text-running border-running/40",
  failed: "text-error border-error/40",
  denied: "text-pending border-pending/40",
};

/** "ec2.stop_instance" -> { service: "EC2", verb: "Stop instance" } */
function describeAction(action: string) {
  const [service, endpoint = ""] = action.split(".");
  const verb = endpoint.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
  return { service: service.replace(/_/g, " ").toUpperCase(), verb };
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleString([], { month: "short", day: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit" });
}

function sinceFor(hours: number | null) {
  return hours === null ? undefined : new Date(Date.now() - hours * 3600_000).toISOString();
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export default function ActivityPage() {
  const [tab, setTab] = useState<"app" | "cloudtrail">("app");
  const [facets, setFacets] = useState<AuditFacets | null>(null);
  // Set when a CloudTrail event links back to the app request that caused it.
  const [jumpToRequest, setJumpToRequest] = useState<string | null>(null);

  useEffect(() => {
    api.auditFacets().then(setFacets).catch(() => setFacets(null));
  }, []);

  const last = facets?.last_24h.by_outcome ?? {};
  const total24 = Object.values(last).reduce((a, b) => a + b, 0);

  return (
    <div>
      <div className="mb-4">
        <h2 className="text-base font-medium text-text-primary">Activity log</h2>
        <p className="text-xs text-text-dim mt-0.5 max-w-3xl">
          Every AWS call this app makes goes out under each account&apos;s one shared access key, so AWS CloudTrail can only say &ldquo;the key did
          it&rdquo;. This log records which person did it, and the CloudTrail check shows whether the key is also being used somewhere other than this app.
        </p>
      </div>

      {facets && (
        <div className="mb-4 rounded border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
          <p>
            Last 24 hours: <span className="text-text-primary">{total24}</span> recorded action{total24 === 1 ? "" : "s"} by{" "}
            <span className="text-text-primary">{facets.last_24h.users}</span> user{facets.last_24h.users === 1 ? "" : "s"}
            {(last.failed ?? 0) > 0 && <span className="text-error"> · {last.failed} failed</span>}
            {(last.denied ?? 0) > 0 && <span className="text-pending"> · {last.denied} denied</span>}.
          </p>
          <p className="text-xs text-text-dim mt-1">
            {facets.recording_since ? `Recording since ${new Date(facets.recording_since).toLocaleDateString()}` : "Nothing recorded yet"} · kept for{" "}
            {facets.retention_days} days · changes, logins, and downloads are recorded; plain page views are not.
          </p>
        </div>
      )}

      <div className="flex rounded border border-border overflow-hidden text-xs w-fit mb-4">
        {(
          [
            ["app", "In-app activity"],
            ["cloudtrail", "AWS CloudTrail check"],
          ] as const
        ).map(([key, label]) => (
          <button
            key={key}
            onClick={() => setTab(key)}
            className={`px-3 py-1.5 ${tab === key ? "bg-surfaceRaised text-signal" : "text-text-secondary hover:text-text-primary"}`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "app" ? (
        <AppActivity facets={facets} jumpToRequest={jumpToRequest} />
      ) : (
        <CloudTrailCheck
          onOpenRequest={(id) => {
            setJumpToRequest(id);
            setTab("app");
          }}
        />
      )}
    </div>
  );
}

function AppActivity({ facets, jumpToRequest }: { facets: AuditFacets | null; jumpToRequest: string | null }) {
  const { selectedAccountId } = useAccountFilter();
  const [username, setUsername] = useState("");
  const [service, setService] = useState("");
  const [outcome, setOutcome] = useState("");
  const [windowHours, setWindowHours] = useState<number | null>(24 * 7);
  const [query, setQuery] = useState(jumpToRequest ?? "");
  const [debounced, setDebounced] = useState(query);

  const [items, setItems] = useState<AuditEvent[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<number | null>(null);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    if (jumpToRequest) {
      setQuery(jumpToRequest);
      setWindowHours(null);
    }
  }, [jumpToRequest]);

  useEffect(() => {
    const t = setTimeout(() => setDebounced(query.trim()), 300);
    return () => clearTimeout(t);
  }, [query]);

  const services = useMemo(() => Array.from(new Set((facets?.actions ?? []).map((a) => a.split(".")[0]))).sort(), [facets]);

  const filters: AuditFilters = useMemo(
    () => ({
      username: username || undefined,
      action: service || undefined,
      outcome: outcome || undefined,
      account_id: selectedAccountId === "all" ? undefined : selectedAccountId,
      q: debounced || undefined,
      since: sinceFor(windowHours),
    }),
    // `since` is recomputed only when the window changes, not on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [username, service, outcome, selectedAccountId, debounced, windowHours]
  );

  const load = useCallback(
    async (offset = 0) => {
      setLoading(true);
      setError(null);
      try {
        const page = await api.auditEvents(filters, offset, PAGE_SIZE);
        setItems((prev) => (offset === 0 ? page.items : [...prev, ...page.items]));
        setTotal(page.total);
        if (offset === 0) setExpanded(page.items.length === 1 ? page.items[0].id : null);
      } catch (err) {
        setError(err instanceof Error ? err.message : "Couldn't load the activity log.");
      } finally {
        setLoading(false);
      }
    },
    [filters]
  );

  useEffect(() => {
    load(0);
  }, [load]);

  async function handleExport() {
    setExporting(true);
    try {
      downloadBlob(await api.exportAudit(filters), `activity-log_${new Date().toISOString().slice(0, 10)}.csv`);
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't export.");
    } finally {
      setExporting(false);
    }
  }

  const selectCls = "text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-secondary";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select value={username} onChange={(e) => setUsername(e.target.value)} className={selectCls} aria-label="User">
          <option value="">All users</option>
          {facets?.usernames.map((u) => (
            <option key={u} value={u}>
              {u}
            </option>
          ))}
        </select>
        <select value={service} onChange={(e) => setService(e.target.value)} className={selectCls} aria-label="Service">
          <option value="">All services</option>
          {services.map((s) => (
            <option key={s} value={s}>
              {s.replace(/_/g, " ").toUpperCase()}
            </option>
          ))}
        </select>
        <select value={outcome} onChange={(e) => setOutcome(e.target.value)} className={selectCls} aria-label="Result">
          <option value="">Any result</option>
          <option value="success">Succeeded</option>
          <option value="failed">Failed</option>
          <option value="denied">Denied</option>
        </select>
        <select
          value={windowHours ?? "all"}
          onChange={(e) => setWindowHours(e.target.value === "all" ? null : Number(e.target.value))}
          className={selectCls}
          aria-label="Time window"
        >
          {WINDOWS.map((w) => (
            <option key={w.label} value={w.hours ?? "all"}>
              {w.label}
            </option>
          ))}
        </select>
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search resource, IP, error, request ID…"
          className="flex-1 min-w-[12rem] text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
        />
        <button
          onClick={handleExport}
          disabled={exporting || total === 0}
          className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
        >
          {exporting ? "Exporting…" : "Export CSV"}
        </button>
      </div>

      {error && <p className="text-sm text-error mb-3">{error}</p>}
      <p className="text-xs text-text-dim mb-2">
        {loading && items.length === 0 ? "Loading…" : `${total} event${total === 1 ? "" : "s"}${selectedAccountId === "all" ? "" : " for the selected account"}`}
      </p>

      {items.length > 0 && (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">When</th>
              <th className="font-normal py-2 pr-4">Who</th>
              <th className="font-normal py-2 pr-4">Action</th>
              <th className="font-normal py-2 pr-4">On</th>
              <th className="font-normal py-2">Result</th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => {
              const { service: svc, verb } = describeAction(e.action);
              const open = expanded === e.id;
              return (
                <Fragment key={e.id}>
                  <tr
                    onClick={() => setExpanded(open ? null : e.id)}
                    className={`border-b border-border/60 cursor-pointer align-top ${open ? "bg-surfaceRaised/50" : "hover:bg-surfaceRaised/30"}`}
                  >
                    <td className="py-2.5 pr-4 text-xs text-text-secondary whitespace-nowrap">{fmtTime(e.at)}</td>
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary">{e.username ?? <span className="text-text-dim">not signed in</span>}</div>
                      {e.role_name && <div className="text-xs text-text-dim">{e.role_name}</div>}
                    </td>
                    <td className="py-2.5 pr-4">
                      <span className="text-[10px] font-mono px-1 mr-1.5 rounded bg-surfaceRaised text-text-secondary">{svc}</span>
                      <span className="text-text-primary">{verb}</span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      {e.resource && <div className="text-text-primary font-mono break-all">{e.resource}</div>}
                      <div className="text-text-dim">
                        {[e.account_name, e.region].filter(Boolean).join(" · ") || (e.resource ? "" : "—")}
                      </div>
                    </td>
                    <td className="py-2.5">
                      <span className={`text-xs px-1.5 py-0.5 rounded border ${OUTCOME_STYLE[e.outcome]}`}>{e.outcome}</span>
                      {e.error && !open && <div className="text-xs text-text-dim mt-1 line-clamp-1 max-w-xs">{e.error}</div>}
                    </td>
                  </tr>
                  {open && (
                    <tr className="border-b border-border/60 bg-surfaceRaised/20">
                      <td colSpan={5} className="px-3 py-3">
                        <EventDetails e={e} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      )}

      {!loading && items.length === 0 && !error && <p className="text-sm text-text-secondary">No activity matches these filters.</p>}

      {items.length < total && (
        <button
          onClick={() => load(items.length)}
          disabled={loading}
          className="mt-3 text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
        >
          {loading ? "Loading…" : `Load more (${total - items.length} left)`}
        </button>
      )}
    </div>
  );
}

function EventDetails({ e }: { e: AuditEvent }) {
  let body: string | null = null;
  if (e.request_json) {
    try {
      body = JSON.stringify(JSON.parse(e.request_json), null, 2);
    } catch {
      body = e.request_json;
    }
  }
  const row = (label: string, value: React.ReactNode) =>
    value ? (
      <div className="flex gap-3">
        <dt className="w-28 shrink-0 text-text-dim">{label}</dt>
        <dd className="min-w-0 break-all text-text-secondary">{value}</dd>
      </div>
    ) : null;
  return (
    <div className="grid gap-4 lg:grid-cols-2 text-xs">
      <dl className="space-y-1">
        {row("Time", new Date(e.at).toLocaleString())}
        {row("Request", <span className="font-mono">{e.method} {e.path}</span>)}
        {row("HTTP status", `${e.status_code} · ${e.duration_ms} ms`)}
        {row("AWS account", e.aws_account_id && <span className="font-mono">{e.aws_account_id}</span>)}
        {row("From IP", e.ip && <span className="font-mono">{e.ip}</span>)}
        {row("Browser", e.user_agent)}
        {row(
          "Request ID",
          <span>
            <span className="font-mono">{e.request_id}</span>
            <span className="block text-text-dim mt-0.5">
              AWS calls from this request show <span className="font-mono">aws-console-app/{e.request_id}</span> in their CloudTrail userAgent.
            </span>
          </span>
        )}
      </dl>
      <div className="space-y-2 min-w-0">
        {e.error && (
          <div>
            <p className="text-text-dim mb-1">Error</p>
            <p className="text-error break-words">{e.error}</p>
          </div>
        )}
        {body && (
          <div>
            <p className="text-text-dim mb-1">Request (secrets redacted)</p>
            <pre className="font-mono text-[11px] text-text-secondary bg-bg border border-border rounded p-2 overflow-x-auto max-h-64">{body}</pre>
          </div>
        )}
      </div>
    </div>
  );
}

function CloudTrailCheck({ onOpenRequest }: { onOpenRequest: (requestId: string) => void }) {
  const { accounts, selectedAccountId } = useAccountFilter();
  const [accountId, setAccountId] = useState<number | "">(selectedAccountId === "all" ? accounts[0]?.id ?? "" : selectedAccountId);
  const [hours, setHours] = useState(24);
  const [result, setResult] = useState<CloudTrailCrossCheck | null>(null);
  const [running, setRunning] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [originFilter, setOriginFilter] = useState<"all" | "outside" | "app">("all");
  const [hideReads, setHideReads] = useState(true);

  useEffect(() => {
    if (accountId === "" && accounts.length) setAccountId(accounts[0].id);
  }, [accounts, accountId]);

  async function run() {
    if (accountId === "") return;
    setRunning(true);
    setError(null);
    try {
      setResult(await api.cloudTrailCrossCheck(accountId, hours));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't read CloudTrail.");
    } finally {
      setRunning(false);
    }
  }

  const events = useMemo(
    () =>
      (result?.events ?? []).filter(
        (e) =>
          (!hideReads || !e.read_only) &&
          (originFilter === "all" || (originFilter === "outside" ? e.origin === "outside" : e.origin !== "outside"))
      ),
    [result, hideReads, originFilter]
  );

  const selectCls = "text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-secondary";

  return (
    <div>
      <div className="flex flex-wrap items-center gap-2 mb-3">
        <select value={accountId} onChange={(e) => setAccountId(Number(e.target.value))} className={selectCls} aria-label="Account">
          {accounts.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name} ({a.aws_account_id})
            </option>
          ))}
        </select>
        <select value={hours} onChange={(e) => setHours(Number(e.target.value))} className={selectCls} aria-label="Window">
          {WINDOWS.filter((w) => w.hours !== null).map((w) => (
            <option key={w.label} value={w.hours!}>
              {w.label}
            </option>
          ))}
          <option value={24 * 90}>Last 90 days (CloudTrail max)</option>
        </select>
        <button
          onClick={run}
          disabled={running || accountId === ""}
          className="text-xs px-3 py-1.5 rounded bg-signal text-bg font-medium disabled:opacity-50"
        >
          {running ? "Reading CloudTrail…" : "Check CloudTrail"}
        </button>
        <span className="text-[11px] text-text-dim">Reads CloudTrail event history live (free API, read-only).</span>
      </div>

      {error && <p className="text-sm text-error mb-3">{error}</p>}

      {!result && !running && (
        <p className="text-sm text-text-secondary max-w-2xl">
          Pick an account to list every AWS call made with its stored access key, and see which came through this app (and from whom) and which came from
          somewhere else — a laptop, a script, a CI job, or someone who has a copy of the key.
        </p>
      )}

      {result && (
        <>
          <div
            className={`mb-4 rounded border px-4 py-3 text-sm ${
              result.summary.outside_writes > 0 ? "border-error/50 bg-error/5" : result.summary.outside > 0 ? "border-pending/50 bg-pending/5" : "border-border bg-surface"
            }`}
          >
            <p className="text-text-secondary">
              In this window, key <span className="font-mono text-text-primary">{result.access_key_id}</span> made{" "}
              <span className="text-text-primary">{result.summary.total}</span> call{result.summary.total === 1 ? "" : "s"}:{" "}
              <span className="text-text-primary">{result.summary.via_app}</span> through this app
              {Object.keys(result.summary.by_app_user).length > 0 && (
                <>
                  {" "}
                  (
                  {Object.entries(result.summary.by_app_user)
                    .sort((a, b) => b[1] - a[1])
                    .map(([u, n]) => `${u} ${n}`)
                    .join(", ")}
                  )
                </>
              )}
              , <span className="text-text-primary">{result.summary.via_app_system}</span> by the app&apos;s background jobs, and{" "}
              <span className={result.summary.outside > 0 ? "text-error font-medium" : "text-text-primary"}>{result.summary.outside}</span> from outside this
              app{result.summary.outside_writes > 0 && <span className="text-error"> — {result.summary.outside_writes} of them changed something</span>}.
            </p>
            {result.summary.outside_sources.length > 0 && (
              <div className="mt-2 text-xs">
                <p className="text-text-dim mb-1">Used from outside the app by:</p>
                <ul className="space-y-0.5">
                  {result.summary.outside_sources.map((s, i) => (
                    <li key={i} className="font-mono text-text-secondary break-all">
                      {s.source_ip ?? "?"} · {s.user_agent || "no user agent"} <span className="font-sans text-text-dim">× {s.count}</span>
                    </li>
                  ))}
                </ul>
                <p className="text-text-dim mt-1.5">
                  If you don&apos;t recognise these, rotate this account&apos;s access key from the sidebar (edit account) and deactivate the old one in IAM.
                </p>
              </div>
            )}
            <p className="text-[11px] text-text-dim mt-2">
              {result.attribution_since
                ? `Calls before ${new Date(result.attribution_since).toLocaleString()} predate attribution and will show as "outside".`
                : "No app activity has been recorded yet, so older calls will show as \"outside\"."}{" "}
              CloudTrail can take ~5–15 minutes to show an event. Regions checked: {result.regions.join(", ")}.
              {result.truncated && " Some regions hit the event cap — narrow the window to see everything."}
            </p>
            {result.errors.length > 0 && (
              <ul className="mt-1 text-xs text-pending">
                {result.errors.map((e) => (
                  <li key={e.region}>
                    {e.region}: {e.message}
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 mb-2 text-xs">
            <select value={originFilter} onChange={(e) => setOriginFilter(e.target.value as typeof originFilter)} className={selectCls}>
              <option value="all">All origins</option>
              <option value="outside">Outside this app only</option>
              <option value="app">Through this app only</option>
            </select>
            <label className="flex items-center gap-1.5 text-text-secondary">
              <input type="checkbox" checked={hideReads} onChange={(e) => setHideReads(e.target.checked)} />
              Hide read-only calls (List/Describe/Get)
            </label>
            <span className="text-text-dim">{events.length} shown</span>
          </div>

          {events.length === 0 ? (
            <p className="text-sm text-text-secondary">No events match.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className="font-normal py-2 pr-4">When</th>
                  <th className="font-normal py-2 pr-4">Call</th>
                  <th className="font-normal py-2 pr-4">Made by</th>
                  <th className="font-normal py-2 pr-4">Source IP</th>
                  <th className="font-normal py-2">Resources / error</th>
                </tr>
              </thead>
              <tbody>
                {events.map((e, i) => (
                  <CloudTrailRow key={e.event_id ?? i} e={e} onOpenRequest={onOpenRequest} />
                ))}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

function CloudTrailRow({ e, onOpenRequest }: { e: CloudTrailEvent; onOpenRequest: (id: string) => void }) {
  return (
    <tr className={`border-b border-border/60 align-top ${e.origin === "outside" && !e.read_only ? "bg-error/5" : ""}`}>
      <td className="py-2.5 pr-4 text-xs text-text-secondary whitespace-nowrap">{e.at ? fmtTime(e.at) : "—"}</td>
      <td className="py-2.5 pr-4">
        <div className="text-text-primary">{e.event_name}</div>
        <div className="text-xs text-text-dim">
          {e.event_source?.replace(".amazonaws.com", "")} · {e.region}
          {e.read_only && " · read"}
        </div>
      </td>
      <td className="py-2.5 pr-4 text-xs">
        {e.origin === "app" ? (
          <>
            <div className="text-text-primary">{e.app_user}</div>
            <button onClick={() => onOpenRequest(e.request_id!)} className="text-signal hover:underline">
              via app · view request
            </button>
          </>
        ) : e.origin === "app_system" ? (
          <span className="text-text-secondary">app background job</span>
        ) : (
          <>
            <div className="text-error font-medium">outside this app</div>
            <div className="text-text-dim break-all line-clamp-2" title={e.user_agent}>
              {e.user_agent || "no user agent"}
            </div>
          </>
        )}
      </td>
      <td className="py-2.5 pr-4 text-xs font-mono text-text-secondary">{e.source_ip ?? "—"}</td>
      <td className="py-2.5 text-xs">
        {e.resources.length > 0 && <div className="font-mono text-text-secondary break-all">{e.resources.join(", ")}</div>}
        {e.error_code && (
          <div className="text-error">
            {e.error_code}
            {e.error_message && <span className="text-text-dim"> — {e.error_message}</span>}
          </div>
        )}
        {!e.resources.length && !e.error_code && <span className="text-text-dim">—</span>}
      </td>
    </tr>
  );
}
