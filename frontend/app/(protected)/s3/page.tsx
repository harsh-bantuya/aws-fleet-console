"use client";

import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { S3Bucket, S3BucketList, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useExpandOnSearchFocus } from "@/lib/search-context";

type SortKey = "name" | "size" | "cost" | "created";
type AccessFilter = "all" | "public" | "not_public" | "blocked";

const ACCESS: Record<S3Bucket["public_status"], { label: string; cls: string; hint: string }> = {
  public: { label: "Public", cls: "text-error border-error/50 bg-error/5", hint: "Anyone on the internet can reach some or all of this bucket." },
  not_public: {
    label: "Not public",
    cls: "text-pending border-pending/40",
    hint: "Nothing is public right now, but Block Public Access is not fully on, so a policy or ACL change could make it public.",
  },
  blocked: { label: "Blocked", cls: "text-running border-running/40", hint: "All four Block Public Access settings are on — it can't be made public." },
  unknown: { label: "Unknown", cls: "text-text-dim border-border", hint: "Couldn't read this bucket's access settings." },
};

const BPA_LABELS: Record<keyof S3Bucket["block_public_access"], string> = {
  BlockPublicAcls: "Block new public ACLs",
  IgnorePublicAcls: "Ignore existing public ACLs",
  BlockPublicPolicy: "Block new public bucket policies",
  RestrictPublicBuckets: "Restrict access via public policies",
};

// CloudWatch StorageType -> readable storage class.
function storageClassLabel(t: string) {
  const known: Record<string, string> = {
    StandardStorage: "Standard",
    StandardIAStorage: "Standard-IA",
    OneZoneIAStorage: "One Zone-IA",
    ReducedRedundancyStorage: "Reduced Redundancy",
    GlacierInstantRetrievalStorage: "Glacier Instant Retrieval",
    GlacierStorage: "Glacier Flexible Retrieval",
    DeepArchiveStorage: "Glacier Deep Archive",
    IntelligentTieringFAStorage: "Intelligent-Tiering · frequent",
    IntelligentTieringIAStorage: "Intelligent-Tiering · infrequent",
    IntelligentTieringAIAStorage: "Intelligent-Tiering · archive instant",
    IntelligentTieringAAStorage: "Intelligent-Tiering · archive",
    IntelligentTieringDAAStorage: "Intelligent-Tiering · deep archive",
    ExpressOneZone: "Express One Zone",
  };
  return known[t] ?? t.replace(/([a-z])([A-Z])/g, "$1 $2");
}

