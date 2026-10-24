"use client";

import { useEffect, useState, useCallback } from "react";
import { Ami, Snapshot, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import CostNotice from "@/components/CostNotice";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];

export default function AmiSnapshotsPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canCreateAmi = hasPermission("ami.create");
  const canDeleteAmi = hasPermission("ami.delete");
  const canCreateSnapshot = hasPermission("snapshots.create");
  const canDeleteSnapshot = hasPermission("snapshots.delete");
  const [amis, setAmis] = useState<Ami[]>([]);
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showAmiForm, setShowAmiForm] = useState(false);
  const [showSnapForm, setShowSnapForm] = useState(false);
  const [formAccountId, setFormAccountId] = useState<number | "">("");
  const [formRegion, setFormRegion] = useState(REGIONS[0]);
  const [amiForm, setAmiForm] = useState({ instance_id: "", name: "", description: "" });
  const [snapForm, setSnapForm] = useState({ volume_id: "", description: "" });
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [a, s] = await Promise.all([api.listAllAmis(), api.listAllSnapshots()]);
      setAmis(a);
      setSnapshots(s);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load AMIs or snapshots.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visibleAmis = selectedAccountId === "all" ? amis : amis.filter((a) => a.account_id === selectedAccountId);
  const visibleSnapshots =
    selectedAccountId === "all" ? snapshots : snapshots.filter((s) => s.account_id === selectedAccountId);

  async function handleCreateAmi(e: React.FormEvent) {
    e.preventDefault();
    if (formAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createAmi(formAccountId, formRegion, amiForm);
      setShowAmiForm(false);
      setAmiForm({ instance_id: "", name: "", description: "" });
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the AMI.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateSnapshot(e: React.FormEvent) {
    e.preventDefault();
    if (formAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createSnapshot(formAccountId, formRegion, snapForm);
      setShowSnapForm(false);
      setSnapForm({ volume_id: "", description: "" });
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the snapshot.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDeregister(a: Ami) {
    if (!confirm(`Deregister AMI "${a.name ?? a.image_id}"? This does not delete its underlying snapshots.`)) return;
    await api.deregisterAmi(a.account_id, a.region, a.image_id);
    load();
  }

  async function handleDeleteSnapshot(s: Snapshot) {
    if (!confirm(`Delete snapshot ${s.snapshot_id}? This cannot be undone.`)) return;
    await api.deleteSnapshot(s.account_id, s.region, s.snapshot_id);
    load();
  }

  function AccountRegionPicker() {
    return (
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
        <select
          required
          value={formAccountId}
          onChange={(e) => setFormAccountId(Number(e.target.value))}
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
          value={formRegion}
          onChange={(e) => setFormRegion(e.target.value)}
          className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
        >
          {REGIONS.map((r) => (
            <option key={r} value={r}>
              {r}
            </option>
          ))}
        </select>
      </div>
    );
  }

  return (
    <div className="space-y-10">
      {error && <p className="text-sm text-error">{error}</p>}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-medium text-text-primary">AMIs</h2>
            <p className="text-xs text-text-dim mt-0.5">{visibleAmis.length} images</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
              Refresh
            </button>
            <ExportButton
              name="AMIs"
              rows={visibleAmis.filter((a) => a.image_id !== "ERROR")}
              columns={[
                { header: "Name", value: (a) => a.name },
                { header: "Image ID", value: (a) => a.image_id },
                { header: "Region", value: (a) => a.region },
                { header: "State", value: (a) => a.state },
                { header: "Created", value: (a) => a.creation_date },
                { header: "Source instance", value: (a) => a.source_instance_id },
              ]}
            />
            {canCreateAmi && (
              <button
                onClick={() => {
                  setShowAmiForm((s) => !s);
                  setShowSnapForm(false);
                  setFormError(null);
                }}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {showAmiForm ? "Cancel" : "Create AMI"}
              </button>
            )}
          </div>
        </div>

        {showAmiForm && (
          <form onSubmit={handleCreateAmi} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
            <CostNotice>Creating an AMI creates snapshot(s) that bill storage</CostNotice>
            <AccountRegionPicker />
            <input
              required
              placeholder="Source instance ID (e.g. i-0abc123...)"
              value={amiForm.instance_id}
              onChange={(e) => setAmiForm({ ...amiForm, instance_id: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <input
              required
              placeholder="AMI name"
              value={amiForm.name}
              onChange={(e) => setAmiForm({ ...amiForm, name: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            <input
              placeholder="Description (optional)"
              value={amiForm.description}
              onChange={(e) => setAmiForm({ ...amiForm, description: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            {formError && <p className="text-xs text-error">{formError}</p>}
            <button
              type="submit"
              disabled={submitting || formAccountId === ""}
              className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
            >
              {submitting ? "Creating…" : "Create"}
            </button>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-text-dim">Loading AMIs…</p>
        ) : visibleAmis.length === 0 ? (
          <p className="text-sm text-text-secondary">No AMIs found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Name</th>
                <th className="font-normal py-2 pr-4">Image ID</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4">State</th>
                <th className="font-normal py-2 pr-4">Created</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibleAmis.map((a) => (
                <tr key={`${a.account_id}-${a.region}-${a.image_id}`} data-search-key={`${a.account_id}-${a.region}-${a.image_id}`} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-primary">{a.name ?? "—"}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{a.image_id}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{a.account_name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{a.region}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{a.state}</td>
                  <td className="py-2.5 pr-4 text-text-secondary text-xs">{a.creation_date ?? "—"}</td>
                  <td className="py-2.5 text-right">
                    {canDeleteAmi && (
                      <button
                        onClick={() => handleDeregister(a)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                      >
                        Deregister
                      </button>
                    )}
                  </td>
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
            <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
              Refresh
            </button>
            <ExportButton
              name="EBS snapshots"
              rows={visibleSnapshots.filter((s) => s.snapshot_id !== "ERROR")}
              columns={[
                { header: "Snapshot ID", value: (s) => s.snapshot_id },
                { header: "Volume ID", value: (s) => s.volume_id },
                { header: "Region", value: (s) => s.region },
                { header: "Size (GiB)", value: (s) => s.volume_size },
                { header: "State", value: (s) => s.state },
                { header: "Progress", value: (s) => s.progress },
                { header: "Started", value: (s) => s.start_time },
                { header: "Description", value: (s) => s.description },
              ]}
            />
            {canCreateSnapshot && (
              <button
                onClick={() => {
                  setShowSnapForm((s) => !s);
                  setShowAmiForm(false);
                  setFormError(null);
                }}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {showSnapForm ? "Cancel" : "Create snapshot"}
              </button>
            )}
          </div>
        </div>

        {showSnapForm && (
          <form onSubmit={handleCreateSnapshot} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
            <CostNotice>Creating a snapshot bills EBS storage</CostNotice>
            <AccountRegionPicker />
            <input
              required
              placeholder="Volume ID (e.g. vol-0abc123...)"
              value={snapForm.volume_id}
              onChange={(e) => setSnapForm({ ...snapForm, volume_id: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <input
              placeholder="Description (optional)"
              value={snapForm.description}
              onChange={(e) => setSnapForm({ ...snapForm, description: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            {formError && <p className="text-xs text-error">{formError}</p>}
            <button
              type="submit"
              disabled={submitting || formAccountId === ""}
              className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
            >
              {submitting ? "Creating…" : "Create"}
            </button>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-text-dim">Loading snapshots…</p>
        ) : visibleSnapshots.length === 0 ? (
          <p className="text-sm text-text-secondary">No snapshots found.</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Snapshot</th>
                <th className="font-normal py-2 pr-4">Volume</th>
                <th className="font-normal py-2 pr-4">Account</th>
                <th className="font-normal py-2 pr-4">Region</th>
                <th className="font-normal py-2 pr-4">State</th>
                <th className="font-normal py-2 pr-4">Size (GiB)</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {visibleSnapshots.map((s) => (
                <tr key={`${s.account_id}-${s.region}-${s.snapshot_id}`} data-search-key={`${s.account_id}-${s.region}-${s.snapshot_id}`} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.snapshot_id}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.volume_id ?? "—"}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{s.account_name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{s.region}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">
                    {s.state}
                    {s.progress ? ` (${s.progress})` : ""}
                  </td>
                  <td className="py-2.5 pr-4 text-text-secondary">{s.volume_size ?? "—"}</td>
                  <td className="py-2.5 text-right">
                    {canDeleteSnapshot && (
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
