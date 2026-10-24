"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { EksCluster, EksNodegroup, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { useSearch } from "@/lib/search-context";

function statusClass(status: string) {
  if (status === "ACTIVE") return "text-running";
  if (["CREATING", "UPDATING", "DELETING"].includes(status)) return "text-pending";
  if (["FAILED", "DEGRADED", "CREATE_FAILED", "DELETE_FAILED"].includes(status)) return "text-error";
  return "text-text-dim";
}

export default function EksPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const { requestFocus } = useSearch();
  const router = useRouter();
  const [clusters, setClusters] = useState<EksCluster[]>([]);
  const [nodegroups, setNodegroups] = useState<EksNodegroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, n] = await Promise.all([api.listAllEksClusters(), api.listAllEksNodegroups()]);
      setClusters(c);
      setNodegroups(n);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load EKS data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const inScope = <T extends { account_id: number }>(rows: T[]) =>
    selectedAccountId === "all" ? rows : rows.filter((r) => r.account_id === selectedAccountId);
  const failures = inScope(clusters).filter((c) => c.cluster_name === "ERROR");
  const visibleClusters = inScope(clusters).filter((c) => c.cluster_name !== "ERROR");
  const visibleNodegroups = inScope(nodegroups).filter((n) => n.nodegroup_name !== "ERROR");

  function showInConnections(c: EksCluster) {
    requestFocus(`${c.account_id}|${c.region}|eks:${c.cluster_name}`, "/connections");
    router.push("/connections");
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">EKS</h2>
          <p className="text-xs text-text-dim mt-0.5">
            {visibleClusters.length} cluster{visibleClusters.length === 1 ? "" : "s"} · {visibleNodegroups.length} node group
            {visibleNodegroups.length === 1 ? "" : "s"} · read-only
          </p>
        </div>
        <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
          Refresh
        </button>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}
      {failures.length > 0 && (
        <details className="mb-4 text-xs text-text-dim">
          <summary className="cursor-pointer text-pending">
            Couldn&apos;t read EKS in {failures.length} account/region{failures.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 space-y-1">
            {failures.map((f) => (
              <li key={`${f.account_id}-${f.region}`} className="font-mono break-all">
                {f.account_name} · {f.region}: {f.arn}
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading EKS clusters and node groups…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its EKS clusters here.</p>
      ) : visibleClusters.length === 0 ? (
        <p className="text-sm text-text-secondary">No EKS clusters found.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-dim">Clusters</h3>
            <ExportButton
              name="EKS clusters"
              rows={visibleClusters}
              columns={[
                { header: "Cluster", value: (c) => c.cluster_name },
                { header: "Region", value: (c) => c.region },
                { header: "Status", value: (c) => c.status },
                { header: "Version", value: (c) => c.version },
                { header: "Platform version", value: (c) => c.platform_version },
                { header: "Public API endpoint", value: (c) => c.endpoint_public_access },
                { header: "Endpoint", value: (c) => c.endpoint },
                { header: "VPC", value: (c) => c.vpc_id },
                { header: "Cluster security group", value: (c) => c.cluster_security_group_id },
                { header: "Node groups", value: (c) => c.nodegroup_names },
                { header: "Created", value: (c) => c.created_at },
              ]}
            />
          </div>
          <table className="w-full text-sm mb-8">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Cluster</th>
                <th className="font-normal py-2 pr-4">Account · Region</th>
                <th className="font-normal py-2 pr-4">Version</th>
                <th className="font-normal py-2 pr-4">API endpoint</th>
                <th className="font-normal py-2 pr-4">Network</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibleClusters.map((c) => {
                const key = `${c.account_id}-${c.region}-${c.cluster_name}`;
                return (
                  <tr key={key} data-search-key={key} className="border-b border-border/60 align-top">
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary">{c.cluster_name}</div>
                      <div className={`text-xs ${statusClass(c.status)}`}>{c.status}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {c.account_name}
                      <div className="text-xs text-text-dim font-mono">{c.region}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {c.version ?? "—"}
                      <div className="text-xs text-text-dim">{c.platform_version}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-xs">
                      <span className={c.endpoint_public_access ? "text-pending" : "text-text-secondary"}>
                        {c.endpoint_public_access ? "Public" : "Private only"}
                      </span>
                    </td>
                    <td className="py-2.5 pr-4 text-xs font-mono text-text-secondary">
                      {c.vpc_id ?? "—"}
                      {c.cluster_security_group_id && <div className="text-text-dim">{c.cluster_security_group_id}</div>}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap">
                      {hasPermission("topology.view") && (
                        <button
                          onClick={() => showInConnections(c)}
                          className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal"
                        >
                          Connections →
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-dim">Node groups</h3>
            <ExportButton
              name="EKS node groups"
              rows={visibleNodegroups}
              columns={[
                { header: "Node group", value: (n) => n.nodegroup_name },
                { header: "Cluster", value: (n) => n.cluster_name },
                { header: "Region", value: (n) => n.region },
                { header: "Status", value: (n) => n.status },
                { header: "Version", value: (n) => n.version },
                { header: "Instance types", value: (n) => n.instance_types },
                { header: "Capacity type", value: (n) => n.capacity_type },
                { header: "AMI type", value: (n) => n.ami_type },
                { header: "Min", value: (n) => n.min_size },
                { header: "Desired", value: (n) => n.desired_size },
                { header: "Max", value: (n) => n.max_size },
                { header: "Auto Scaling groups", value: (n) => n.asg_names },
              ]}
            />
          </div>
          {visibleNodegroups.length === 0 ? (
            <p className="text-sm text-text-secondary">No managed node groups (clusters may use Fargate or self-managed nodes).</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className="font-normal py-2 pr-4">Node group</th>
                  <th className="font-normal py-2 pr-4">Cluster</th>
                  <th className="font-normal py-2 pr-4">Instance types</th>
                  <th className="font-normal py-2 pr-4 text-right">Desired (min–max)</th>
                  <th className="font-normal py-2">Version</th>
                </tr>
              </thead>
              <tbody>
                {visibleNodegroups.map((n) => {
                  const key = `${n.account_id}-${n.region}-${n.cluster_name}-${n.nodegroup_name}`;
                  return (
                    <tr key={key} data-search-key={key} className="border-b border-border/60">
                      <td className="py-2.5 pr-4">
                        <div className="text-text-primary">{n.nodegroup_name}</div>
                        <div className={`text-xs ${statusClass(n.status)}`}>{n.status}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-text-secondary">
                        {n.cluster_name}
                        <div className="text-xs text-text-dim">{n.account_name} · {n.region}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-mono text-text-secondary">
                        {n.instance_types.join(", ") || "—"}
                        <div className="font-sans text-text-dim">{[n.capacity_type, n.ami_type].filter(Boolean).join(" · ")}</div>
                      </td>
                      <td className="py-2.5 pr-4 text-right text-text-secondary">
                        {n.desired_size} <span className="text-text-dim">({n.min_size}–{n.max_size})</span>
                      </td>
                      <td className="py-2.5 text-text-secondary">{n.version ?? "—"}</td>
                    </tr>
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
