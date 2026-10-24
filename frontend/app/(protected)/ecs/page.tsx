"use client";

import { useEffect, useState, useCallback } from "react";
import { useRouter } from "next/navigation";
import { EcsCluster, EcsService, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { useSearch } from "@/lib/search-context";

// arn:aws:elasticloadbalancing:…:targetgroup/web-tg/abc123 -> web-tg
const tgName = (arn: string) => arn.split(":targetgroup/")[1]?.split("/")[0] ?? arn;

function rolloutClass(state: string | null) {
  if (state === "FAILED") return "text-error";
  if (state === "IN_PROGRESS") return "text-pending";
  return "text-text-dim";
}

export default function EcsPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const { requestFocus } = useSearch();
  const router = useRouter();
  const [clusters, setClusters] = useState<EcsCluster[]>([]);
  const [services, setServices] = useState<EcsService[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [c, s] = await Promise.all([api.listAllEcsClusters(), api.listAllEcsServices()]);
      setClusters(c);
      setServices(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load ECS data.");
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
  const visibleServices = inScope(services).filter((s) => s.service_name !== "ERROR");

  function showInConnections(s: EcsService) {
    requestFocus(`${s.account_id}|${s.region}|ecs:${s.service_arn}`, "/connections");
    router.push("/connections");
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">ECS</h2>
          <p className="text-xs text-text-dim mt-0.5">
            {visibleClusters.length} cluster{visibleClusters.length === 1 ? "" : "s"} · {visibleServices.length} service
            {visibleServices.length === 1 ? "" : "s"} · read-only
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
            Couldn&apos;t read ECS in {failures.length} account/region{failures.length === 1 ? "" : "s"}
          </summary>
          <ul className="mt-2 space-y-1">
            {failures.map((f) => (
              <li key={`${f.account_id}-${f.region}`} className="font-mono break-all">
                {f.account_name} · {f.region}: {f.cluster_arn}
              </li>
            ))}
          </ul>
        </details>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading ECS clusters and services…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its ECS clusters here.</p>
      ) : visibleClusters.length === 0 ? (
        <p className="text-sm text-text-secondary">No ECS clusters found.</p>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-dim">Clusters</h3>
            <ExportButton
              name="ECS clusters"
              rows={visibleClusters}
              columns={[
                { header: "Cluster", value: (c) => c.cluster_name },
                { header: "Region", value: (c) => c.region },
                { header: "Status", value: (c) => c.status },
                { header: "Active services", value: (c) => c.active_services },
                { header: "Running tasks", value: (c) => c.running_tasks },
                { header: "Pending tasks", value: (c) => c.pending_tasks },
                { header: "Container instances", value: (c) => c.container_instances },
                { header: "Capacity providers", value: (c) => c.capacity_providers },
                { header: "ARN", value: (c) => c.cluster_arn },
              ]}
            />
          </div>
          <table className="w-full text-sm mb-8">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Cluster</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4 text-right">Services</th>
                <th className="font-normal py-2 pr-4 text-right">Running tasks</th>
                <th className="font-normal py-2 pr-4 text-right">Container instances</th>
                <th className="font-normal py-2">Capacity</th>
              </tr>
            </thead>
            <tbody>
              {visibleClusters.map((c) => {
                const key = `${c.account_id}-${c.region}-${c.cluster_name}`;
                return (
                  <tr key={key} data-search-key={key} className="border-b border-border/60">
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary">{c.cluster_name}</div>
                      <div className={`text-xs ${c.status === "ACTIVE" ? "text-running" : "text-text-dim"}`}>{c.status}</div>
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">{c.account_name}</td>
                    <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{c.region}</td>
                    <td className="py-2.5 pr-4 text-right text-text-secondary">{c.active_services}</td>
                    <td className="py-2.5 pr-4 text-right text-text-secondary">
                      {c.running_tasks}
                      {c.pending_tasks > 0 && <span className="text-pending"> +{c.pending_tasks} pending</span>}
                    </td>
                    <td className="py-2.5 pr-4 text-right text-text-secondary">{c.container_instances}</td>
                    <td className="py-2.5 text-xs text-text-dim">{c.capacity_providers.join(", ") || "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>

          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <h3 className="text-xs font-medium uppercase tracking-wider text-text-dim">Services</h3>
            <ExportButton
              name="ECS services"
              rows={visibleServices}
              columns={[
                { header: "Service", value: (s) => s.service_name },
                { header: "Cluster", value: (s) => s.cluster_name },
                { header: "Region", value: (s) => s.region },
                { header: "Status", value: (s) => s.status },
                { header: "Desired", value: (s) => s.desired_count },
                { header: "Running", value: (s) => s.running_count },
                { header: "Pending", value: (s) => s.pending_count },
                { header: "Launch type", value: (s) => s.launch_type },
                { header: "Task definition", value: (s) => s.task_definition },
                { header: "Rollout", value: (s) => s.rollout_state },
                { header: "Target groups", value: (s) => s.target_group_arns },
                { header: "Security groups", value: (s) => s.security_group_ids },
                { header: "Subnets", value: (s) => s.subnet_ids },
                { header: "Created", value: (s) => s.created_at },
              ]}
            />
          </div>
          {visibleServices.length === 0 ? (
            <p className="text-sm text-text-secondary">No services in these clusters.</p>
          ) : (
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className="font-normal py-2 pr-4">Service</th>
                  <th className="font-normal py-2 pr-4">Cluster</th>
                  <th className="font-normal py-2 pr-4">Account · Region</th>
                  <th className="font-normal py-2 pr-4 text-right">Tasks</th>
                  <th className="font-normal py-2 pr-4">Task definition</th>
                  <th className="font-normal py-2 pr-4">Target groups</th>
                  <th className="font-normal py-2"></th>
                </tr>
              </thead>
              <tbody>
                {visibleServices.map((s) => {
                  const key = `${s.account_id}-${s.region}-${s.service_arn}`;
                  const degraded = s.running_count < s.desired_count;
                  return (
                    <tr key={key} data-search-key={key} className="border-b border-border/60 align-top">
                      <td className="py-2.5 pr-4">
                        <div className="text-text-primary">{s.service_name}</div>
                        <div className="text-xs text-text-dim">
                          {s.launch_type ?? "—"}
                          {s.rollout_state && <span className={rolloutClass(s.rollout_state)}> · {s.rollout_state.toLowerCase().replace("_", " ")}</span>}
                        </div>
                      </td>
                      <td className="py-2.5 pr-4 text-text-secondary">{s.cluster_name}</td>
                      <td className="py-2.5 pr-4 text-text-secondary">
                        {s.account_name}
                        <div className="text-xs text-text-dim font-mono">{s.region}</div>
                      </td>
                      <td className={`py-2.5 pr-4 text-right ${degraded ? "text-pending" : "text-text-secondary"}`}>
                        {s.running_count}/{s.desired_count}
                        {s.pending_count > 0 && <div className="text-xs text-text-dim">{s.pending_count} pending</div>}
                      </td>
                      <td className="py-2.5 pr-4 text-xs font-mono text-text-secondary">{s.task_definition ?? "—"}</td>
                      <td className="py-2.5 pr-4 text-xs font-mono text-text-secondary">
                        {s.target_group_arns.length ? s.target_group_arns.map(tgName).join(", ") : <span className="text-text-dim font-sans">none</span>}
                      </td>
                      <td className="py-2.5 text-right whitespace-nowrap">
                        {hasPermission("topology.view") && (
                          <button
                            onClick={() => showInConnections(s)}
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
          )}
        </>
      )}
    </div>
  );
}
