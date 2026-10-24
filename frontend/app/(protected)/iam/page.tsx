"use client";

import { useEffect, useState, useCallback } from "react";
import { IamGroup, IamPolicy, IamRole, IamUser, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { useSearch } from "@/lib/search-context";
import UsersTab from "@/components/iam/UsersTab";
import GroupsTab from "@/components/iam/GroupsTab";
import RolesTab from "@/components/iam/RolesTab";
import PoliciesTab from "@/components/iam/PoliciesTab";

type Tab = "users" | "groups" | "roles" | "policies";

const TABS: { key: Tab; label: string }[] = [
  { key: "users", label: "Users" },
  { key: "groups", label: "Groups" },
  { key: "roles", label: "Roles" },
  { key: "policies", label: "Policies" },
];

export default function IamPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { me } = useAuth();
  const canManage = me.is_admin;

  const [tab, setTab] = useState<Tab>("users");
  const { focus } = useSearch();
  const [users, setUsers] = useState<IamUser[]>([]);
  const [groups, setGroups] = useState<IamGroup[]>([]);
  const [roles, setRoles] = useState<IamRole[]>([]);
  const [policies, setPolicies] = useState<IamPolicy[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [u, g, r, p] = await Promise.all([api.listIamUsers(), api.listIamGroups(), api.listIamRoles(), api.listIamPolicies()]);
      setUsers(u);
      setGroups(g);
      setRoles(r);
      setPolicies(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load IAM data.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const scoped = <T extends { account_id: number }>(rows: T[]) =>
    selectedAccountId === "all" ? rows : rows.filter((r) => r.account_id === selectedAccountId);

  // A search result pointing at a group/role/policy opens that tab first.
  useEffect(() => {
    if (focus?.tab && TABS.some((t) => t.key === focus.tab)) setTab(focus.tab as Tab);
  }, [focus]);

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">IAM</h2>
          <p className="text-xs text-text-dim mt-0.5">
            Users, groups, roles, and policies across every connected account.
            {!canManage && " Read-only — creating, deleting, and attaching requires an Admin."}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <IamExport tab={tab} users={scoped(users).filter((u) => u.user_name !== "ERROR")} groups={scoped(groups).filter((g) => g.group_name !== "ERROR")}
            roles={scoped(roles).filter((r) => r.role_name !== "ERROR")} policies={scoped(policies).filter((p) => p.policy_name !== "ERROR")} />
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh
          </button>
        </div>
      </div>

      <div className="flex gap-1 border-b border-border mb-4">
        {TABS.map((t) => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className={`text-sm px-3 py-2 border-b-2 -mb-px ${
              tab === t.key ? "border-signal text-signal" : "border-transparent text-text-secondary hover:text-text-primary"
            }`}
          >
            {t.label}
          </button>
        ))}
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Loading IAM data…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to manage its IAM here.</p>
      ) : tab === "users" ? (
        <UsersTab users={users} groups={groups} accounts={accounts} visibleAccountId={selectedAccountId} canManage={canManage} onChanged={load} />
      ) : tab === "groups" ? (
        <GroupsTab groups={groups} users={users} accounts={accounts} visibleAccountId={selectedAccountId} canManage={canManage} onChanged={load} />
      ) : tab === "roles" ? (
        <RolesTab roles={roles} accounts={accounts} visibleAccountId={selectedAccountId} canManage={canManage} onChanged={load} />
      ) : (
        <PoliciesTab policies={policies} accounts={accounts} visibleAccountId={selectedAccountId} canManage={canManage} onChanged={load} />
      )}
    </div>
  );
}

const policyNames = (ps: { policy_name: string }[]) => ps.map((p) => p.policy_name);

/** Exports whichever IAM tab is open, scoped to the selected account. */
function IamExport({ tab, users, groups, roles, policies }: { tab: Tab; users: IamUser[]; groups: IamGroup[]; roles: IamRole[]; policies: IamPolicy[] }) {
  if (tab === "users")
    return (
      <ExportButton
        name="IAM users"
        rows={users}
        columns={[
          { header: "User", value: (u) => u.user_name },
          { header: "User ID", value: (u) => u.user_id },
          { header: "ARN", value: (u) => u.arn },
          { header: "Created", value: (u) => u.created },
          { header: "Password last used", value: (u) => u.password_last_used },
          { header: "Groups", value: (u) => u.groups },
          { header: "Attached policies", value: (u) => policyNames(u.attached_policies) },
          // One cell per user, "AKIA… (Active, created …)" — the list a key review needs.
          { header: "Access keys", value: (u) => u.access_keys.map((k) => `${k.access_key_id} (${k.status}, created ${k.created.slice(0, 10)})`) },
        ]}
      />
    );
  if (tab === "groups")
    return (
      <ExportButton
        name="IAM groups"
        rows={groups}
        columns={[
          { header: "Group", value: (g) => g.group_name },
          { header: "ARN", value: (g) => g.arn },
          { header: "Created", value: (g) => g.created },
          { header: "Members", value: (g) => g.members },
          { header: "Attached policies", value: (g) => policyNames(g.attached_policies) },
        ]}
      />
    );
  if (tab === "roles")
    return (
      <ExportButton
        name="IAM roles"
        rows={roles}
        columns={[
          { header: "Role", value: (r) => r.role_name },
          { header: "ARN", value: (r) => r.arn },
          { header: "Description", value: (r) => r.description },
          { header: "Created", value: (r) => r.created },
          { header: "Attached policies", value: (r) => policyNames(r.attached_policies) },
          { header: "Trust policy", value: (r) => r.trust_policy },
        ]}
      />
    );
  return (
    <ExportButton
      name="IAM policies"
      rows={policies}
      columns={[
        { header: "Policy", value: (p) => p.policy_name },
        { header: "ARN", value: (p) => p.arn },
        { header: "Description", value: (p) => p.description },
        { header: "Attachments", value: (p) => p.attachment_count },
        { header: "Created", value: (p) => p.created },
        { header: "Updated", value: (p) => p.updated },
        { header: "Policy document", value: (p) => p.document },
      ]}
    />
  );
}
