"use client";

import { useEffect, useState } from "react";
import { IamAttachedPolicy, IamManagedPolicySummary, api } from "@/lib/api";

export default function PolicyAttachPicker({
  accountId,
  attached,
  onAttach,
  onDetach,
}: {
  accountId: number;
  attached: IamAttachedPolicy[];
  onAttach: (policy: IamManagedPolicySummary) => Promise<void>;
  onDetach: (policy: IamAttachedPolicy) => Promise<void>;
}) {
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<IamManagedPolicySummary[]>([]);
  const [searching, setSearching] = useState(false);
  const [busyArn, setBusyArn] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (query.trim().length < 2) {
      setResults([]);
      return;
    }
    let cancelled = false;
    setSearching(true);
    const timer = setTimeout(async () => {
      try {
        const matches = await api.searchManagedPolicies(accountId, query.trim());
        if (!cancelled) setResults(matches);
      } catch {
        // best-effort search widget; a failed lookup just shows no results
        if (!cancelled) setResults([]);
      } finally {
        if (!cancelled) setSearching(false);
      }
    }, 350);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, accountId]);

  const attachedArns = new Set(attached.map((p) => p.policy_arn));

  async function handleAttach(policy: IamManagedPolicySummary) {
    setBusyArn(policy.arn);
    setError(null);
    try {
      await onAttach(policy);
      setQuery("");
      setResults([]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't attach this policy.");
    } finally {
      setBusyArn(null);
    }
  }

  async function handleDetach(policy: IamAttachedPolicy) {
    setBusyArn(policy.policy_arn);
    setError(null);
    try {
      await onDetach(policy);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't detach this policy.");
    } finally {
      setBusyArn(null);
    }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-1.5 mb-2">
        {attached.length === 0 ? (
          <span className="text-xs text-text-dim">No policies attached.</span>
        ) : (
          attached.map((p) => (
            <span key={p.policy_arn} className="inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded border border-border text-text-secondary">
              {p.policy_name}
              <button
                disabled={busyArn === p.policy_arn}
                onClick={() => handleDetach(p)}
                className="text-text-dim hover:text-error disabled:opacity-50"
                title="Detach"
              >
                ×
              </button>
            </span>
          ))
        )}
      </div>
      <div className="relative">
        <input
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Search AWS + customer managed policies to attach…"
          className="w-full text-xs bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
        />
        {(searching || results.length > 0) && query.trim().length >= 2 && (
          <div className="absolute z-10 mt-1 w-full max-h-56 overflow-y-auto border border-border rounded bg-surfaceRaised shadow-lg">
            {searching && results.length === 0 ? (
              <p className="text-xs text-text-dim px-2 py-1.5">Searching…</p>
            ) : results.length === 0 ? (
              <p className="text-xs text-text-dim px-2 py-1.5">No matches.</p>
            ) : (
              results.map((p) => (
                <button
                  key={p.arn}
                  disabled={attachedArns.has(p.arn) || busyArn === p.arn}
                  onClick={() => handleAttach(p)}
                  className="w-full text-left px-2 py-1.5 text-xs hover:bg-surface disabled:opacity-40 disabled:cursor-default"
                >
                  <div className="text-text-primary">{p.policy_name}</div>
                  <div className="text-text-dim font-mono truncate">{p.arn}</div>
                </button>
              ))
            )}
          </div>
        )}
      </div>
      {error && <p className="text-xs text-error mt-1">{error}</p>}
    </div>
  );
}
