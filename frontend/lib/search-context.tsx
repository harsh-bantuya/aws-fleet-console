"use client";

import { createContext, useCallback, useContext, useEffect, useState } from "react";
import { usePathname } from "next/navigation";

/**
 * A search result the user just picked: the page it lives on should switch to `tab`
 * (if it has tabs), expand the card whose row key is `key` (if it has cards), and the
 * matching `[data-search-key]` element on page `path` gets scrolled into view and flashed.
 * `nonce` makes re-picking the same result fire again.
 */
export type SearchFocus = { key: string; path: string; tab?: string; nonce: number };

type SearchValue = {
  open: boolean;
  openSearch: () => void;
  closeSearch: () => void;
  focus: SearchFocus | null;
  requestFocus: (key: string, path: string, tab?: string) => void;
};

const SearchContext = createContext<SearchValue | null>(null);

// List endpoints fan out across every account/region, so the row may take a while to render.
const FIND_TIMEOUT_MS = 45_000;

export function SearchProvider({ children }: { children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const [focus, setFocus] = useState<SearchFocus | null>(null);
  const pathname = usePathname();

  const openSearch = useCallback(() => setOpen(true), []);
  const closeSearch = useCallback(() => setOpen(false), []);
  const requestFocus = useCallback((key: string, path: string, tab?: string) => setFocus({ key, path, tab, nonce: Date.now() }), []);

  // ⌘K / Ctrl+K anywhere; "/" when not typing in a field.
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
        return;
      }
      if (e.key === "/" && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const t = e.target as HTMLElement | null;
        if (t && (t.isContentEditable || ["INPUT", "TEXTAREA", "SELECT"].includes(t.tagName))) return;
        e.preventDefault();
        setOpen(true);
      }
    }
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  // Wait for the focused row to render, then scroll to it and flash it.
  useEffect(() => {
    // Row keys aren't unique across pages, so don't match anything until we've arrived.
    if (!focus || pathname !== focus.path) return;
    const selector = `[data-search-key="${CSS.escape(focus.key)}"]`;
    let flashed: HTMLElement | null = null;
    let flashTimer: ReturnType<typeof setTimeout> | undefined;

    function tryFind() {
      const el = document.querySelector<HTMLElement>(selector);
      if (!el) return false;
      observer.disconnect();
      clearTimeout(giveUp);
      el.scrollIntoView({ block: "center", behavior: "smooth" });
      el.classList.add("search-flash");
      flashed = el;
      flashTimer = setTimeout(() => {
        el.classList.remove("search-flash");
        setFocus((f) => (f?.nonce === focus!.nonce ? null : f));
      }, 2400);
      return true;
    }

    const observer = new MutationObserver(() => tryFind());
    const giveUp = setTimeout(() => {
      observer.disconnect();
      setFocus((f) => (f?.nonce === focus.nonce ? null : f));
    }, FIND_TIMEOUT_MS);
    if (!tryFind()) observer.observe(document.body, { childList: true, subtree: true });

    return () => {
      observer.disconnect();
      clearTimeout(giveUp);
      clearTimeout(flashTimer);
      flashed?.classList.remove("search-flash");
    };
  }, [focus, pathname]);

  return (
    <SearchContext.Provider value={{ open, openSearch, closeSearch, focus, requestFocus }}>{children}</SearchContext.Provider>
  );
}

export function useSearch() {
  const ctx = useContext(SearchContext);
  if (!ctx) throw new Error("useSearch must be used within SearchProvider");
  return ctx;
}

/**
 * For pages that render collapsible cards: expands the card a search result points at.
 * `isKnown` is checked on every render so this still fires once a slow list finishes
 * loading, and keeps a focus aimed at some other list from collapsing whatever is open here.
 */
export function useExpandOnSearchFocus(setExpanded: (key: string) => void, isKnown: (key: string) => boolean) {
  const { focus } = useSearch();
  const target = focus && isKnown(focus.key) ? focus : null;
  useEffect(() => {
    if (target) setExpanded(target.key);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target?.key, target?.nonce]);
}
