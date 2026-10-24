"use client";

import { useState } from "react";
import { Account, IamGroup, IamUser, api } from "@/lib/api";
import { useExpandOnSearchFocus } from "@/lib/search-context";
import PolicyAttachPicker from "./PolicyAttachPicker";

const emptyForm = { account_id: "" as number | "", group_name: "" };

export default function GroupsTab({
  groups,
  users,
  accounts,
  visibleAccountId,
  canManage,
  onChanged,
}: {
  groups: IamGroup[];
  users: IamUser[];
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
  const [addMemberChoice, setAddMemberChoice] = useState<Record<string, string>>({});

  const visible = visibleAccountId === "all" ? groups : groups.filter((g) => g.account_id === visibleAccountId);
  const defaultAccountId = visibleAccountId === "all" ? accounts[0]?.id ?? "" : visibleAccountId;

  function rowKey(g: IamGroup) {
    return `${g.account_id}:${g.group_name}`;
  }

  useExpandOnSearchFocus(setExpanded, (k) => groups.some((x) => rowKey(x) === k));

  function usersForAccount(accountId: number) {
    return users.filter((u) => u.account_id === accountId);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (form.account_id === "") return;
    setCreating(true);
    setCreateError(null);
    try {
      await api.createIamGroup(form.account_id, form.group_name);
      setShowCreate(false);
      setForm(emptyForm);
      onChanged();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create this group.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(g: IamGroup) {
    if (!confirm(`Delete group "${g.group_name}" in ${g.account_name}? Members are removed from it first. This cannot be undone.`)) return;
    setBusyKey(rowKey(g));
    try {
      await api.deleteIamGroup(g.account_id, g.group_name);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this group.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddMember(g: IamGroup) {
    const userName = addMemberChoice[rowKey(g)];
    if (!userName) return;
    setBusyKey(rowKey(g));
    try {
      await api.addUserToGroup(g.account_id, userName, g.group_name);
      setAddMemberChoice((prev) => ({ ...prev, [rowKey(g)]: "" }));
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't add this member.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveMember(g: IamGroup, userName: string) {
    setBusyKey(rowKey(g));
    try {
      await api.removeUserFromGroup(g.account_id, userName, g.group_name);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't remove this member.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <p className="text-xs text-text-dim">{visible.length} group{visible.length === 1 ? "" : "s"}</p>
        {canManage && (
          <button
            onClick={() => {
              setForm({ ...emptyForm, account_id: defaultAccountId });
              setCreateError(null);
              setShowCreate((s) => !s);
            }}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            {showCreate ? "Cancel" : "Create group"}
          </button>
        )}
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-4 border border-border rounded p-4 space-y-2 max-w-md">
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
            placeholder="Group name"
            value={form.group_name}
            onChange={(e) => setForm({ ...form, group_name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          {createError && <p className="text-xs text-error">{createError}</p>}
          <button disabled={creating} type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50">
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No IAM groups cached for this scope.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((g) => {
            const key = rowKey(g);
            const isOpen = expanded === key;
            const isBusy = busyKey === key;
            return (
              <div key={key} data-search-key={key} className="border border-border rounded">
                <button onClick={() => setExpanded(isOpen ? null : key)} className="w-full flex items-center justify-between px-4 py-2.5 text-left gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-text-primary font-mono truncate">{g.group_name}</div>
                    <div className="text-xs text-text-dim mt-0.5">
                      {visibleAccountId === "all" && `${g.account_name} · `}
                      {g.members.length} member{g.members.length === 1 ? "" : "s"} · {g.attached_policies.length} polic
                      {g.attached_policies.length === 1 ? "y" : "ies"}
                    </div>
                  </div>
                  {canManage && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isBusy) handleDelete(g);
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
                      <p className="text-xs text-text-dim mb-1.5">Members</p>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {g.members.length === 0 ? (
                          <span className="text-xs text-text-dim">No members.</span>
                        ) : (
                          g.members.map((m) => (
                            <span key={m} className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded border border-border text-text-secondary">
                              {m}
                              {canManage && (
                                <button
                                  disabled={isBusy}
                                  onClick={() => handleRemoveMember(g, m)}
                                  className="text-text-dim hover:text-error disabled:opacity-50"
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          ))
                        )}
                      </div>
                      {canManage && usersForAccount(g.account_id).filter((u) => !g.members.includes(u.user_name)).length > 0 && (
                        <div className="flex gap-1.5">
                          <select
                            value={addMemberChoice[key] ?? ""}
                            onChange={(e) => setAddMemberChoice((prev) => ({ ...prev, [key]: e.target.value }))}
                            className="text-xs bg-bg border border-border rounded px-2 py-1 text-text-primary"
                          >
                            <option value="">Add member…</option>
                            {usersForAccount(g.account_id)
                              .filter((u) => !g.members.includes(u.user_name))
                              .map((u) => (
                                <option key={u.user_name} value={u.user_name}>
                                  {u.user_name}
                                </option>
                              ))}
                          </select>
                          <button
                            disabled={isBusy || !addMemberChoice[key]}
                            onClick={() => handleAddMember(g)}
                            className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal disabled:opacity-50"
                          >
                            Add
                          </button>
                        </div>
                      )}
                    </div>

                    <div>
                      <p className="text-xs text-text-dim mb-1.5">Attached policies</p>
                      {canManage ? (
                        <PolicyAttachPicker
                          accountId={g.account_id}
                          attached={g.attached_policies}
                          onAttach={(p) => api.attachGroupPolicy(g.account_id, g.group_name, p.arn).then(onChanged)}
                          onDetach={(p) => api.detachGroupPolicy(g.account_id, g.group_name, p.policy_arn).then(onChanged)}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {g.attached_policies.map((p) => (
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
