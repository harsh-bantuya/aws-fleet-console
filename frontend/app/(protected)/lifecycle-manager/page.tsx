"use client";

import { useEffect, useState, useCallback } from "react";
import { DlmPolicy, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];

const emptyForm = {
  description: "",
  resource_type: "VOLUME",
  target_tag_key: "",
  target_tag_value: "",
  schedule_name: "Default schedule",
  interval_hours: 24,
  retain_count: 7,
  iam_role_arn: "",
};

export default function LifecycleManagerPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission("dlm.create");
  const canModify = hasPermission("dlm.modify");
  const canDelete = hasPermission("dlm.delete");
  const [policies, setPolicies] = useState<DlmPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showForm, setShowForm] = useState(false);
  const [formAccountId, setFormAccountId] = useState<number | "">("");
  const [formRegion, setFormRegion] = useState(REGIONS[0]);
  const [form, setForm] = useState(emptyForm);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setPolicies(await api.listAllDlmPolicies());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load lifecycle policies.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = selectedAccountId === "all" ? policies : policies.filter((p) => p.account_id === selectedAccountId);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (formAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.createDlmPolicy(formAccountId, formRegion, form);
      setShowForm(false);
      setForm(emptyForm);
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the lifecycle policy.");
    } finally {
      setSubmitting(false);
    }
  }

  async function toggleState(p: DlmPolicy) {
    const next = p.state === "ENABLED" ? "DISABLED" : "ENABLED";
    await api.setDlmPolicyState(p.account_id, p.region, p.policy_id, next);
    load();
  }

  async function handleDelete(p: DlmPolicy) {
    if (!confirm(`Delete lifecycle policy ${p.policy_id}? Its scheduled snapshots/AMIs already created are not removed.`)) return;
    await api.deleteDlmPolicy(p.account_id, p.region, p.policy_id);
    load();
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Lifecycle Manager (DLM)</h2>
          <p className="text-xs text-text-dim mt-0.5">{visible.length} policies</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh
          </button>
          <ExportButton
            name="Lifecycle policies"
            rows={visible.filter((p) => p.policy_id !== "ERROR")}
            columns={[
              { header: "Policy ID", value: (p) => p.policy_id },
              { header: "Description", value: (p) => p.description },
              { header: "Region", value: (p) => p.region },
              { header: "State", value: (p) => p.state },
              { header: "Target tags", value: (p) => Object.entries(p.target_tags).map(([k, v]) => `${k}=${v}`) },
            ]}
          />
          {canCreate && (
            <button
              onClick={() => setShowForm((s) => !s)}
              className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
            >
              {showForm ? "Cancel" : "Create policy"}
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {showForm && (
        <form onSubmit={handleCreate} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
          <p className="text-xs text-text-dim">
            Automates recurring snapshots/AMIs by tag. Enabling this creates future billable storage on the schedule
            below — creating the policy itself is free.
          </p>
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
          <input
            required
            placeholder="Description"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
          />
          <select
            value={form.resource_type}
            onChange={(e) => setForm({ ...form, resource_type: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
          >
            <option value="VOLUME">Volume snapshots</option>
            <option value="INSTANCE">Instance AMIs</option>
          </select>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <input
              required
              placeholder="Target tag key"
              value={form.target_tag_key}
              onChange={(e) => setForm({ ...form, target_tag_key: e.target.value })}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
            <input
              required
              placeholder="Target tag value"
              value={form.target_tag_value}
              onChange={(e) => setForm({ ...form, target_tag_value: e.target.value })}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <label className="text-xs text-text-dim">
              Every (hours)
              <input
                type="number"
                min={1}
                value={form.interval_hours}
                onChange={(e) => setForm({ ...form, interval_hours: Number(e.target.value) })}
                className="w-full mt-1 text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              />
            </label>
            <label className="text-xs text-text-dim">
              Retain count
              <input
                type="number"
                min={1}
                value={form.retain_count}
                onChange={(e) => setForm({ ...form, retain_count: Number(e.target.value) })}
                className="w-full mt-1 text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
              />
            </label>
          </div>
          <input
            required
            placeholder="IAM execution role ARN (arn:aws:iam::...:role/...)"
            value={form.iam_role_arn}
            onChange={(e) => setForm({ ...form, iam_role_arn: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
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
        <p className="text-sm text-text-dim">Loading lifecycle policies…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No DLM lifecycle policies found.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">Policy</th>
              <th className="font-normal py-2 pr-4">Account</th>
              <th className="font-normal py-2 pr-4">Region</th>
              <th className="font-normal py-2 pr-4">Target tags</th>
              <th className="font-normal py-2 pr-4">State</th>
              <th className="font-normal py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((p) => (
              <tr key={`${p.account_id}-${p.region}-${p.policy_id}`} data-search-key={`${p.account_id}-${p.region}-${p.policy_id}`} className="border-b border-border/60">
                <td className="py-2.5 pr-4">
                  <div className="text-text-primary">{p.description ?? "—"}</div>
                  <div className="text-xs text-text-dim font-mono">{p.policy_id}</div>
                </td>
                <td className="py-2.5 pr-4 text-text-secondary">{p.account_name}</td>
                <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{p.region}</td>
                <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">
                  {Object.entries(p.target_tags).map(([k, v]) => `${k}=${v}`).join(", ") || "—"}
                </td>
                <td className="py-2.5 pr-4">
                  <span className={p.state === "ENABLED" ? "text-running" : "text-text-dim"}>{p.state}</span>
                </td>
                <td className="py-2.5 text-right whitespace-nowrap">
                  {canModify && (
                    <button
                      onClick={() => toggleState(p)}
                      className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal mr-2"
                    >
                      {p.state === "ENABLED" ? "Disable" : "Enable"}
                    </button>
                  )}
                  {canDelete && (
                    <button
                      onClick={() => handleDelete(p)}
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
    </div>
  );
}
