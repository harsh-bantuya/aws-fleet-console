"use client";

import { Fragment, useCallback, useEffect, useState } from "react";
import { EcrImage, EcrImagePage, EcrRepository, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useExpandOnSearchFocus } from "@/lib/search-context";

const SEVERITIES = ["CRITICAL", "HIGH", "MEDIUM", "LOW"] as const;
const SEVERITY_STYLE: Record<string, string> = {
  CRITICAL: "text-error border-error/50",
  HIGH: "text-error border-error/30",
  MEDIUM: "text-pending border-pending/40",
  LOW: "text-text-dim border-border",
};

function fmtBytes(n: number | null | undefined) {
  if (!n) return "—";
  const units = ["B", "KB", "MB", "GB", "TB"];
  const i = Math.min(units.length - 1, Math.floor(Math.log(n) / Math.log(1024)));
  return `${(n / 1024 ** i).toFixed(i >= 2 ? 1 : 0)} ${units[i]}`;
}

function fmtDate(iso: string | null) {
  return iso ? new Date(iso).toLocaleDateString([], { year: "numeric", month: "short", day: "numeric" }) : "—";
}

const repoKey = (r: EcrRepository) => `${r.account_id}-${r.region}-${r.repository_name}`;

export default function EcrPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const [repos, setRepos] = useState<EcrRepository[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [expanded, setExpanded] = useState<string | null>(null);
  // Images are fetched per repository when it's first expanded, then kept until Refresh.
  const [images, setImages] = useState<Record<string, EcrImagePage | { error: string } | "loading">>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    setImages({});
    try {
      setRepos(await api.listAllEcrRepositories());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load ECR repositories.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const loadImages = useCallback(
    async (r: EcrRepository) => {
      const key = repoKey(r);
      if (images[key]) return;
      setImages((prev) => ({ ...prev, [key]: "loading" }));
      try {
        const page = await api.listEcrImages(r.account_id, r.region, r.repository_name);
        setImages((prev) => ({ ...prev, [key]: page }));
      } catch (err) {
        setImages((prev) => ({ ...prev, [key]: { error: err instanceof Error ? err.message : "Couldn't load images." } }));
      }
    },
    [images]
  );

  function toggle(r: EcrRepository) {
    const key = repoKey(r);
    if (expanded === key) return setExpanded(null);
    setExpanded(key);
    loadImages(r);
  }

  const inScope = selectedAccountId === "all" ? repos : repos.filter((r) => r.account_id === selectedAccountId);
  const failures = inScope.filter((r) => r.repository_name === "ERROR");
  const q = query.trim().toLowerCase();
  const visible = inScope
    .filter((r) => r.repository_name !== "ERROR")
    .filter((r) => !q || [r.repository_name, r.repository_uri, r.account_name, r.region].some((v) => v.toLowerCase().includes(q)))
    .sort((a, b) => a.repository_name.localeCompare(b.repository_name));

  useExpandOnSearchFocus(
    (key) => {
      const r = visible.find((x) => repoKey(x) === key);
      if (r) {
        setExpanded(key);
        loadImages(r);
      }
    },
    (key) => visible.some((x) => repoKey(x) === key)
  );

  const noScan = visible.filter((r) => !r.scan_on_push).length;
  const mutable = visible.filter((r) => r.tag_mutability === "MUTABLE").length;

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">ECR</h2>
          <p className="text-xs text-text-dim mt-0.5">
            {visible.length} repositor{visible.length === 1 ? "y" : "ies"}
            {visible.length > 0 && (
              <>
                {" · "}
                {noScan} without scan-on-push · {mutable} with mutable tags
              </>
            )}{" "}
            · read-only
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter repositories"
            className="text-xs bg-bg border border-border rounded px-2.5 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
          />
          <ExportButton
            name="ECR repositories"
            rows={visible}
            columns={[
              { header: "Repository", value: (r) => r.repository_name },
              { header: "URI", value: (r) => r.repository_uri },
              { header: "Region", value: (r) => r.region },
              { header: "Tag mutability", value: (r) => r.tag_mutability },
              { header: "Scan on push", value: (r) => r.scan_on_push },
              { header: "Encryption", value: (r) => r.encryption },
              { header: "Created", value: (r) => r.created_at },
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
            Couldn&apos;t read ECR in {failures.length} account/region{failures.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 space-y-1">
            {failures.map((f) => (
              <li key={`${f.account_id}-${f.region}`} className="font-mono break-all">
                {f.account_name} · {f.region}: {f.repository_uri}
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading ECR repositories…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its ECR repositories here.</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">{q ? "No repositories match." : "No ECR repositories found."}</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">Repository</th>
              <th className="font-normal py-2 pr-4">Account · Region</th>
              <th className="font-normal py-2 pr-4">Tags</th>
              <th className="font-normal py-2 pr-4">Scan on push</th>
              <th className="font-normal py-2 pr-4">Encryption</th>
              <th className="font-normal py-2">Created</th>
            </tr>
          </thead>
          <tbody>
            {visible.map((r) => {
              const key = repoKey(r);
              const open = expanded === key;
              return (
                <Fragment key={key}>
                  <tr
                    data-search-key={key}
                    onClick={() => toggle(r)}
                    className={`border-b border-border/60 cursor-pointer align-top ${open ? "bg-surfaceRaised/50" : "hover:bg-surfaceRaised/30"}`}
                  >
                    <td className="py-2.5 pr-4 min-w-0">
                      <div className="text-text-primary">
                        <span className="text-text-dim mr-1.5">{open ? "▾" : "▸"}</span>
                        {r.repository_name}
                      </div>
                      <div className="text-xs text-text-dim font-mono break-all">{r.repository_uri}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {r.account_name}
                      <div className="text-xs text-text-dim font-mono">{r.region}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      <span className={r.tag_mutability === "MUTABLE" ? "text-pending" : "text-text-secondary"}>
                        {r.tag_mutability === "IMMUTABLE" ? "Immutable" : r.tag_mutability === "MUTABLE" ? "Mutable" : r.tag_mutability ?? "—"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      <span className={r.scan_on_push ? "text-running" : "text-text-dim"}>{r.scan_on_push ? "On" : "Off"}</span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs text-text-secondary">{r.encryption ?? "—"}</td>
                    <td className="py-2.5 text-xs text-text-secondary whitespace-nowrap">{fmtDate(r.created_at)}</td>
                  </tr>
                  {open && (
                    <tr className="border-b border-border/60 bg-surfaceRaised/20">
                      <td colSpan={6} className="px-3 py-3">
                        <ImageList repo={r} state={images[key]} />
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

function ImageList({ repo, state }: { repo: EcrRepository; state: EcrImagePage | { error: string } | "loading" | undefined }) {
  if (!state || state === "loading") return <p className="text-xs text-text-dim">Loading images…</p>;
  if ("error" in state) return <p className="text-xs text-error">{state.error}</p>;
  const { images, truncated } = state;
  if (images.length === 0) return <p className="text-xs text-text-dim">This repository has no images.</p>;

  const totalSize = images.reduce((sum, i) => sum + (i.size_bytes ?? 0), 0);
  const untagged = images.filter((i) => i.tags.length === 0);
  const untaggedSize = untagged.reduce((sum, i) => sum + (i.size_bytes ?? 0), 0);
  const withCritical = images.filter((i) => (i.finding_counts.CRITICAL ?? 0) > 0).length;

  return (
    <div className="text-xs">
      <div className="flex flex-wrap items-start justify-between gap-2 mb-2">
      <p className="text-text-secondary">
        {images.length}
        {truncated ? "+" : ""} image{images.length === 1 ? "" : "s"} · {fmtBytes(totalSize)} stored
        {untagged.length > 0 && (
          <span className="text-pending">
            {" "}
            · {untagged.length} untagged ({fmtBytes(untaggedSize)}) — usually safe to clean up with a lifecycle policy
          </span>
        )}
        {withCritical > 0 && <span className="text-error"> · {withCritical} with critical vulnerabilities</span>}
        {truncated && <span className="text-text-dim"> · showing the newest 1000</span>}
      </p>
        <ExportButton
          name={`ECR images ${repo.repository_name}`}
          label="Export images CSV"
          rows={images.map((img) => ({ ...img, account_id: repo.account_id, account_name: repo.account_name }))}
          columns={[
            { header: "Repository", value: () => repo.repository_name },
            { header: "Region", value: () => repo.region },
            { header: "Tags", value: (i) => i.tags },
            { header: "Digest", value: (i) => i.digest },
            { header: "Pushed", value: (i) => i.pushed_at },
            { header: "Last pulled", value: (i) => i.last_pulled_at },
            { header: "Size (bytes)", value: (i) => i.size_bytes },
            { header: "Scan status", value: (i) => i.scan_status },
            ...["CRITICAL", "HIGH", "MEDIUM", "LOW"].map((sev) => ({ header: `${sev.toLowerCase()} findings`, value: (i: EcrImage) => i.finding_counts[sev] ?? 0 })),
          ]}
        />
      </div>
      <table className="w-full">
        <thead>
          <tr className="text-left text-text-dim border-b border-border">
            <th className="font-normal py-1.5 pr-4">Tags</th>
            <th className="font-normal py-1.5 pr-4">Digest</th>
            <th className="font-normal py-1.5 pr-4">Pushed</th>
            <th className="font-normal py-1.5 pr-4">Last pulled</th>
            <th className="font-normal py-1.5 pr-4 text-right">Size</th>
            <th className="font-normal py-1.5">Scan findings</th>
          </tr>
        </thead>
        <tbody>
          {images.map((img) => {
            const counts = SEVERITIES.filter((s) => (img.finding_counts[s] ?? 0) > 0);
            return (
              <tr key={img.digest} className="border-b border-border/40 align-top">
                <td className="py-1.5 pr-4">
                  {img.tags.length ? (
                    <div className="flex flex-wrap gap-1">
                      {img.tags.map((t) => (
                        <span key={t} className="font-mono px-1.5 rounded bg-surfaceRaised text-text-primary">
                          {t}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-pending">untagged</span>
                  )}
                </td>
                <td className="py-1.5 pr-4 font-mono text-text-dim" title={img.digest}>
                  {img.digest.replace("sha256:", "").slice(0, 12)}
                </td>
                <td className="py-1.5 pr-4 text-text-secondary whitespace-nowrap">{fmtDate(img.pushed_at)}</td>
                <td className="py-1.5 pr-4 text-text-secondary whitespace-nowrap">{img.last_pulled_at ? fmtDate(img.last_pulled_at) : <span className="text-text-dim">never</span>}</td>
                <td className="py-1.5 pr-4 text-right text-text-secondary whitespace-nowrap">{fmtBytes(img.size_bytes)}</td>
                <td className="py-1.5">
                  {counts.length ? (
                    <div className="flex flex-wrap gap-1">
                      {counts.map((s) => (
                        <span key={s} className={`px-1.5 rounded border ${SEVERITY_STYLE[s]}`}>
                          {img.finding_counts[s]} {s.toLowerCase()}
                        </span>
                      ))}
                    </div>
                  ) : (
                    <span className="text-text-dim">{img.scan_status === "COMPLETE" ? "none" : img.scan_status?.toLowerCase().replace("_", " ") ?? "not scanned"}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
