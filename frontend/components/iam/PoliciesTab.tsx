"use client";

import { useState } from "react";
import { Account, IamPolicy, api } from "@/lib/api";
import { useExpandOnSearchFocus } from "@/lib/search-context";

const emptyForm = {
  account_id: "" as number | "",
  policy_name: "",
  description: "",
  document: '{\n  "Version": "2012-10-17",\n  "Statement": [\n    {\n      "Effect": "Allow",\n      "Action": [],\n      "Resource": []\n    }\n  ]\n}',
};

export default function PoliciesTab({
  policies,
  accounts,
  visibleAccountId,
  canManage,
  onChanged,
}: {
  policies: IamPolicy[];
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

  const visible = visibleAccountId === "all" ? policies : policies.filter((p) => p.account_id === visibleAccountId);
  const defaultAccountId = visibleAccountId === "all" ? accounts[0]?.id ?? "" : visibleAccountId;

  function rowKey(p: IamPolicy) {
    return `${p.account_id}:${p.arn}`;
  }

  useExpandOnSearchFocus(setExpanded, (k) => policies.some((x) => rowKey(x) === k));

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (form.account_id === "") return;
    setCreateError(null);
    let document: object;
    try {
      document = JSON.parse(form.document);
    } catch {
      setCreateError("Policy document JSON is invalid.");
      return;
    }
    setCreating(true);
    try {
      await api.createIamPolicy(form.account_id, {
        policy_name: form.policy_name,
        document: document as Record<string, unknown>,
        description: form.description || undefined,
      });
      setShowCreate(false);
      setForm(emptyForm);
      onChanged();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create this policy.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(p: IamPolicy) {
    if (
      !confirm(
        `Delete policy "${p.policy_name}" in ${p.account_name}? It's attached to ${p.attachment_count} ${
          p.attachment_count === 1 ? "principal" : "principals"
        } and will be detached from all of them first. This cannot be undone.`
      )
    )
      return;
    setBusyKey(rowKey(p));
    try {
      await api.deleteIamPolicy(p.account_id, p.arn);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this policy.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <div>
          <p className="text-xs text-text-dim">
            {visible.length} customer-managed polic{visible.length === 1 ? "y" : "ies"}
          </p>
          <p className="text-xs text-text-dim mt-0.5">AWS managed policies aren&apos;t listed here — attach them from a user, group, or role.</p>
        </div>
        {canManage && (
          <button
            onClick={() => {
              setForm({ ...emptyForm, account_id: defaultAccountId });
              setCreateError(null);
              setShowCreate((s) => !s);
            }}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal shrink-0"
          >
            {showCreate ? "Cancel" : "Create policy"}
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
            placeholder="Policy name"
            value={form.policy_name}
            onChange={(e) => setForm({ ...form, policy_name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          <input
            placeholder="Description (optional)"
            value={form.description}
            onChange={(e) => setForm({ ...form, description: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
          />
          <textarea
            required
            rows={10}
            value={form.document}
            onChange={(e) => setForm({ ...form, document: e.target.value })}
            className="w-full text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-primary font-mono"
          />
          {createError && <p className="text-xs text-error">{createError}</p>}
          <button disabled={creating} type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50">
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No customer-managed policies cached for this scope.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((p) => {
            const key = rowKey(p);
            const isOpen = expanded === key;
            const isBusy = busyKey === key;
            return (
              <div key={key} data-search-key={key} className="border border-border rounded">
                <button onClick={() => setExpanded(isOpen ? null : key)} className="w-full flex items-center justify-between px-4 py-2.5 text-left gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-text-primary font-mono truncate">{p.policy_name}</div>
                    <div className="text-xs text-text-dim mt-0.5">
                      {visibleAccountId === "all" && `${p.account_name} · `}
                      {p.description || "No description"} · attached to {p.attachment_count}
                    </div>
                  </div>
                  {canManage && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isBusy) handleDelete(p);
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
                  <div className="px-4 pb-4 border-t border-border pt-3">
                    <p className="text-xs text-text-dim mb-1.5">Policy document</p>
                    <pre className="text-xs bg-bg border border-border rounded p-2 overflow-x-auto text-text-secondary font-mono">
                      {JSON.stringify(p.document, null, 2)}
                    </pre>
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
