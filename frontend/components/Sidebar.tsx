"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { Account, api } from "@/lib/api";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import ThemeToggle from "@/components/ThemeToggle";
import Icon from "@/components/Icon";
import { visibleNavSections } from "@/lib/nav";
import { useSearch } from "@/lib/search-context";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];

const emptyForm = { name: "", aws_account_id: "", access_key_id: "", secret_access_key: "", regions: [REGIONS[0]] };

function isActive(pathname: string, href: string) {
  return href === "/" ? pathname === "/" : pathname === href || pathname.startsWith(`${href}/`);
}

export default function Sidebar() {
  const { accounts, selectedAccountId, setSelectedAccountId, refreshAccounts } = useAccountFilter();
  const { me, hasPermission } = useAuth();
  const pathname = usePathname();
  const router = useRouter();

  const { openSearch } = useSearch();

  const sections = visibleNavSections(me, hasPermission);

  // Mobile drawer — below lg the sidebar is off-canvas behind the hamburger.
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [query, setQuery] = useState("");

  const [mode, setMode] = useState<"none" | "add" | number>("none");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState(emptyForm);

  useEffect(() => setDrawerOpen(false), [pathname]);

  useEffect(() => {
    document.body.style.overflow = drawerOpen ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [drawerOpen]);

  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key !== "Escape") return;
      if (mode !== "none") setMode("none");
      else setDrawerOpen(false);
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const filteredAccounts = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return accounts;
    return accounts.filter((a) => a.name.toLowerCase().includes(q) || a.aws_account_id.includes(q));
  }, [accounts, query]);

  const selectedAccount = selectedAccountId === "all" ? null : accounts.find((a) => a.id === selectedAccountId) ?? null;

  function selectAccount(id: number | "all") {
    setSelectedAccountId(id);
    setDrawerOpen(false);
  }

  function startAdd() {
    setForm(emptyForm);
    setError(null);
    setMode("add");
  }

  function startEdit(account: Account) {
    setForm({
      name: account.name,
      aws_account_id: account.aws_account_id,
      access_key_id: account.access_key_id,
      secret_access_key: "",
      regions: account.regions.length ? account.regions : [REGIONS[0]],
    });
    setError(null);
    setMode(account.id);
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSubmitting(true);
    setError(null);
    try {
      if (mode === "add") {
        await api.createAccount(form);
      } else if (typeof mode === "number") {
        await api.updateAccount(mode, {
          name: form.name,
          access_key_id: form.access_key_id,
          // blank secret means "keep the current one" — never send it if empty
          ...(form.secret_access_key.trim() ? { secret_access_key: form.secret_access_key } : {}),
          regions: form.regions,
        });
      }
      setForm(emptyForm);
      setMode("none");
      refreshAccounts();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't save this account.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(id: number) {
    if (!confirm("Remove this account and its stored credentials? This cannot be undone.")) return;
    await api.deleteAccount(id);
    if (mode === id) setMode("none");
    if (selectedAccountId === id) setSelectedAccountId("all");
    refreshAccounts();
  }

  async function handleLogout() {
    await api.logout();
    router.replace("/login");
  }

  function toggleRegion(region: string) {
    setForm((f) => ({
      ...f,
      regions: f.regions.includes(region) ? f.regions.filter((r) => r !== region) : [...f.regions, region],
    }));
  }

  const rowBase = "w-full flex items-center gap-2.5 px-3 py-2 rounded text-sm transition-colors";
  const rowActive = "bg-surfaceRaised text-text-primary shadow-[inset_2px_0_0_rgb(var(--c-signal))]";
  const rowIdle = "text-text-secondary hover:text-text-primary hover:bg-surfaceRaised/60";

  return (
    <>
      {/* Mobile / tablet top bar */}
      <header className="lg:hidden sticky top-0 z-30 flex items-center gap-3 h-14 px-3 border-b border-border bg-surface/95 backdrop-blur">
        <button
          onClick={() => setDrawerOpen(true)}
          aria-label="Open menu"
          aria-expanded={drawerOpen}
          aria-controls="app-sidebar"
          className="p-2 -ml-1 rounded text-text-secondary hover:text-text-primary hover:bg-surfaceRaised"
        >
          <Icon name="menu" className="w-5 h-5" />
        </button>
        <span className="text-sm font-semibold text-text-primary">AWS Console</span>
        <button
          onClick={() => setDrawerOpen(true)}
          className="ml-auto min-w-0 max-w-[55%] flex items-center gap-1.5 text-xs px-2.5 py-1.5 rounded border border-border text-text-secondary hover:border-signal"
        >
          <span className="truncate">{selectedAccount?.name ?? "All accounts"}</span>
          <Icon name="chevron" className="w-3.5 h-3.5 shrink-0" />
        </button>
        <button
          onClick={openSearch}
          aria-label="Search"
          className="p-2 rounded text-text-secondary hover:text-text-primary hover:bg-surfaceRaised"
        >
          <Icon name="search" className="w-4 h-4" />
        </button>
        <ThemeToggle />
      </header>

      {/* Backdrop */}
      <div
        onClick={() => setDrawerOpen(false)}
        className={`lg:hidden fixed inset-0 z-40 bg-black/60 transition-opacity ${drawerOpen ? "opacity-100" : "opacity-0 pointer-events-none"}`}
        aria-hidden
      />

      <aside
        id="app-sidebar"
        className={`fixed inset-y-0 left-0 z-50 w-72 max-w-[85vw] flex flex-col border-r border-border bg-surface transition-transform duration-200 ease-out
          lg:sticky lg:top-0 lg:z-auto lg:w-64 lg:h-screen lg:shrink-0 lg:translate-x-0
          ${drawerOpen ? "translate-x-0 shadow-2xl" : "-translate-x-full"}`}
      >
        <div className="flex items-center justify-between h-14 px-4 border-b border-border shrink-0">
          <span className="text-sm font-semibold text-text-primary">AWS Console</span>
          <button
            onClick={() => setDrawerOpen(false)}
            aria-label="Close menu"
            className="lg:hidden p-1.5 -mr-1.5 rounded text-text-secondary hover:text-text-primary hover:bg-surfaceRaised"
          >
            <Icon name="close" className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overscroll-contain">
          <nav className="px-2 py-3 space-y-4 border-b border-border">
            {sections.map((section) => (
              <div key={section.title}>
                <p className="px-3 mb-1 text-[11px] font-medium uppercase tracking-wider text-text-dim">{section.title}</p>
                <div className="space-y-0.5">
                  {section.links.map((link) => {
                    const active = isActive(pathname, link.href);
                    return (
                      <Link
                        key={link.href}
                        href={link.href}
                        aria-current={active ? "page" : undefined}
                        className={`${rowBase} ${active ? rowActive : rowIdle}`}
                      >
                        <Icon name={link.icon} className={`w-4 h-4 shrink-0 ${active ? "text-signal" : ""}`} />
                        {link.label}
                      </Link>
                    );
                  })}
                </div>
              </div>
            ))}
          </nav>

          <div className="px-2 py-3">
            <div className="flex items-center justify-between px-3 mb-2">
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-dim">
                Accounts <span className="normal-case tracking-normal">· {accounts.length}</span>
              </p>
              {me.is_admin && (
                <button
                  onClick={startAdd}
                  aria-label="Add account"
                  title="Add account"
                  className="p-1 rounded text-text-dim hover:text-signal hover:bg-surfaceRaised"
                >
                  <Icon name="plus" className="w-4 h-4" />
                </button>
              )}
            </div>

            {accounts.length > 5 && (
              <div className="relative px-1 mb-2">
                <Icon name="search" className="w-3.5 h-3.5 absolute left-3.5 top-1/2 -translate-y-1/2 text-text-dim pointer-events-none" />
                <input
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Search name or ID"
                  className="w-full text-sm bg-bg border border-border rounded pl-8 pr-2 py-1.5 text-text-primary placeholder:text-text-dim focus:outline-none focus:border-signal"
                />
              </div>
            )}

            <div className="space-y-0.5">
              {!query && (
                <button onClick={() => selectAccount("all")} className={`${rowBase} ${selectedAccountId === "all" ? rowActive : rowIdle}`}>
                  All accounts
                </button>
              )}

              {filteredAccounts.map((a) => {
                const active = selectedAccountId === a.id;
                return (
                  <div key={a.id} className={`group relative rounded ${active ? rowActive : "hover:bg-surfaceRaised/60"}`}>
                    <button
                      onClick={() => selectAccount(a.id)}
                      title={a.regions.join(", ")}
                      className="w-full text-left px-3 py-2 pr-16"
                    >
                      <div className={`text-sm truncate ${active ? "text-signal" : "text-text-primary"}`}>{a.name}</div>
                      <div className="text-xs text-text-dim font-mono mt-0.5">
                        {a.aws_account_id}
                        <span className="font-sans"> · {a.regions.length} region{a.regions.length === 1 ? "" : "s"}</span>
                      </div>
                    </button>
                    {me.is_admin && (
                      // Always visible on touch screens (no hover there); hover-revealed on desktop.
                      <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex gap-0.5 lg:opacity-0 lg:group-hover:opacity-100 lg:focus-within:opacity-100 transition-opacity">
                        <button
                          onClick={() => startEdit(a)}
                          aria-label={`Edit ${a.name}`}
                          className="p-1.5 rounded text-text-dim hover:text-signal hover:bg-bg"
                        >
                          <Icon name="edit" className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => handleDelete(a.id)}
                          aria-label={`Delete ${a.name}`}
                          className="p-1.5 rounded text-text-dim hover:text-error hover:bg-bg"
                        >
                          <Icon name="trash" className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}

              {filteredAccounts.length === 0 && <p className="px-3 py-2 text-xs text-text-dim">No accounts match “{query}”.</p>}
            </div>
          </div>
        </div>

        <div className="shrink-0 flex items-center gap-3 px-4 py-3 border-t border-border">
          <div className="w-8 h-8 shrink-0 rounded-full bg-surfaceRaised border border-border flex items-center justify-center text-xs font-medium text-text-primary uppercase">
            {me.username.slice(0, 1)}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm text-text-primary truncate">{me.username}</p>
            <p className="text-xs text-text-dim truncate">{me.role_name}</p>
          </div>
          <button
            onClick={handleLogout}
            aria-label="Log out"
            title="Log out"
            className="p-2 rounded text-text-dim hover:text-error hover:bg-surfaceRaised"
          >
            <Icon name="logout" className="w-4 h-4" />
          </button>
        </div>
      </aside>

      {mode !== "none" && (
        <div className="fixed inset-0 z-[60] bg-black/60 flex items-end sm:items-center justify-center sm:p-4" onClick={() => setMode("none")}>
          <form
            onSubmit={handleSubmit}
            onClick={(e) => e.stopPropagation()}
            role="dialog"
            aria-modal="true"
            aria-labelledby="account-form-title"
            className="w-full sm:max-w-md max-h-[90vh] overflow-y-auto bg-bg border border-border rounded-t-lg sm:rounded-lg"
          >
            <div className="flex items-center justify-between px-4 py-3 border-b border-border">
              <h3 id="account-form-title" className="text-sm font-medium text-text-primary">
                {mode === "add" ? "Add account" : "Edit account"}
              </h3>
              <button type="button" onClick={() => setMode("none")} aria-label="Close" className="p-1 rounded text-text-dim hover:text-text-primary">
                <Icon name="close" className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3">
              <label className="block">
                <span className="text-xs text-text-dim">Display name</span>
                <input
                  required
                  autoFocus
                  value={form.name}
                  onChange={(e) => setForm({ ...form, name: e.target.value })}
                  className="mt-1 w-full text-sm bg-surface border border-border rounded px-2.5 py-2 text-text-primary focus:outline-none focus:border-signal"
                />
              </label>
              <label className="block">
                <span className="text-xs text-text-dim">AWS account ID</span>
                <input
                  required
                  disabled={mode !== "add"}
                  inputMode="numeric"
                  value={form.aws_account_id}
                  onChange={(e) => setForm({ ...form, aws_account_id: e.target.value })}
                  className="mt-1 w-full text-sm bg-surface border border-border rounded px-2.5 py-2 text-text-primary font-mono disabled:opacity-50 focus:outline-none focus:border-signal"
                />
              </label>
              <label className="block">
                <span className="text-xs text-text-dim">Access key ID</span>
                <input
                  required
                  autoComplete="off"
                  value={form.access_key_id}
                  onChange={(e) => setForm({ ...form, access_key_id: e.target.value })}
                  className="mt-1 w-full text-sm bg-surface border border-border rounded px-2.5 py-2 text-text-primary font-mono focus:outline-none focus:border-signal"
                />
              </label>
              <label className="block">
                <span className="text-xs text-text-dim">Secret access key</span>
                <input
                  required={mode === "add"}
                  type="password"
                  autoComplete="new-password"
                  placeholder={mode === "add" ? "" : "Leave blank to keep the current key"}
                  value={form.secret_access_key}
                  onChange={(e) => setForm({ ...form, secret_access_key: e.target.value })}
                  className="mt-1 w-full text-sm bg-surface border border-border rounded px-2.5 py-2 text-text-primary placeholder:text-text-dim font-mono focus:outline-none focus:border-signal"
                />
              </label>

              <div>
                <span className="text-xs text-text-dim">Regions</span>
                <div className="flex flex-wrap gap-1.5 mt-1">
                  {REGIONS.map((r) => (
                    <button
                      type="button"
                      key={r}
                      onClick={() => toggleRegion(r)}
                      aria-pressed={form.regions.includes(r)}
                      className={`text-xs px-2 py-1 rounded border font-mono ${
                        form.regions.includes(r) ? "border-signal text-signal" : "border-border text-text-dim hover:text-text-secondary"
                      }`}
                    >
                      {r}
                    </button>
                  ))}
                </div>
              </div>

              {error && <p className="text-xs text-error">{error}</p>}
            </div>

            <div className="flex gap-2 px-4 py-3 border-t border-border">
              <button type="button" onClick={() => setMode("none")} className="flex-1 sm:flex-none text-sm py-2 px-4 rounded border border-border text-text-secondary hover:text-text-primary">
                Cancel
              </button>
              <button type="submit" disabled={submitting} className="flex-1 text-sm py-2 rounded bg-signal text-bg font-medium disabled:opacity-50">
                {submitting ? "Saving…" : mode === "add" ? "Add account" : "Save changes"}
              </button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
