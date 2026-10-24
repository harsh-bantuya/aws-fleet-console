"use client";

import { useState } from "react";
import { Account, IamAccessKeyCreateResult, IamGroup, IamUser, api } from "@/lib/api";
import { useExpandOnSearchFocus } from "@/lib/search-context";
import PolicyAttachPicker from "./PolicyAttachPicker";
import AccessKeyCreatedModal from "./AccessKeyCreatedModal";

const emptyForm = { account_id: "" as number | "", user_name: "", groups: [] as string[] };

export default function UsersTab({
  users,
  groups,
  accounts,
  visibleAccountId,
  canManage,
  onChanged,
}: {
  users: IamUser[];
  groups: IamGroup[];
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
  const [addGroupChoice, setAddGroupChoice] = useState<Record<string, string>>({});
  const [accessKeyModal, setAccessKeyModal] = useState<{ user: IamUser; result: IamAccessKeyCreateResult } | null>(null);

  const visible = visibleAccountId === "all" ? users : users.filter((u) => u.account_id === visibleAccountId);
  const defaultAccountId = visibleAccountId === "all" ? accounts[0]?.id ?? "" : visibleAccountId;

  function rowKey(u: IamUser) {
    return `${u.account_id}:${u.user_name}`;
  }

  useExpandOnSearchFocus(setExpanded, (k) => users.some((x) => rowKey(x) === k));

  function groupsForAccount(accountId: number) {
    return groups.filter((g) => g.account_id === accountId);
  }

  function startCreate() {
    setForm({ ...emptyForm, account_id: defaultAccountId });
    setCreateError(null);
    setShowCreate(true);
  }

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (form.account_id === "") return;
    setCreating(true);
    setCreateError(null);
    try {
      await api.createIamUser(form.account_id, { user_name: form.user_name, groups: form.groups });
      setShowCreate(false);
      setForm(emptyForm);
      onChanged();
    } catch (err) {
      setCreateError(err instanceof Error ? err.message : "Couldn't create this user.");
    } finally {
      setCreating(false);
    }
  }

  async function handleDelete(u: IamUser) {
    if (
      !confirm(
        `Delete IAM user "${u.user_name}" in ${u.account_name}? This also revokes its access keys and console access, and removes it from all groups. This cannot be undone.`
      )
    )
      return;
    setBusyKey(rowKey(u));
    try {
      await api.deleteIamUser(u.account_id, u.user_name);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this user.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleAddToGroup(u: IamUser) {
    const groupName = addGroupChoice[rowKey(u)];
    if (!groupName) return;
    setBusyKey(rowKey(u));
    try {
      await api.addUserToGroup(u.account_id, u.user_name, groupName);
      setAddGroupChoice((prev) => ({ ...prev, [rowKey(u)]: "" }));
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't add this user to the group.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleRemoveFromGroup(u: IamUser, groupName: string) {
    setBusyKey(rowKey(u));
    try {
      await api.removeUserFromGroup(u.account_id, u.user_name, groupName);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't remove this user from the group.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleCreateAccessKey(u: IamUser) {
    setBusyKey(rowKey(u));
    try {
      const result = await api.createIamAccessKey(u.account_id, u.user_name);
      setAccessKeyModal({ user: u, result });
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't create an access key for this user.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleSetKeyStatus(u: IamUser, accessKeyId: string, status: "Active" | "Inactive") {
    setBusyKey(rowKey(u));
    try {
      await api.setIamAccessKeyStatus(u.account_id, u.user_name, accessKeyId, status);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't update this access key.");
    } finally {
      setBusyKey(null);
    }
  }

  async function handleDeleteAccessKey(u: IamUser, accessKeyId: string) {
    if (!confirm(`Delete access key ${accessKeyId}? Anything using it will immediately lose access.`)) return;
    setBusyKey(rowKey(u));
    try {
      await api.deleteIamAccessKey(u.account_id, u.user_name, accessKeyId);
      onChanged();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this access key.");
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-3">
        <p className="text-xs text-text-dim">{visible.length} user{visible.length === 1 ? "" : "s"}</p>
        {canManage && (
          <button
            onClick={() => (showCreate ? setShowCreate(false) : startCreate())}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            {showCreate ? "Cancel" : "Create user"}
          </button>
        )}
      </div>

      {showCreate && (
        <form onSubmit={handleCreate} className="mb-4 border border-border rounded p-4 space-y-2 max-w-md">
          <select
            required
            value={form.account_id}
            onChange={(e) => setForm({ ...form, account_id: Number(e.target.value), groups: [] })}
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
            placeholder="User name"
            value={form.user_name}
            onChange={(e) => setForm({ ...form, user_name: e.target.value })}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          {form.account_id !== "" && groupsForAccount(form.account_id).length > 0 && (
            <div>
              <p className="text-xs text-text-dim mb-1">Add to groups (optional)</p>
              <div className="flex flex-wrap gap-1">
                {groupsForAccount(form.account_id).map((g) => (
                  <button
                    type="button"
                    key={g.group_name}
                    onClick={() =>
                      setForm((f) => ({
                        ...f,
                        groups: f.groups.includes(g.group_name) ? f.groups.filter((x) => x !== g.group_name) : [...f.groups, g.group_name],
                      }))
                    }
                    className={`text-xs px-2 py-1 rounded border ${
                      form.groups.includes(g.group_name) ? "border-signal text-signal" : "border-border text-text-dim"
                    }`}
                  >
                    {g.group_name}
                  </button>
                ))}
              </div>
            </div>
          )}
          {createError && <p className="text-xs text-error">{createError}</p>}
          <button disabled={creating} type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50">
            {creating ? "Creating…" : "Create"}
          </button>
        </form>
      )}

      {visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No IAM users cached for this scope.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((u) => {
            const key = rowKey(u);
            const isOpen = expanded === key;
            const isBusy = busyKey === key;
            const account = accounts.find((a) => a.id === u.account_id);
            return (
              <div key={key} data-search-key={key} className="border border-border rounded">
                <button onClick={() => setExpanded(isOpen ? null : key)} className="w-full flex items-center justify-between px-4 py-2.5 text-left gap-3">
                  <div className="min-w-0">
                    <div className="text-sm text-text-primary font-mono truncate">{u.user_name}</div>
                    <div className="text-xs text-text-dim mt-0.5">
                      {visibleAccountId === "all" && `${u.account_name} · `}
                      {u.groups.length} group{u.groups.length === 1 ? "" : "s"} · {u.attached_policies.length} polic
                      {u.attached_policies.length === 1 ? "y" : "ies"} · {u.access_keys.length} key{u.access_keys.length === 1 ? "" : "s"}
                    </div>
                  </div>
                  {canManage && (
                    <span
                      onClick={(e) => {
                        e.stopPropagation();
                        if (!isBusy) handleDelete(u);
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
                      <p className="text-xs text-text-dim mb-1.5">Groups</p>
                      <div className="flex flex-wrap gap-1.5 mb-2">
                        {u.groups.length === 0 ? (
                          <span className="text-xs text-text-dim">Not a member of any group.</span>
                        ) : (
                          u.groups.map((g) => (
                            <span key={g} className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded border border-border text-text-secondary">
                              {g}
                              {canManage && (
                                <button
                                  disabled={isBusy}
                                  onClick={() => handleRemoveFromGroup(u, g)}
                                  className="text-text-dim hover:text-error disabled:opacity-50"
                                >
                                  ×
                                </button>
                              )}
                            </span>
                          ))
                        )}
                      </div>
                      {canManage && groupsForAccount(u.account_id).filter((g) => !u.groups.includes(g.group_name)).length > 0 && (
                        <div className="flex gap-1.5">
                          <select
                            value={addGroupChoice[key] ?? ""}
                            onChange={(e) => setAddGroupChoice((prev) => ({ ...prev, [key]: e.target.value }))}
                            className="text-xs bg-bg border border-border rounded px-2 py-1 text-text-primary"
                          >
                            <option value="">Add to group…</option>
                            {groupsForAccount(u.account_id)
                              .filter((g) => !u.groups.includes(g.group_name))
                              .map((g) => (
                                <option key={g.group_name} value={g.group_name}>
                                  {g.group_name}
                                </option>
                              ))}
                          </select>
                          <button
                            disabled={isBusy || !addGroupChoice[key]}
                            onClick={() => handleAddToGroup(u)}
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
                          accountId={u.account_id}
                          attached={u.attached_policies}
                          onAttach={(p) => api.attachUserPolicy(u.account_id, u.user_name, p.arn).then(onChanged)}
                          onDetach={(p) => api.detachUserPolicy(u.account_id, u.user_name, p.policy_arn).then(onChanged)}
                        />
                      ) : (
                        <div className="flex flex-wrap gap-1.5">
                          {u.attached_policies.map((p) => (
                            <span key={p.policy_arn} className="text-xs px-2 py-1 rounded border border-border text-text-secondary">
                              {p.policy_name}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>

                    <div>
                      <div className="flex items-center justify-between mb-1.5">
                        <p className="text-xs text-text-dim">Access keys</p>
                        {canManage && (
                          <button
                            disabled={isBusy || u.access_keys.length >= 2}
                            title={u.access_keys.length >= 2 ? "AWS allows at most 2 access keys per user" : undefined}
                            onClick={() => handleCreateAccessKey(u)}
                            className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal disabled:opacity-50"
                          >
                            Create access key
                          </button>
                        )}
                      </div>
                      {u.access_keys.length === 0 ? (
                        <p className="text-xs text-text-dim">No access keys.</p>
                      ) : (
                        <table className="w-full text-xs">
                          <thead>
                            <tr className="text-left text-text-dim border-b border-border/60">
                              <th className="font-normal py-1 pr-4">Access key ID</th>
                              <th className="font-normal py-1 pr-4">Status</th>
                              <th className="font-normal py-1 pr-4">Created</th>
                              <th className="font-normal py-1"></th>
                            </tr>
                          </thead>
                          <tbody>
                            {u.access_keys.map((k) => (
                              <tr key={k.access_key_id} className="border-b border-border/40">
                                <td className="py-1.5 pr-4 font-mono text-text-secondary">{k.access_key_id}</td>
                                <td className={`py-1.5 pr-4 ${k.status === "Active" ? "text-running" : "text-text-dim"}`}>{k.status}</td>
                                <td className="py-1.5 pr-4 text-text-secondary">{new Date(k.created).toLocaleDateString()}</td>
                                <td className="py-1.5 text-right whitespace-nowrap space-x-1.5">
                                  {canManage && (
                                    <>
                                      <button
                                        disabled={isBusy}
                                        onClick={() => handleSetKeyStatus(u, k.access_key_id, k.status === "Active" ? "Inactive" : "Active")}
                                        className="text-text-dim hover:text-pending disabled:opacity-50"
                                      >
                                        {k.status === "Active" ? "Deactivate" : "Activate"}
                                      </button>
                                      <button
                                        disabled={isBusy}
                                        onClick={() => handleDeleteAccessKey(u, k.access_key_id)}
                                        className="text-text-dim hover:text-error disabled:opacity-50"
                                      >
                                        Delete
                                      </button>
                                    </>
                                  )}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {accessKeyModal &&
        (() => {
          const account = accounts.find((a) => a.id === accessKeyModal.user.account_id);
          return account ? (
            <AccessKeyCreatedModal
              accessKey={accessKeyModal.result}
              userName={accessKeyModal.user.user_name}
              account={account}
              onClose={() => setAccessKeyModal(null)}
            />
          ) : null;
        })()}
    </div>
  );
}