function fmtBytes(n: number | null | undefined) {
  if (n === null || n === undefined) return "—";
  if (n === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB", "TB", "PB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 3 ? 2 : i >= 2 ? 1 : 0)} ${units[i]}`;
}

const fmtUsd = (n: number) => `$${n.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const fmtCount = (n: number) => n.toLocaleString();
const bucketKey = (b: S3Bucket) => `${b.account_id}-${b.name}`;

function encryptionLabel(b: S3Bucket) {
  if (!b.encryption) return b.check_errors.some((e) => e.startsWith("encryption")) ? "?" : "None";
  return { AES256: "SSE-S3", "aws:kms": "SSE-KMS", "aws:kms:dsse": "DSSE-KMS" }[b.encryption] ?? b.encryption;
}

export default function S3Page() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const [data, setData] = useState<S3BucketList | null>(null);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [access, setAccess] = useState<AccessFilter>("all");
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: "size", desc: true });
  const [expanded, setExpanded] = useState<string | null>(null);

  const load = useCallback(async (refresh = false) => {
    refresh ? setRefreshing(true) : setLoading(true);
    setError(null);
    try {
      setData(await api.s3Buckets(refresh));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load S3 buckets.");
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const inScope = useMemo(
    () => (data?.buckets ?? []).filter((b) => selectedAccountId === "all" || b.account_id === selectedAccountId),
    [data, selectedAccountId]
  );
  const failures = inScope.filter((b) => b.name === "ERROR");
  const buckets = inScope.filter((b) => b.name !== "ERROR");

  const summary = useMemo(() => {
    const sized = buckets.filter((b) => b.size_bytes !== null);
    return {
      count: buckets.length,
      bytes: sized.reduce((n, b) => n + (b.size_bytes ?? 0), 0),
      cost: buckets.reduce((n, b) => n + (b.est_monthly_storage_cost ?? 0), 0),
      objects: sized.reduce((n, b) => n + (b.object_count ?? 0), 0),
      public: buckets.filter((b) => b.public_status === "public"),
      notBlocked: buckets.filter((b) => b.public_status === "not_public").length,
      noVersioning: buckets.filter((b) => b.versioning === "Disabled").length,
      noSize: buckets.length - sized.length,
      incomplete: buckets.filter((b) => b.check_errors.length > 0).length,
      asOf: sized.map((b) => b.metrics_as_of).filter(Boolean).sort()[0] ?? null,
    };
  }, [buckets]);

  const q = query.trim().toLowerCase();
  const visible = useMemo(() => {
    const rows = buckets.filter(
      (b) => (access === "all" || b.public_status === access) && (!q || [b.name, b.region, b.account_name].some((v) => v.toLowerCase().includes(q)))
    );
    const val = (b: S3Bucket): number | string =>
      sort.key === "name" ? b.name : sort.key === "size" ? b.size_bytes ?? -1 : sort.key === "cost" ? b.est_monthly_storage_cost ?? -1 : b.created_at ?? "";
    return rows.sort((a, b) => {
      const x = val(a);
      const y = val(b);
      const cmp = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
      return sort.desc ? -cmp : cmp;
    });
  }, [buckets, access, q, sort]);

  useExpandOnSearchFocus(
    (key) => {
      setAccess("all");
      setQuery("");
      setExpanded(key);
    },
    (key) => buckets.some((b) => bucketKey(b) === key)
  );

  function sortBy(key: SortKey) {
    setSort((s) => (s.key === key ? { key, desc: !s.desc } : { key, desc: key !== "name" }));
  }
  const arrow = (key: SortKey) => (sort.key === key ? (sort.desc ? " ↓" : " ↑") : "");
  const th = "font-normal py-2 pr-4";
  const sortTh = `${th} cursor-pointer select-none hover:text-text-primary`;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">S3</h2>
          <p className="text-xs text-text-dim mt-0.5">
            Buckets, how much they hold, what they cost to store, and who can reach them · read-only
            {data && ` · checked ${new Date(data.generated_at).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
        <ExportButton
          name="S3 buckets"
          rows={visible}
          columns={[
            { header: "Bucket", value: (b) => b.name },
            { header: "Region", value: (b) => b.region },
            { header: "Size (bytes)", value: (b) => b.size_bytes },
            { header: "Size", value: (b) => fmtBytes(b.size_bytes) },
            { header: "Objects", value: (b) => b.object_count },
            { header: "Est. monthly storage (USD)", value: (b) => b.est_monthly_storage_cost },
            { header: "Public access", value: (b) => ACCESS[b.public_status].label },
            { header: "Why public", value: (b) => b.public_reasons },
            ...(Object.keys(BPA_LABELS) as (keyof typeof BPA_LABELS)[]).map((k) => ({ header: BPA_LABELS[k], value: (b: S3Bucket) => b.block_public_access[k] })),
            { header: "Bucket policy public", value: (b) => b.policy_public },
            { header: "Public ACL grants", value: (b) => b.acl_public_to },
            { header: "Object ownership", value: (b) => b.object_ownership },
            { header: "Static website", value: (b) => b.website_enabled },
            { header: "Versioning", value: (b) => b.versioning },
            { header: "Encryption", value: (b) => encryptionLabel(b) },
            { header: "KMS key", value: (b) => b.kms_key },
            { header: "Lifecycle rules", value: (b) => b.lifecycle_rules },
            { header: "Created", value: (b) => b.created_at },
            { header: "Size as of", value: (b) => b.metrics_as_of },
            { header: "Unchecked", value: (b) => b.check_errors },
          ]}
        />
        <button
          onClick={() => load(true)}
          disabled={loading || refreshing}
          className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
        >
          {refreshing ? "Re-checking…" : "Refresh from AWS"}
        </button>
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Checking every bucket&apos;s size and access settings across all accounts… this can take a little while.</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its S3 buckets here.</p>
      ) : (
        <>
          <div className="mb-4 rounded border border-border bg-surface px-4 py-3 text-sm text-text-secondary">
            <p>
              <span className="text-text-primary">{summary.count}</span> bucket{summary.count === 1 ? "" : "s"} holding{" "}
              <span className="text-text-primary">{fmtBytes(summary.bytes)}</span> ({fmtCount(summary.objects)} objects) — about{" "}
              <span className="text-text-primary">{fmtUsd(summary.cost)}/month</span> in storage.
            </p>
            <ul className="mt-1.5 space-y-0.5 text-xs">
              {summary.public.length > 0 ? (
                <li className="text-error">
                  {summary.public.length} bucket{summary.public.length === 1 ? " is" : "s are"} publicly accessible:{" "}
                  {summary.public
                    .slice(0, 5)
                    .map((b) => b.name)
                    .join(", ")}
                  {summary.public.length > 5 && ` and ${summary.public.length - 5} more`}.
                </li>
              ) : (
                summary.count > 0 && <li className="text-running">No bucket is publicly accessible.</li>
              )}
              {summary.notBlocked > 0 && (
                <li className="text-pending">
                  {summary.notBlocked} more {summary.notBlocked === 1 ? "isn't" : "aren't"} public today but {summary.notBlocked === 1 ? "doesn't" : "don't"} have Block
                  Public Access fully on.
                </li>
              )}
              {summary.noVersioning > 0 && (
                <li className="text-text-dim">
                  {summary.noVersioning} without versioning (a deleted or overwritten object can&apos;t be recovered).
                </li>
              )}
              {summary.incomplete > 0 && (
                <li className="text-text-dim">{summary.incomplete} couldn&apos;t be fully checked — open them for details.</li>
              )}
            </ul>
            <details className="mt-2 text-xs text-text-dim">
              <summary className="cursor-pointer hover:text-text-secondary">Where do size and cost come from?</summary>
              <p className="mt-1.5 leading-relaxed">
                Size and object count are AWS&apos;s daily S3 storage metrics in CloudWatch, which lag about a day
                {summary.asOf && ` (oldest reading here: ${new Date(summary.asOf).toLocaleDateString()})`}; buckets that are empty or less than a day old have
                none yet{summary.noSize > 0 && ` — ${summary.noSize} here`}. Monthly cost is an estimate: that size × the published per-GB rate for each
                storage class in the bucket&apos;s region. It covers storage only — not requests, data transfer, or retrievals — so the Billing page&apos;s S3
                line will be higher.
              </p>
            </details>
          </div>

          {failures.length > 0 && (
            <details className="mb-4 text-xs text-text-dim">
              <summary className="cursor-pointer text-pending">
                Couldn&apos;t list buckets in {failures.length} account{failures.length === 1 ? "" : "s"}
              </summary>
              <ul className="mt-2 space-y-1">
                {failures.map((f) => (
                  <li key={f.account_id} className="font-mono break-all">
                    {f.account_name}: {f.check_errors.join("; ")}
                  </li>
                ))}
              </ul>
            </details>
          )}

          <div className="flex flex-wrap items-center gap-2 mb-3">
            <div className="flex rounded border border-border overflow-hidden text-xs">
              {(["all", "public", "not_public", "blocked"] as const).map((a) => {
                const n = a === "all" ? buckets.length : buckets.filter((b) => b.public_status === a).length;
                return (
                  <button
                    key={a}
                    onClick={() => setAccess(a)}
                    className={`px-3 py-1.5 ${access === a ? "bg-surfaceRaised text-signal" : "text-text-secondary hover:text-text-primary"}`}
                  >
                    {a === "all" ? "All" : ACCESS[a].label} ({n})
                  </button>
                );
              })}
            </div>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Filter by bucket, region, account"
              className="flex-1 min-w-[12rem] text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
            />
          </div>

          {visible.length === 0 ? (
            <p className="text-sm text-text-secondary">{buckets.length === 0 ? "No S3 buckets found." : "No buckets match."}</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className={sortTh} onClick={() => sortBy("name")}>
                    Bucket{arrow("name")}
                  </th>
                  <th className={th}>Account</th>
                  <th className={`${sortTh} text-right`} onClick={() => sortBy("size")}>
                    Size{arrow("size")}
                  </th>
                  <th className={`${sortTh} text-right`} onClick={() => sortBy("cost")}>
                    Est. / month{arrow("cost")}
                  </th>
                  <th className={th}>Public access</th>
                  <th className={th}>Versioning</th>
                  <th className={th}>Encryption</th>
                  <th className={`${sortTh} pr-0`} onClick={() => sortBy("created")}>
                    Created{arrow("created")}
                  </th>
                </tr>
              </thead>
              <tbody>
                {visible.map((b) => {
                  const key = bucketKey(b);
                  const open = expanded === key;
                  const a = ACCESS[b.public_status];
                  return (
                    <Fragment key={key}>
                      <tr
                        data-search-key={key}
                        onClick={() => setExpanded(open ? null : key)}
                        className={`border-b border-border/60 cursor-pointer align-top ${open ? "bg-surfaceRaised/50" : "hover:bg-surfaceRaised/30"}`}
                      >
                        <td className="py-2.5 pr-4">
                          <div className="text-text-primary break-all">
                            <span className="text-text-dim mr-1.5">{open ? "▾" : "▸"}</span>
                            {b.name}
                          </div>
                          <div className="text-xs text-text-dim font-mono">
                            {b.region}
                            {b.website_enabled && <span className="font-sans"> · website</span>}
                            {b.check_errors.length > 0 && <span className="font-sans text-pending"> · partly unchecked</span>}
                          </div>
                        </td>
                        <td className="py-2.5 pr-4 text-text-secondary">{b.account_name}</td>
                        <td className="py-2.5 pr-4 text-right whitespace-nowrap">
                          <div className="text-text-primary">{fmtBytes(b.size_bytes)}</div>
                          {b.object_count !== null && <div className="text-xs text-text-dim">{fmtCount(b.object_count)} objects</div>}
                        </td>
                        <td className="py-2.5 pr-4 text-right whitespace-nowrap text-text-secondary">
                          {b.est_monthly_storage_cost === null ? "—" : fmtUsd(b.est_monthly_storage_cost)}
                        </td>
                        <td className="py-2.5 pr-4">
                          <span title={a.hint} className={`text-xs px-1.5 py-0.5 rounded border whitespace-nowrap ${a.cls}`}>
                            {a.label}
                          </span>
                          {b.public_reasons.length > 0 && <div className="text-xs text-error mt-1">{b.public_reasons[0]}</div>}
                        </td>
                        <td className={`py-2.5 pr-4 text-xs ${b.versioning === "Enabled" ? "text-running" : b.versioning === "Suspended" ? "text-pending" : "text-text-dim"}`}>
                          {b.versioning}
                        </td>
                        <td className="py-2.5 pr-4 text-xs text-text-secondary">{encryptionLabel(b)}</td>
                        <td className="py-2.5 text-xs text-text-secondary whitespace-nowrap">
                          {b.created_at ? new Date(b.created_at).toLocaleDateString() : "—"}
                        </td>
                      </tr>
                      {open && (
                        <tr className="border-b border-border/60 bg-surfaceRaised/20">
                          <td colSpan={8} className="px-3 py-3">
                            <BucketDetails b={b} />
                          </td>
                        </tr>
                      )}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          )}
        </>
      )}
    </div>
  );
}

function BucketDetails({ b }: { b: S3Bucket }) {
  const classes = Object.entries(b.storage_by_class).sort((x, y) => y[1] - x[1]);
  const total = classes.reduce((n, [, v]) => n + v, 0);
  const row = (label: string, value: React.ReactNode) => (
    <div className="flex gap-3">
      <dt className="w-36 shrink-0 text-text-dim">{label}</dt>
      <dd className="min-w-0 break-all text-text-secondary">{value}</dd>
    </div>
  );
  return (
    <div className="grid gap-5 lg:grid-cols-3 text-xs">
      <div>
        <p className="text-text-primary mb-1.5">Public access</p>
        <p className={`mb-2 ${b.public_status === "public" ? "text-error" : "text-text-secondary"}`}>{ACCESS[b.public_status].hint}</p>
        {b.public_reasons.length > 0 && (
          <ul className="mb-2 list-disc pl-4 text-error space-y-0.5">
            {b.public_reasons.map((r) => (
              <li key={r}>{r}</li>
            ))}
          </ul>
        )}
        <p className="text-text-dim mb-1">Block Public Access (effective){b.account_fully_blocked && " — all set at account level"}</p>
        <ul className="space-y-0.5">
          {(Object.keys(BPA_LABELS) as (keyof typeof BPA_LABELS)[]).map((k) => (
            <li key={k} className={b.block_public_access[k] ? "text-running" : "text-pending"}>
              {b.block_public_access[k] ? "✓" : "✗"} {BPA_LABELS[k]}
            </li>
          ))}
        </ul>
      </div>

      <dl className="space-y-1">
        <p className="text-text-primary mb-1.5">Settings</p>
        {row("Bucket policy", b.policy_public ? <span className="text-error">grants public access</span> : "not public")}
        {row(
          "ACLs",
          b.acls_disabled ? "disabled (bucket owner enforced)" : b.acl_public_to.length ? <span className="text-error">{b.acl_public_to.join(", ")}</span> : "no public grants"
        )}
        {row("Object ownership", b.object_ownership ?? "—")}
        {row("Static website", b.website_enabled ? "enabled" : "off")}
        {row("Versioning", b.versioning)}
        {row("Encryption", `${encryptionLabel(b)}${b.bucket_key_enabled ? " · bucket key" : ""}`)}
        {b.kms_key && row("KMS key", <span className="font-mono">{b.kms_key}</span>)}
        {row("Lifecycle rules", b.lifecycle_rules ? `${b.lifecycle_rules} enabled` : <span className="text-text-dim">none — nothing expires or moves to cheaper storage</span>)}
      </dl>

      <div>
        <p className="text-text-primary mb-1.5">Storage by class</p>
        {classes.length === 0 ? (
          <p className="text-text-dim">No size metrics yet — the bucket is empty or less than a day old.</p>
        ) : (
          <table className="w-full">
            <tbody>
              {classes.map(([cls, bytes]) => (
                <tr key={cls} className="border-b border-border/40">
                  <td className="py-1 pr-3 text-text-secondary">{storageClassLabel(cls)}</td>
                  <td className="py-1 pr-3 text-right text-text-primary whitespace-nowrap">{fmtBytes(bytes)}</td>
                  <td className="py-1 text-right text-text-dim">{total ? Math.round((bytes / total) * 100) : 0}%</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {b.metrics_as_of && <p className="text-text-dim mt-1.5">As of {new Date(b.metrics_as_of).toLocaleDateString()}</p>}
        {b.check_errors.length > 0 && (
          <div className="mt-3">
            <p className="text-pending mb-0.5">Couldn&apos;t check:</p>
            <ul className="text-text-dim space-y-0.5">
              {b.check_errors.map((e) => (
                <li key={e} className="break-all">
                  {e}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </div>
  );
}
