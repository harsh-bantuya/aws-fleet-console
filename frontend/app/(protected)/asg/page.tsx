"use client";

import { useEffect, useState, useCallback } from "react";
import { Asg, LaunchTemplate, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import CostNotice from "@/components/CostNotice";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];

export default function AsgPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission("asg.create");
  const canModify = hasPermission("asg.modify");
  const canDelete = hasPermission("asg.delete");
  const [groups, setGroups] = useState<Asg[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, { min_size: number; max_size: number; desired_capacity: number }>>({});

  const [showCreate, setShowCreate] = useState(false);
  const [createAccountId, setCreateAccountId] = useState<number | "">("");
  const [createRegion, setCreateRegion] = useState(REGIONS[0]);
  const [templates, setTemplates] = useState<LaunchTemplate[]>([]);
  const [form, setForm] = useState({
    name: "",
    launch_template_name: "",
    min_size: 1,
    max_size: 2,
    desired_capacity: 1,
    availability_zones: "",
  });
  const [createError, setCreateError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGroups(await api.listAllAsgs());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load Auto Scaling groups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    if (createAccountId === "" || !showCreate) return;
    api.listLaunchTemplates(createAccountId, createRegion).then(setTemplates).catch(() => setTemplates([]));
  }, [createAccountId, createRegion, showCreate]);

  const visible = selectedAccountId === "all" ? groups : groups.filter((g) => g.account_id === selectedAccountId);

  function rowKey(g: Asg) {
    return `${g.account_id}-${g.region}-${g.name}`;
  }

  function editValues(g: Asg) {
    return edits[rowKey(g)] ?? { min_size: g.min_size, max_size: g.max_size, desired_capacity: g.desired_capacity };
  }

  async function saveCapacity(g: Asg) {
    const v = editValues(g);
    await api.updateAsgCapacity(g.account_id, g.region, g.name, v);
    load();
  }

  async function handleDelete(g: Asg) {
    if (!confirm(`Delete Auto Scaling group "${g.name}"? AWS will refuse if it still has instances.`)) return;
    await api.deleteAsg(g.account_id, g.region, g.name);
    load();
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (createAccountId === "") return;
    setSubmitting(true);
    setCreateError(null);
    try {
      await api.createAsg(createAccountId, createRegion, {
        ...form,
        availability_zones: form.availability_zones.split(",").map((z) => z.trim()).filter(Boolean),
      });
      setShowCreate(false);
      setForm({ name: "", launch_template_name: "", min_size: 1, max_size: 2, desired_capacity: 1, availability_zones: "" });
      load();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create the Auto Scaling group.");
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Auto Scaling Groups</h2>
          <p className="text-xs text-text-dim mt-0.5">{visible.length} groups</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={load}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            Refresh
          </button>
          <ExportButton
            name="Auto Scaling groups"
            rows={visible.filter((g) => g.name !== "ERROR")}
            columns={[
              { header: "Group", value: (g) => g.name },
              { header: "Region", value: (g) => g.region },
              { header: "Min", value: (g) => g.min_size },
              { header: "Desired", value: (g) => g.desired_capacity },
              { header: "Max", value: (g) => g.max_size },
              { header: "Instances", value: (g) => g.instance_count },
              { header: "Launch template", value: (g) => g.launch_template_name },
            ]}
          />
          {canCreate && (
            <button
              onClick={() => setShowCreate((s) => !s)}
              className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
            >
              {showCreate ? "Cancel" : "Create group"}
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
          <CostNotice>Creating a group with desired capacity &gt; 0 launches EC2 instances</CostNotice>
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
            placeholder="Group name"
            value={form.name}
            onChange={(e) => setForm({ ...form, name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
          />
          <select
            required
            value={form.launch_template_name}
            onChange={(e) => setForm({ ...form, launch_template_name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
          >
            <option value="">Launch template…</option>
            {templates.map((t) => (
              <option key={t.template_id} value={t.name}>
                {t.name}
              </option>
            ))}
          </select>
          <input
            required
            placeholder="Availability zones (comma-separated, e.g. us-east-1a,us-east-1b)"
            value={form.availability_zones}
            onChange={(e) => setForm({ ...form, availability_zones: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
            <input
              type="number"
              min={0}
              placeholder="Min"
              value={form.min_size}
              onChange={(e) => setForm({ ...form, min_size: Number(e.target.value) })}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            />
            <input
              type="number"
              min={0}
              placeholder="Desired"
              value={form.desired_capacity}
              onChange={(e) => setForm({ ...form, desired_capacity: Number(e.target.value) })}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            />
            <input
              type="number"
              min={0}
              placeholder="Max"
              value={form.max_size}
              onChange={(e) => setForm({ ...form, max_size: Number(e.target.value) })}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            />
          </div>
          {createError && <p className="text-xs text-error">{createError}</p>}
          <button
            type="submit"
            disabled={submitting || createAccountId === ""}
            className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
          >
            {submitting ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading Auto Scaling groups…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No Auto Scaling groups found for the accounts and regions you've registered.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">Name</th>
              <th className="font-normal py-2 pr-4">Account</th>
              <th className="font-normal py-2 pr-4">Region</th>
              <th className="font-normal py-2 pr-4">Launch template</th>
              <th className="font-normal py-2 pr-4">Min</th>
              <th className="font-normal py-2 pr-4">Desired</th>
              <th className="font-normal py-2 pr-4">Max</th>
              <th className="font-normal py-2 pr-4">Instances</th>
              <th className="font-normal py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((g) => {
              const v = editValues(g);
              return (
                <tr key={rowKey(g)} data-search-key={rowKey(g)} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-primary">{g.name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary">{g.account_name}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{g.region}</td>
                  <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{g.launch_template_name ?? "—"}</td>
                  {(["min_size", "desired_capacity", "max_size"] as const).map((field) => (
                    <td key={field} className="py-2.5 pr-4">
                      <input
                        type="number"
                        min={0}
                        value={v[field]}
                        onChange={(e) => setEdits({ ...edits, [rowKey(g)]: { ...v, [field]: Number(e.target.value) } })}
                        className="w-16 text-sm bg-bg border border-border rounded px-1.5 py-1 text-text-primary"
                      />
                    </td>
                  ))}
                  <td className="py-2.5 pr-4 text-text-secondary">{g.instance_count}</td>
                  <td className="py-2.5 text-right whitespace-nowrap">
                    {canModify && (
                      <button
                        onClick={() => saveCapacity(g)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal mr-2"
                      >
                        Save
                      </button>
                    )}
                    {canDelete && (
                      <button
                        onClick={() => handleDelete(g)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                      >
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
    </div>
  );
}
