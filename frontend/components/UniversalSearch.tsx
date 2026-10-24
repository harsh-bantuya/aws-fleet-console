"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter } from "next/navigation";
import Icon from "@/components/Icon";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { visibleNavSections } from "@/lib/nav";
import { useSearch } from "@/lib/search-context";
import { SEARCH_SOURCES, SearchItem, ScoredItem, scoreItem } from "@/lib/search-index";

// The index is built from live fan-out calls across every account/region, so it's
// cached for the session and only rebuilt when stale or on request.
const STALE_AFTER_MS = 10 * 60_000;
const PER_GROUP = 6;
const MAX_RESULTS = 60;

type SourceState = { status: "loading" | "done" | "failed"; items: SearchItem[]; error?: string };

function isMac() {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

/** Desktop top-bar trigger. */
export function SearchTrigger() {
  const { openSearch } = useSearch();
  const [mac, setMac] = useState(true);
  useEffect(() => setMac(isMac()), []);
  return (
    <button
      onClick={openSearch}
      className="flex items-center gap-2 w-72 max-w-full text-sm px-3 py-1.5 rounded border border-border bg-surface text-text-dim hover:border-signal hover:text-text-secondary"
    >
      <Icon name="search" className="w-3.5 h-3.5 shrink-0" />
      <span className="flex-1 text-left truncate">Search resources, IDs, IPs…</span>
      <kbd className="text-[10px] font-mono px-1.5 py-0.5 rounded border border-border text-text-dim">{mac ? "⌘K" : "Ctrl K"}</kbd>
    </button>
  );
}

export default function UniversalSearch() {
  const { open, closeSearch, requestFocus } = useSearch();
  const { me, hasPermission } = useAuth();
  const { accounts, selectedAccountId, setSelectedAccountId } = useAccountFilter();
  const router = useRouter();
  const pathname = usePathname();

  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [sources, setSources] = useState<Record<string, SourceState>>({});
  const [builtAt, setBuiltAt] = useState<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const allowedSources = useMemo(() => SEARCH_SOURCES.filter((s) => hasPermission(s.permission)), [hasPermission]);

  const buildIndex = useCallback(() => {
    setBuiltAt(Date.now());
    setSources((prev) =>
      Object.fromEntries(allowedSources.map((s) => [s.key, { status: "loading", items: prev[s.key]?.items ?? [] } as SourceState]))
    );
    for (const s of allowedSources) {
      s.load()
        .then((items) => setSources((prev) => ({ ...prev, [s.key]: { status: "done", items } })))
        .catch((err) =>
          setSources((prev) => ({
            ...prev,
            [s.key]: { status: "failed", items: prev[s.key]?.items ?? [], error: err instanceof Error ? err.message : String(err) },
          }))
        );
    }
  }, [allowedSources]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    requestAnimationFrame(() => inputRef.current?.focus());
    if (builtAt === null || Date.now() - builtAt > STALE_AFTER_MS) buildIndex();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open]);

  useEffect(() => {
    document.body.style.overflow = open ? "hidden" : "";
    return () => {
      document.body.style.overflow = "";
    };
  }, [open]);

  // Pages and accounts are always available instantly; resources fill in as their sources resolve.
  const staticItems = useMemo<SearchItem[]>(() => {
    const pages: SearchItem[] = visibleNavSections(me, hasPermission).flatMap((s) =>
      s.links.map((l) => ({
        id: `page:${l.href}`,
        group: "Pages",
        icon: l.icon,
        title: l.label,
        subtitle: s.title,
        fields: [],
        href: l.href,
      }))
    );
    const accountItems: SearchItem[] = accounts.map((a) => ({
      id: `account:${a.id}`,
      group: "Accounts",
      icon: "sheet",
      title: a.name,
      subtitle: dot(a.aws_account_id, `${a.regions.length} region${a.regions.length === 1 ? "" : "s"}`),
      fields: [a.aws_account_id, a.access_key_id, ...a.regions],
      href: "",
      accountId: a.id,
    }));
    return [...pages, ...accountItems];
  }, [me, hasPermission, accounts]);

  const { results, totalMatches } = useMemo(() => {
    const phrase = query.trim().toLowerCase();
    if (!phrase) {
      const pages = staticItems.filter((i) => i.group === "Pages").map((item): ScoredItem => ({ item, score: 0, matchedField: null }));
      return { results: pages, totalMatches: 0 };
    }
    const terms = phrase.split(/\s+/);
    const all = [...staticItems, ...Object.values(sources).flatMap((s) => s.items)];
    const scored = all.map((i) => scoreItem(i, terms, phrase)).filter((r): r is ScoredItem => r !== null);
    scored.sort((a, b) => b.score - a.score);

    // Cap each group so one noisy type (say, 400 snapshots) can't bury everything else,
    // and order groups by their best hit.
    const byGroup = new Map<string, ScoredItem[]>();
    for (const r of scored) {
      const g = byGroup.get(r.item.group) ?? [];
      if (g.length < PER_GROUP) g.push(r);
      byGroup.set(r.item.group, g);
    }
    return { results: Array.from(byGroup.values()).flat().slice(0, MAX_RESULTS), totalMatches: scored.length };
  }, [query, staticItems, sources]);

  useEffect(() => setActive(0), [query]);

  useEffect(() => {
    listRef.current?.querySelector<HTMLElement>(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  function choose(item: SearchItem) {
    closeSearch();
    if (item.group === "Accounts") {
      setSelectedAccountId(item.accountId!);
      return;
    }
    // Keep the result visible: if the user is scoped to a different account, switch to its account.
    if (item.accountId !== undefined && selectedAccountId !== "all" && selectedAccountId !== item.accountId) {
      setSelectedAccountId(item.accountId);
    }
    if (item.focusKey) requestFocus(item.focusKey, item.href, item.tab);
    if (item.href !== pathname) router.push(item.href);
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setActive((a) => Math.min(a + 1, results.length - 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(a - 1, 0));
    } else if (e.key === "Enter") {
      e.preventDefault();
      const r = results[active];
      if (r) choose(r.item);
    } else if (e.key === "Escape") {
      e.preventDefault();
      closeSearch();
    }
  }

  if (!open) return null;

  const states = Object.values(sources);
  const loadingCount = states.filter((s) => s.status === "loading").length;
  const failed = allowedSources.filter((s) => sources[s.key]?.status === "failed");
  const indexedCount = states.reduce((n, s) => n + s.items.length, 0);

  let lastGroup = "";

  return (
    <div className="fixed inset-0 z-[70] bg-black/60 flex items-start justify-center sm:pt-[12vh]" onClick={closeSearch}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={onKeyDown}
        className="w-full sm:max-w-2xl h-full sm:h-auto sm:max-h-[70vh] flex flex-col bg-bg border border-border sm:rounded-lg shadow-2xl overflow-hidden"
      >
        <div className="flex items-center gap-2.5 px-4 border-b border-border shrink-0">
          <Icon name="search" className="w-4 h-4 text-text-dim shrink-0" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search instances, IPs, ARNs, access keys, security groups…"
            role="combobox"
            aria-expanded="true"
            aria-controls="search-results"
            aria-activedescendant={results[active] ? `search-opt-${active}` : undefined}
            className="flex-1 min-w-0 h-12 bg-transparent text-sm text-text-primary placeholder:text-text-dim focus:outline-none"
          />
          {loadingCount > 0 && (
            <span className="text-[11px] text-text-dim whitespace-nowrap">
              Indexing… {states.length - loadingCount}/{states.length}
            </span>
          )}
          <button onClick={closeSearch} aria-label="Close search" className="sm:hidden p-1.5 -mr-1.5 rounded text-text-dim hover:text-text-primary">
            <Icon name="close" className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} id="search-results" role="listbox" className="flex-1 overflow-y-auto overscroll-contain py-2">
          {!query.trim() && <p className="px-4 pt-1 pb-2 text-[11px] font-medium uppercase tracking-wider text-text-dim">Jump to</p>}

          {results.map((r, idx) => {
            const showHeader = query.trim() && r.item.group !== lastGroup;
            lastGroup = r.item.group;
            const isActive = idx === active;
            return (
              <div key={r.item.id}>
                {showHeader && (
                  <p className="px-4 pt-3 pb-1 text-[11px] font-medium uppercase tracking-wider text-text-dim">{r.item.group}</p>
                )}
                <button
                  id={`search-opt-${idx}`}
                  data-index={idx}
                  role="option"
                  aria-selected={isActive}
                  onMouseMove={() => setActive(idx)}
                  onClick={() => choose(r.item)}
                  className={`w-full flex items-center gap-3 px-4 py-2 text-left ${isActive ? "bg-surfaceRaised" : ""}`}
                >
                  <Icon name={r.item.icon} className={`w-4 h-4 shrink-0 ${isActive ? "text-signal" : "text-text-dim"}`} />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm text-text-primary truncate">{r.item.title}</div>
                    <div className="text-xs text-text-dim truncate">
                      {r.item.subtitle}
                      {r.matchedField && (
                        <>
                          {" · "}
                          <span className="text-text-secondary font-mono">matched {r.matchedField}</span>
                        </>
                      )}
                    </div>
                  </div>
                  {isActive && <span className="hidden sm:inline text-[11px] text-text-dim shrink-0">↵</span>}
                </button>
              </div>
            );
          })}

          {query.trim() && results.length === 0 && (
            <p className="px-4 py-6 text-sm text-text-dim text-center">
              {loadingCount > 0 ? "No matches yet — still indexing accounts…" : `Nothing matches “${query.trim()}”.`}
            </p>
          )}
        </div>

        <div className="shrink-0 flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2 border-t border-border text-[11px] text-text-dim">
          <span>
            {query.trim()
              ? `${totalMatches} match${totalMatches === 1 ? "" : "es"}${totalMatches > results.length ? `, showing ${results.length}` : ""}`
              : `${indexedCount} resources indexed`}
            {builtAt && loadingCount === 0 && ` · as of ${new Date(builtAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}`}
          </span>
          {failed.length > 0 && (
            <span className="text-error" title={failed.map((s) => `${s.label}: ${sources[s.key]?.error}`).join("\n")}>
              Couldn&apos;t load {failed.map((s) => s.label).join(", ")}
            </span>
          )}
          <span className="hidden sm:inline ml-auto">↑↓ to move · ↵ to open · esc to close</span>
          <button
            onClick={buildIndex}
            disabled={loadingCount > 0}
            className="sm:ml-0 ml-auto text-text-secondary hover:text-signal disabled:opacity-50"
          >
            Re-index
          </button>
        </div>
      </div>
    </div>
  );
}

function dot(...parts: (string | null | undefined)[]) {
  return parts.filter(Boolean).join(" · ");
}
