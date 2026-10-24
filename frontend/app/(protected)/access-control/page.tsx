"use client";

import { Fragment, useEffect, useState, useCallback, useMemo } from "react";
import { AppUser, Permission, Role, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAuth } from "@/lib/auth-context";

const emptyUserForm = { username: "", password: "", role_id: "" as number | "" };

export default function AccessControlPage() {
  const { me } = useAuth();
  const [users, setUsers] = useState<AppUser[]>([]);
  const [roles, setRoles] = useState<Role[]>([]);
  const [permissions, setPermissions] = useState<Permission[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [userForm, setUserForm] = useState(emptyUserForm);
  const [showUserForm, setShowUserForm] = useState(false);
  const [userFormError, setUserFormError] = useState<string | null>(null);

  const [newRoleName, setNewRoleName] = useState("");
  const [roleFormError, setRoleFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [u, r, p] = await Promise.all([api.listUsers(), api.listRoles(), api.permissionsCatalog()]);
      setUsers(u);
      setRoles(r);
      setPermissions(p);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load users and roles.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const byService = useMemo(() => {
    const groups = new Map<string, Permission[]>();
    for (const p of permissions) {
      if (!groups.has(p.service)) groups.set(p.service, []);
      groups.get(p.service)!.push(p);
    }
    return groups;
  }, [permissions]);

  const editableRoles = roles.filter((r) => !r.is_admin);

  async function handleCreateUser(e: React.FormEvent) {
    e.preventDefault();
    if (userForm.role_id === "") return;
    setUserFormError(null);
    try {
      await api.createUser({ username: userForm.username, password: userForm.password, role_id: userForm.role_id });
      setUserForm(emptyUserForm);
      setShowUserForm(false);
      load();
    } catch (err) {
      setUserFormError(err instanceof Error ? err.message : "Couldn't create user.");
    }
  }

  async function handleRoleChange(user: AppUser, roleId: number) {
    try {
      await api.updateUser(user.id, { role_id: roleId });
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't change this user's role.");
    }
  }

  async function handleToggleActive(user: AppUser) {
    try {
      await api.updateUser(user.id, { is_active: !user.is_active });
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't update this user.");
    }
  }

  async function handleResetPassword(user: AppUser) {
    const password = window.prompt(`New password for ${user.username}:`);
    if (!password) return;
    try {
      await api.updateUser(user.id, { password });
      alert("Password updated.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't reset this password.");
    }
  }

  async function handleDeleteUser(user: AppUser) {
    if (!confirm(`Delete user "${user.username}"? This cannot be undone.`)) return;
    try {
      await api.deleteUser(user.id);
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this user.");
    }
  }

  async function handleCreateRole(e: React.FormEvent) {
    e.preventDefault();
    setRoleFormError(null);
    try {
      await api.createRole({ name: newRoleName, permissions: [] });
      setNewRoleName("");
      load();
    } catch (err) {
      setRoleFormError(err instanceof Error ? err.message : "Couldn't create role.");
    }
  }

  async function handleDeleteRole(role: Role) {
    if (!confirm(`Delete role "${role.name}"?`)) return;
    try {
      await api.deleteRole(role.id);
      load();
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't delete this role.");
    }
  }

  async function handleTogglePermission(role: Role, permission: string) {
    const has = role.permissions.includes(permission);
    const next = has ? role.permissions.filter((p) => p !== permission) : [...role.permissions, permission];
    // optimistic update so a row of checkboxes doesn't visibly reset between clicks
    setRoles((prev) => prev.map((r) => (r.id === role.id ? { ...r, permissions: next } : r)));
    try {
      await api.updateRole(role.id, { permissions: next });
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't update this role's permissions.");
      load();
    }
  }

  if (!me.is_admin) {
    return <p className="text-sm text-error">Access Control is Admin-only.</p>;
  }

  return (
    <div className="space-y-10">
      {error && <p className="text-sm text-error">{error}</p>}

      <section>
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="text-base font-medium text-text-primary">Users</h2>
            <p className="text-xs text-text-dim mt-0.5">{users.length} users</p>
          </div>
          <div className="flex flex-wrap gap-2">
          <ExportButton
            name="App users"
            rows={users}
            columns={[
              { header: "Username", value: (u) => u.username },
              { header: "Role", value: (u) => u.role_name },
              { header: "Admin", value: (u) => u.is_admin },
              { header: "Active", value: (u) => u.is_active },
              { header: "Created", value: (u) => u.created_at },
              { header: "Last login", value: (u) => u.last_login_at },
            ]}
          />
          <button
            onClick={() => setShowUserForm((s) => !s)}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            {showUserForm ? "Cancel" : "Create user"}
          </button>
          </div>
        </div>

        {showUserForm && (
          <form onSubmit={handleCreateUser} className="mb-6 border border-border rounded p-4 space-y-2 max-w-md">
            <input
              required
              autoFocus
              placeholder="Username"
              value={userForm.username}
              onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            <input
              required
              type="password"
              placeholder="Password"
              value={userForm.password}
              onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
            />
            <select
              required
              value={userForm.role_id}
              onChange={(e) => setUserForm({ ...userForm, role_id: Number(e.target.value) })}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            >
              <option value="">Role…</option>
              {roles.map((r) => (
                <option key={r.id} value={r.id}>
                  {r.name}
                </option>
              ))}
            </select>
            {userFormError && <p className="text-xs text-error">{userFormError}</p>}
            <button type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium">
              Create
            </button>
          </form>
        )}

        {loading ? (
          <p className="text-sm text-text-dim">Loading users…</p>
        ) : (
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-text-dim border-b border-border">
                <th className="font-normal py-2 pr-4">Username</th>
                <th className="font-normal py-2 pr-4">Role</th>
                <th className="font-normal py-2 pr-4">Status</th>
                <th className="font-normal py-2 pr-4">Last login</th>
                <th className="font-normal py-2"></th>
              </tr>
            </thead>
            <tbody>
              {users.map((u) => (
                <tr key={u.id} className="border-b border-border/60">
                  <td className="py-2.5 pr-4 text-text-primary">
                    {u.username}
                    {u.username === me.username && <span className="text-xs text-text-dim ml-1.5">(you)</span>}
                  </td>
                  <td className="py-2.5 pr-4">
                    <select
                      value={u.role_id}
                      disabled={u.username === me.username}
                      onChange={(e) => handleRoleChange(u, Number(e.target.value))}
                      className="text-sm bg-bg border border-border rounded px-1.5 py-1 text-text-primary disabled:opacity-50"
                    >
                      {roles.map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                    </select>
                  </td>
                  <td className="py-2.5 pr-4 text-text-secondary">{u.is_active ? "Active" : "Disabled"}</td>
                  <td className="py-2.5 pr-4 text-text-secondary text-xs">
                    {u.last_login_at ? new Date(u.last_login_at).toLocaleString() : "never"}
                  </td>
                  <td className="py-2.5 text-right whitespace-nowrap space-x-1.5">
                    <button
                      onClick={() => handleResetPassword(u)}
                      className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-signal hover:text-signal"
                    >
                      Reset password
                    </button>
                    <button
                      disabled={u.username === me.username}
                      onClick={() => handleToggleActive(u)}
                      className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-pending hover:text-pending disabled:opacity-50"
                    >
                      {u.is_active ? "Disable" : "Enable"}
                    </button>
                    <button
                      disabled={u.username === me.username}
                      onClick={() => handleDeleteUser(u)}
                      className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error disabled:opacity-50"
                    >
                      Delete
                    </button>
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
            <h2 className="text-base font-medium text-text-primary">Roles &amp; permissions</h2>
            <p className="text-xs text-text-dim mt-0.5">
              Admin always has full access and isn&apos;t shown below. Check a box to grant that permission to a role.
            </p>
          </div>
          <ExportButton
            name="Role permissions"
            rows={roles}
            columns={[
              { header: "Role", value: (r) => r.name },
              { header: "Admin", value: (r) => r.is_admin },
              { header: "Users", value: (r) => r.user_count },
              { header: "Permissions", value: (r) => (r.is_admin ? "all" : r.permissions) },
            ]}
          />
        </div>

        <form onSubmit={handleCreateRole} className="mb-4 flex gap-2 max-w-md">
          <input
            required
            placeholder="New role name"
            value={newRoleName}
            onChange={(e) => setNewRoleName(e.target.value)}
            className="flex-1 text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
          />
          <button type="submit" className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Create role
          </button>
        </form>
        {roleFormError && <p className="text-xs text-error mb-4">{roleFormError}</p>}

        {loading ? (
          <p className="text-sm text-text-dim">Loading roles…</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className="font-normal py-2 pr-4">Permission</th>
                  {editableRoles.map((r) => (
                    <th key={r.id} className="font-normal py-2 px-3 text-center">
                      <div className="text-text-primary">{r.name}</div>
                      <div className="text-xs text-text-dim">{r.user_count} user{r.user_count === 1 ? "" : "s"}</div>
                    </th>
                  ))}
                  <th className="font-normal py-2"></th>
                </tr>
              </thead>
              <tbody>
                {Array.from(byService.entries()).map(([service, perms]) => (
                  <Fragment key={service}>
                    <tr className="border-b border-border/60">
                      <td colSpan={editableRoles.length + 2} className="py-1.5 pr-4 text-xs uppercase tracking-wide text-text-dim">
                        {service.replace("_", " ")}
                      </td>
                    </tr>
                    {perms.map((p) => (
                      <tr key={p.key} className="border-b border-border/40">
                        <td className="py-2 pr-4 text-text-secondary">{p.description}</td>
                        {editableRoles.map((r) => (
                          <td key={r.id} className="py-2 px-3 text-center">
                            <input
                              type="checkbox"
                              checked={r.permissions.includes(p.key)}
                              onChange={() => handleTogglePermission(r, p.key)}
                            />
                          </td>
                        ))}
                        <td></td>
                      </tr>
                    ))}
                  </Fragment>
                ))}
                <tr>
                  <td className="py-2 pr-4"></td>
                  {editableRoles.map((r) => (
                    <td key={r.id} className="py-2 px-3 text-center">
                      <button
                        onClick={() => handleDeleteRole(r)}
                        className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                      >
                        Delete role
                      </button>
                    </td>
                  ))}
                  <td></td>
                </tr>
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
