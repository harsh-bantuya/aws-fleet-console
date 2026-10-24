"use client";

import { useState } from "react";
import { Account, IamRole, api } from "@/lib/api";
import { useExpandOnSearchFocus } from "@/lib/search-context";
import { TRUST_POLICY_PRESET_LABELS, TrustPolicyPresetKey, trustPolicyForPreset } from "@/lib/iam-trust-policy-presets";
import PolicyAttachPicker from "./PolicyAttachPicker";

const emptyForm = {
  account_id: "" as number | "",
  role_name: "",
  description: "",
  preset: "ec2" as TrustPolicyPresetKey,
  cross_account_id: "",
  custom_json: '{\n  "Version": "2012-10-17",\n  "Statement": []\n}',
};

export default function RolesTab({
  roles,
  accounts,
  visibleAccountId,
  canManage,
  onChanged,
}: {
  roles: IamRole[];
  accounts: Account[];
  visibleAccountId: number | "all";
  canManage: boolean;
  onChanged: () => void;
}) {
  const [expanded, setExpanded] = useState<string | null>(null);
  const [showCreate, setShowCreate] = useState(false);
  const [form, setForm] = useState(emptyForm);
  const [createError, setCreateError] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const visible = visibleAccountId === "all" ? roles : roles.filter((r) => r.account_id === visibleAccountId);
  const defaultAccountId = visibleAccountId === "all" ? accounts[0]?.id ?? "" : visibleAccountId;

  function rowKey(r: IamRole) {
    return `${r.account_id}:${r.role_name}`;
  }

  useExpandOnSearchFocus(setExpanded, (k) => roles.some((x) => rowKey(x) === k));

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (form.account_id === "") return;
    setCreateError(null);

    let trustPolicy: object | null;
    if (form.preset === "custom") {
      try {
        trustPolicy = JSON.parse(form.custom_json);
      } catch {
        setCreateError("Trust policy JSON is invalid.");
        return;
      }
    } else {
      trustPolicy = trustPolicyForPreset(form.preset, form.cross_account_id);
      if (!trustPolicy) {
        setCreateError("Enter the other AWS account's ID.");
        return;
      }
    }

    setCreating(true);
    try {
      await api.createIamRole(form.account_id, {
        role_name: form.role_name,
        trust_policy: trustPolicy as Record<string, unknown>,
        description: form.description || undefined,
      });
      setShowCreate(false);
      setForm(emptyForm);
      onChanged();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create this role.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(r: IamRole) {
    if (!confirm(`Delete role "${r.role_name}" in ${r.account_name}? Its attached policies are detached first. This cannot be undone.`)) return;
    setBusyKey(rowKey(r));
    try {
      await api.deleteIamRole(r.account_id, r.role_name);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this role.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <p className="text-xs text-text-dim">{visible.length} role{visible.length === 1 ? "" : "s"}</p>
        {canManage && (
          <button
            onClick={() => {
              setForm({ ...emptyForm, account_id: defaultAccountId });
              setCreateError(null);
              setShowCreate((s) => !s);
            }}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            {showCreate ? "Cancel" : "Create role"}
          </button>
        )}
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-4 border border-border rounded p-4 space-y-2 max-w-lg">
          <select
            required
            value={form.account_id}
            onChange={(e) => setForm({ ...form, account_id: Number(e.target.value) })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
          >
            <option value="">Account…</option>
            {accounts.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
          <input
            required
            autoFocus
            placeholder="Role name"
            value={form.role_name}
            onChange={(e) => setForm({ ...form, role_name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          <input
            placeholder="Description (optional)"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
          />

          <div>
            <p className="text-xs text-text-dim mb-1">Who can assume this role</p>
            <select
              value={form.preset}
              onChange={(e) => setForm({ ...form, preset: e.target.value as TrustPolicyPresetKey })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            >
              {Object.entries(TRUST_POLICY_PRESET_LABELS).map(([key, label]) => (
                <option key={key} value={key}>
                  {label}
                </option>
              ))}
            </select>
          </div>

          {form.preset === "cross_account" && (
            <input
              required
              placeholder="Other AWS account ID (12 digits)"
              value={form.cross_account_id}
              onChange={(e) => setForm({ ...form, cross_account_id: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
          )}

          {form.preset === "custom" && (
            <textarea
              required
              rows={6}
              value={form.custom_json}
              onChange={(e) => setForm({ ...form, custom_json: e.target.value })}
              className="w-full text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-primary font-mono"
            />
          )}

          {createError && <p className="text-xs text-error">{createError}</p>}
          <button disabled={creating} type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50">
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No IAM roles cached for this scope.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((r) => {
            const key = rowKey(r);
            const isOpen = expanded === key;
            const isBusy = busyKey === key;
            return (
              <div key={key} data-search-key={key} className="border border-border rounded">
                <button onClick={() => setExpanded(isOpen ? null : key)} className="w-full flex items-center justify-between px-4 py-2.5 text-left gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-text-primary font-mono truncate">{r.role_name}</div>
                    <div className="text-xs text-text-dim mt-0.5">
                      {visibleAccountId === "all" && `${r.account_name} · `}
                      {r.description || "No description"} · {r.attached_policies.length} polic{r.attached_policies.length === 1 ? "y" : "ies"}
                    </div>
                  </div>
                  {canManage && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isBusy) handleDelete(r);
                      }}
                      className={`text-xs px-2 py-1 rounded border border-border text-text-dim hover:border-error hover:text-error shrink-0 ${
                        isBusy ? "opacity-50 pointer-events-none" : ""
                      }`}
                    >
                      Delete
                    </span>
                  )}
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 border-t border-border pt-3 space-y-4">
                    <div>
                      <p className="text-xs text-text-dim mb-1.5">Trust policy (who can assume this role)</p>
                      <pre className="text-xs bg-bg border border-border rounded p-2 overflow-x-auto text-text-secondary font-mono">
                        {JSON.stringify(r.trust_policy, null, 2)}
                      </pre>
                    </div>
                    <div>
                      <p className="text-xs text-text-dim mb-1.5">Attached policies</p>
                      {canManage ? (
                        <PolicyAttachPicker
                          accountId={r.account_id}
                          attached={r.attached_policies}
                          onAttach={(p) => api.attachRolePolicy(r.account_id, r.role_name, p.arn).then(onChanged)}
                          onDetach={(p) => api.detachRolePolicy(r.account_id, r.role_name, p.policy_arn).then(onChanged)}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {r.attached_policies.map((p) => (
                            <span key={p.policy_arn} className="text-xs px-2 py-1 rounded border border-border text-text-secondary">
                              {p.policy_name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
