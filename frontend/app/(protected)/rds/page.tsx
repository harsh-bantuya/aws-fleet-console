"use client";

import { useEffect, useState, useCallback } from "react";
import { RdsInstance, RdsCluster, RdsSnapshot, ResourceBilling, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { useBillSelection, BillItem } from "@/lib/bill-selection-context";
import { actualCostFor, resourceBillingRowFor } from "@/lib/resource-billing";
import CostNotice from "@/components/CostNotice";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];
const ENGINES = ["mysql", "postgres", "mariadb", "sqlserver-ex", "oracle-se2"];

const emptyCreateForm = {
  db_instance_identifier: "",
  engine: ENGINES[0],
  engine_version: "",
  instance_class: "db.t3.micro",
  allocated_storage: 20,
  master_username: "admin",
  master_password: "",
  db_name: "",
  multi_az: false,
  publicly_accessible: false,
  vpc_security_group_ids: "",
};

export default function RdsPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission("rds.create");
  const canModify = hasPermission("rds.modify");
  const canStartStop = hasPermission("rds.start_stop");
  const canDelete = hasPermission("rds.delete");
  const { isSelected, toggle } = useBillSelection();
  const [instances, setInstances] = useState<RdsInstance[]>([]);
  const [clusters, setClusters] = useState<RdsCluster[]>([]);
  const [snapshots, setSnapshots] = useState<RdsSnapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, { instance_class: string; allocated_storage: number }>>({});
  const [resourceBilling, setResourceBilling] = useState<ResourceBilling[]>([]);
  const [refreshingActual, setRefreshingActual] = useState(false);

  const [showCreate, setShowCreate] = useState(false);
  const [createAccountId, setCreateAccountId] = useState<number | "">("");
  const [createRegion, setCreateRegion] = useState(REGIONS[0]);
  const [form, setForm] = useState(emptyCreateForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [replicaSource, setReplicaSource] = useState<RdsInstance | null>(null);
  const [replicaName, setReplicaName] = useState("");

  const [snapForm, setSnapForm] = useState({ db_instance_identifier: "", snapshot_id: "" });
  const [showSnapForm, setShowSnapForm] = useState(false);
  const [restoreTarget, setRestoreTarget] = useState<RdsSnapshot | null>(null);
  const [restoreName, setRestoreName] = useState("");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [i, c, s] = await Promise.all([api.listAllRdsInstances(), api.listAllRdsClusters(), api.listAllRdsSnapshots()]);
      setInstances(i);
      setClusters(c);
      setSnapshots(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load RDS resources.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadResourceBilling = useCallback(async () => {
    try {
      setResourceBilling((await api.resourceBillingSummary()).filter((r) => r.service === "RDS"));
    } catch {
      // cache-only endpoint; ignore failures here, actual-cost column just falls back to the estimate
    }
  }, []);

  useEffect(() => {
    load();
    loadResourceBilling();
  }, [load, loadResourceBilling]);

  async function handleRefreshActual() {
    if (selectedAccountId === "all") return;
    if (
      !confirm(
        "Fetch real per-instance costs from AWS Cost Explorer for this account? This calls a billed API (~$0.01) and only works if you've enabled resource-level data in this account's Billing console preferences. Shows the last 14 days only."
      )
    )
      return;
    setRefreshingActual(true);
    try {
      const row = await api.refreshResourceBilling(selectedAccountId, "rds");
      setResourceBilling((prev) => [...prev.filter((r) => !(r.account_id === row.account_id && r.service === "RDS")), row]);
      if (!row.available) alert(row.note ?? "Resource-level data isn't available for this account yet.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't refresh actual costs.");
    } finally {
      setRefreshingActual(false);
    }
  }

  const actualCostRow =
    selectedAccountId === "all" ? null : resourceBillingRowFor(resourceBilling, selectedAccountId, "RDS");

  const visibleInstances =
    selectedAccountId === "all" ? instances : instances.filter((i) => i.account_id === selectedAccountId);
  const visibleClusters = selectedAccountId === "all" ? clusters : clusters.filter((c) => c.account_id === selectedAccountId);
  const visibleSnapshots =
    selectedAccountId === "all" ? snapshots : snapshots.filter((s) => s.account_id === selectedAccountId);

  function rowKey(i: RdsInstance) {
    return `rds-${i.account_id}-${i.region}-${i.db_instance_identifier}`;
  }

  function toBillItem(i: RdsInstance): BillItem {
    return {
      key: rowKey(i),
      kind: "RDS",
      identifier: i.db_instance_identifier,
      accountName: i.account_name,
      region: i.region,
      hourlyCost: i.estimated_hourly_cost,
      monthlyCost: i.estimated_monthly_cost,
    };
  }

  function editValues(i: RdsInstance) {
    return edits[rowKey(i)] ?? { instance_class: i.instance_class, allocated_storage: i.allocated_storage ?? 0 };
  }

  async function saveModify(i: RdsInstance) {
    const v = editValues(i);
    const patch: Partial<{ instance_class: string; allocated_storage: number }> = {};
    if (v.instance_class !== i.instance_class) patch.instance_class = v.instance_class;
    if (v.allocated_storage !== i.allocated_storage) patch.allocated_storage = v.allocated_storage;
    if (Object.keys(patch).length === 0) return;
    if (!confirm("Modify this DB instance? Changing class or storage may trigger downtime and always bills the new size.")) return;
    await api.modifyRdsInstance(i.account_id, i.region, i.db_instance_identifier, { ...patch, apply_immediately: true });
    load();
  }

  async function handleStart(i: RdsInstance) {
    await api.startRdsInstance(i.account_id, i.region, i.db_instance_identifier);
    load();
  }
  async function handleStop(i: RdsInstance) {
    await api.stopRdsInstance(i.account_id, i.region, i.db_instance_identifier);
    load();
  }
  async function handleReboot(i: RdsInstance) {
    if (!confirm(`Reboot "${i.db_instance_identifier}"? This causes a short outage.`)) return;
    await api.rebootRdsInstance(i.account_id, i.region, i.db_instance_identifier);
    load();
  }

  async function handleDelete(i: RdsInstance) {
    const skip = confirm(
      `Delete DB instance "${i.db_instance_identifier}"?\n\nOK = skip final snapshot (no backup kept)\nCancel = you'll be asked for a final snapshot name instead`
    );
    if (skip) {
      await api.deleteRdsInstance(i.account_id, i.region, i.db_instance_identifier, { skip_final_snapshot: true });
    } else {
      const snapName = window.prompt("Final snapshot name (required to proceed without skipping):");
      if (!snapName) return;
      await api.deleteRdsInstance(i.account_id, i.region, i.db_instance_identifier, {
        skip_final_snapshot: false,
        final_snapshot_identifier: snapName,
      });
    }
    load();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (createAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createRdsInstance(createAccountId, createRegion, {
        ...form,
        engine_version: form.engine_version || undefined,
        db_name: form.db_name || undefined,
        vpc_security_group_ids: form.vpc_security_group_ids.split(",").map((v) => v.trim()).filter(Boolean),
      });
      setShowCreate(false);
      setForm(emptyCreateForm);
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the DB instance.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateReplica(e: React.FormEvent) {
    e.preventDefault();
    if (!replicaSource || !replicaName.trim()) return;
    try {
      await api.createRdsReadReplica(replicaSource.account_id, replicaSource.region, replicaSource.db_instance_identifier, {
        replica_identifier: replicaName.trim(),
      });
      setReplicaSource(null);
      setReplicaName("");
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't create the read replica.");
    }
  }

  async function handlePromote(i: RdsInstance) {
    if (!confirm(`Promote replica "${i.db_instance_identifier}" to a standalone primary? This cannot be undone.`)) return;
    await api.promoteRdsReadReplica(i.account_id, i.region, i.db_instance_identifier);
    load();
  }

  async function handleCreateSnapshot(e: React.FormEvent) {
    e.preventDefault();
    if (createAccountId === "") return;
    try {
      await api.createRdsSnapshot(createAccountId, createRegion, snapForm);
      setShowSnapForm(false);
      setSnapForm({ db_instance_identifier: "", snapshot_id: "" });
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't create the snapshot.");
    }
  }

  async function handleDeleteSnapshot(s: RdsSnapshot) {
    if (!confirm(`Delete snapshot ${s.snapshot_id}? This cannot be undone.`)) return;
    await api.deleteRdsSnapshot(s.account_id, s.region, s.snapshot_id);
    load();
  }

  async function handleRestore(e: React.FormEvent) {
    e.preventDefault();
    if (!restoreTarget || !restoreName.trim()) return;
    try {
      await api.restoreRdsSnapshot(restoreTarget.account_id, restoreTarget.region, restoreTarget.snapshot_id, {
        new_db_instance_identifier: restoreName.trim(),
      });
      setRestoreTarget(null);
      setRestoreName("");
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't restore the snapshot.");
    }
  }

  return (
    <div className="space-y-10">
      {error && <p className="text-sm text-error">{error}</p>}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-medium text-text-primary">RDS Instances</h2>
            <p className="text-xs text-text-dim mt-0.5">
              {visibleInstances.length} instances
              {actualCostRow && (
                <>
                  {" · "}
                  actual costs {actualCostRow.available ? "available" : "unavailable"} as of{" "}
                  {new Date(actualCostRow.fetched_at).toLocaleString()}
                </>
              )}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ExportButton
              name="RDS instances"
              rows={visibleInstances.filter((i) => i.db_instance_identifier !== "ERROR")}
              columns={[
                { header: "Identifier", value: (i) => i.db_instance_identifier },
                { header: "Region", value: (i) => i.region },
                { header: "Engine", value: (i) => i.engine },
                { header: "Engine version", value: (i) => i.engine_version },
                { header: "Class", value: (i) => i.instance_class },
                { header: "Status", value: (i) => i.status },
                { header: "Storage (GiB)", value: (i) => i.allocated_storage },
                { header: "Multi-AZ", value: (i) => i.multi_az },
                { header: "Publicly accessible", value: (i) => i.publicly_accessible },
                { header: "Endpoint", value: (i) => i.endpoint_address },
                { header: "Port", value: (i) => i.endpoint_port },
                { header: "Read replica of", value: (i) => i.source_db_instance_identifier },
                { header: "Est. hourly (USD)", value: (i) => i.estimated_hourly_cost },
                { header: "Est. monthly (USD)", value: (i) => i.estimated_monthly_cost },
              ]}
            />
            <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
              Refresh
            </button>
            {hasPermission("billing.refresh") && (
              <button
                disabled={selectedAccountId === "all" || refreshingActual}
                onClick={handleRefreshActual}
                title={selectedAccountId === "all" ? "Select a single account to fetch its actual per-instance costs" : undefined}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
              >
                {refreshingActual ? "Refreshing…" : "Refresh actual costs (calls AWS)"}
              </button>
            )}
            {canCreate && (
              <button
                onClick={() => setShowCreate((s) => !s)}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {showCreate ? "Cancel" : "Create instance"}
              </button>
            )}
          </div>
        </div>

        {showCreate && (
          <form onSubmit={handleCreate} className="mb-6 border border-border rounded p-4 space-y-2 max-w-xl">
            <CostNotice>Creating a DB instance bills compute and storage immediately</CostNotice>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                required
                value={createAccountId}
                onChange={(e) => setCreateAccountId(Number(e.target.value))}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              >
                <option value="">Account…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={createRegion}
                onChange={(e) => setCreateRegion(e.target.value)}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              >
                {REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <input
              required
              placeholder="DB instance identifier"
              value={form.db_instance_identifier}
              onChange={(e) => setForm({ ...form, db_instance_identifier: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                value={form.engine}
                onChange={(e) => setForm({ ...form, engine: e.target.value })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              >
                {ENGINES.map((e) => (
                  <option key={e} value={e}>
                    {e}
                  </option>
                ))}
              </select>
              <input
                placeholder="Engine version (optional)"
                value={form.engine_version}
                onChange={(e) => setForm({ ...form, engine_version: e.target.value })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                required
                placeholder="Instance class (e.g. db.t3.micro)"
                value={form.instance_class}
                onChange={(e) => setForm({ ...form, instance_class: e.target.value })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
              />
              <input
                required
                type="number"
                min={20}
                placeholder="Storage (GiB)"
                value={form.allocated_storage}
                onChange={(e) => setForm({ ...form, allocated_storage: Number(e.target.value) })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              />
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <input
                required
                placeholder="Master username"
                value={form.master_username}
                onChange={(e) => setForm({ ...form, master_username: e.target.value })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
              />
              <input
                required
                type="password"
                placeholder="Master password"
                value={form.master_password}
                onChange={(e) => setForm({ ...form, master_password: e.target.value })}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
              />
            </div>
            <input
              placeholder="Initial database name (optional)"
              value={form.db_name}
              onChange={(e) => setForm({ ...form, db_name: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <input
              placeholder="VPC security group IDs (comma-separated, optional)"
              value={form.vpc_security_group_ids}
              onChange={(e) => setForm({ ...form, vpc_security_group_ids: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <div className="flex gap-4 text-xs text-text-secondary pt-1">
              <label className="flex items-center gap-1.5">
                <input type="checkbox" checked={form.multi_az} onChange={(e) => setForm({ ...form, multi_az: e.target.checked })} />
                Multi-AZ
              </label>
              <label className="flex items-center gap-1.5">
                <input
                  type="checkbox"
                  checked={form.publicly_accessible}
                  onChange={(e) => setForm({ ...form, publicly_accessible: e.target.checked })}
                />
                Publicly accessible
              </label>
            </div>
            {formError && <p className="text-xs text-error">{formError}</p>}
            <button
              type="submit"
              disabled={submitting || createAccountId === ""}
              className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
            >
              {submitting ? "Creating…" : "Create"}
            </button>
          </form>
        )}

        {replicaSource && (
          <form onSubmit={handleCreateReplica} className="mb-6 border border-border rounded p-4 space-y-2 max-w-md">
            <CostNotice>Creating a read replica launches a new billable DB instance</CostNotice>
            <p className="text-xs text-text-dim">
              Replica of <span className="font-mono text-text-secondary">{replicaSource.db_instance_identifier}</span>
            </p>
            <input
              required
              autoFocus
              placeholder="Replica identifier"
              value={replicaName}
              onChange={(e) => setReplicaName(e.target.value)}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium">
                Create replica
              </button>
              <button
                type="button"
                onClick={() => setReplicaSource(null)}
                className="text-sm py-1.5 px-4 rounded border border-border text-text-secondary"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-text-dim">Loading RDS instances…</p>
        ) : visibleInstances.length === 0 ? (
          <p className="text-sm text-text-secondary">No RDS instances found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-2 w-8"></th>
                <th className="font-normal py-2 pr-4">Identifier</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4">Engine</th>
                <th className="font-normal py-2 pr-4">Class</th>
                <th className="font-normal py-2 pr-4">Storage (GiB)</th>
                <th className="font-normal py-2 pr-4">Status</th>
                <th className="font-normal py-2 pr-4">Endpoint</th>
                <th className="font-normal py-2 pr-4">Billing (est.)</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibleInstances.map((i) => {
                const v = editValues(i);
                return (
                  <tr key={rowKey(i)} data-search-key={rowKey(i)} className="border-b border-border/60 align-top">
                    <td className="py-2.5 pr-2">
                      <input
                        type="checkbox"
                        checked={isSelected(rowKey(i))}
                        onChange={() => toggle(toBillItem(i))}
                        className="align-middle"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <div className="text-text-primary font-mono">{i.db_instance_identifier}</div>
                      {i.is_replica && (
                        <div className="text-xs text-text-dim">replica of {i.source_db_instance_identifier}</div>
                      )}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">{i.account_name}</td>
                    <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{i.region}</td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {i.engine}
                      {i.engine_version ? ` ${i.engine_version}` : ""}
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        value={v.instance_class}
                        onChange={(e) => setEdits({ ...edits, [rowKey(i)]: { ...v, instance_class: e.target.value } })}
                        className="w-28 text-sm bg-bg border border-border rounded px-1.5 py-1 text-text-primary font-mono"
                      />
                    </td>
                    <td className="py-2.5 pr-4">
                      <input
                        type="number"
                        value={v.allocated_storage}
                        onChange={(e) =>
                          setEdits({ ...edits, [rowKey(i)]: { ...v, allocated_storage: Number(e.target.value) } })
                        }
                        className="w-20 text-sm bg-bg border border-border rounded px-1.5 py-1 text-text-primary"
                      />
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary">
                      {i.status}
                      {i.multi_az ? " · Multi-AZ" : ""}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">
                      {i.endpoint_address ? `${i.endpoint_address}:${i.endpoint_port}` : "—"}
                    </td>
                    <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">
                      {(() => {
                        const actual = actualCostFor(resourceBilling, i.account_id, "RDS", i.db_instance_identifier);
                        return (
                          <>
                            {actual !== null && <div className="text-text-primary">${actual.toFixed(2)} actual (14d)</div>}
                            <div>
                              ${i.estimated_hourly_cost.toFixed(4)}/hr · ${i.estimated_monthly_cost.toFixed(2)}/mo est.
                            </div>
                          </>
                        );
                      })()}
                    </td>
                    <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                      {canModify && (
                        <button onClick={() => saveModify(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal">
                          Save
                        </button>
                      )}
                      {canStartStop && (i.status === "stopped" ? (
                        <button onClick={() => handleStart(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-running hover:text-running">
                          Start
                        </button>
                      ) : (
                        <button onClick={() => handleStop(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error">
                          Stop
                        </button>
                      ))}
                      {canStartStop && (
                        <button onClick={() => handleReboot(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-pending hover:text-pending">
                          Reboot
                        </button>
                      )}
                      {i.is_replica
                        ? canModify && (
                            <button onClick={() => handlePromote(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal">
                              Promote
                            </button>
                          )
                        : canCreate && (
                            <button onClick={() => setReplicaSource(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal">
                              Replica
                            </button>
                          )}
                      {canDelete && (
                        <button onClick={() => handleDelete(i)} className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error">
                          Delete
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-medium text-text-primary mb-1">Clusters (Aurora)</h2>
            <p className="text-xs text-text-dim">{visibleClusters.length} clusters — read-only for now; manage member instances above.</p>
          </div>
          <ExportButton
            name="RDS clusters"
            rows={visibleClusters.filter((c) => c.cluster_identifier !== "ERROR")}
            columns={[
              { header: "Cluster", value: (c) => c.cluster_identifier },
              { header: "Region", value: (c) => c.region },
              { header: "Engine", value: (c) => c.engine },
              { header: "Status", value: (c) => c.status },
              { header: "Members", value: (c) => c.member_identifiers },
            ]}
          />
        </div>
        {visibleClusters.length === 0 ? (
          <p className="text-sm text-text-secondary">No Aurora clusters found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Cluster</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4">Engine</th>
                <th className="font-normal py-2 pr-4">Status</th>
                <th className="font-normal py-2">Members</th>
              </tr>
            </thead>
            <tbody>
              {visibleClusters.map((c) => (
                <tr key={`${c.account_id}-${c.region}-${c.cluster_identifier}`} data-search-key={`${c.account_id}-${c.region}-${c.cluster_identifier}`} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-primary font-mono">{c.cluster_identifier}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{c.account_name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{c.region}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{c.engine}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{c.status}</td>
                  <td className="py-2.5 text-text-secondary font-mono text-xs">{c.member_identifiers.join(", ") || "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-medium text-text-primary">Snapshots</h2>
            <p className="text-xs text-text-dim mt-0.5">{visibleSnapshots.length} snapshots</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <ExportButton
              name="RDS snapshots"
              rows={visibleSnapshots.filter((s) => s.snapshot_id !== "ERROR")}
              columns={[
                { header: "Snapshot ID", value: (s) => s.snapshot_id },
                { header: "DB instance", value: (s) => s.db_instance_identifier },
                { header: "Region", value: (s) => s.region },
                { header: "Type", value: (s) => s.snapshot_type },
                { header: "Engine", value: (s) => s.engine },
                { header: "Status", value: (s) => s.status },
                { header: "Storage (GiB)", value: (s) => s.allocated_storage },
                { header: "Created", value: (s) => s.created_at },
              ]}
            />
            <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
              Refresh
            </button>
            {canCreate && (
              <button
                onClick={() => setShowSnapForm((s) => !s)}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {showSnapForm ? "Cancel" : "Create snapshot"}
              </button>
            )}
          </div>
        </div>

        {showSnapForm && (
          <form onSubmit={handleCreateSnapshot} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
            <CostNotice>Creating a snapshot bills storage</CostNotice>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <select
                required
                value={createAccountId}
                onChange={(e) => setCreateAccountId(Number(e.target.value))}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              >
                <option value="">Account…</option>
                {accounts.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
              <select
                value={createRegion}
                onChange={(e) => setCreateRegion(e.target.value)}
                className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              >
                {REGIONS.map((r) => (
                  <option key={r} value={r}>
                    {r}
                  </option>
                ))}
              </select>
            </div>
            <input
              required
              placeholder="Source DB instance identifier"
              value={snapForm.db_instance_identifier}
              onChange={(e) => setSnapForm({ ...snapForm, db_instance_identifier: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <input
              required
              placeholder="Snapshot identifier"
              value={snapForm.snapshot_id}
              onChange={(e) => setSnapForm({ ...snapForm, snapshot_id: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <button
              type="submit"
              disabled={createAccountId === ""}
              className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
            >
              Create
            </button>
          </form>
        )}

        {restoreTarget && (
          <form onSubmit={handleRestore} className="mb-6 border border-border rounded p-4 space-y-2 max-w-md">
            <CostNotice>Restoring launches a brand new billable DB instance</CostNotice>
            <p className="text-xs text-text-dim">
              Restoring <span className="font-mono text-text-secondary">{restoreTarget.snapshot_id}</span>
            </p>
            <input
              required
              autoFocus
              placeholder="New DB instance identifier"
              value={restoreName}
              onChange={(e) => setRestoreName(e.target.value)}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <div className="flex flex-wrap gap-2">
              <button type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium">
                Restore
              </button>
              <button
                type="button"
                onClick={() => setRestoreTarget(null)}
                className="text-sm py-1.5 px-4 rounded border border-border text-text-secondary"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {visibleSnapshots.length === 0 ? (
          <p className="text-sm text-text-secondary">No RDS snapshots found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Snapshot</th>
                <th className="font-normal py-2 pr-4">Source instance</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4">Status</th>
                <th className="font-normal py-2 pr-4">Type</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibleSnapshots.map((s) => (
                <tr key={`${s.account_id}-${s.region}-${s.snapshot_id}`} data-search-key={`${s.account_id}-${s.region}-${s.snapshot_id}`} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.snapshot_id}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.db_instance_identifier}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{s.account_name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.region}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{s.status}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{s.snapshot_type ?? "—"}</td>
                  <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                    {canCreate && (
                      <button
                        onClick={() => setRestoreTarget(s)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal"
                      >
                        Restore
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={() => handleDeleteSnapshot(s)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                      >
                        Delete
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    </div>
  );
}
