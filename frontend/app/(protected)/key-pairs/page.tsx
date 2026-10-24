"use client";

import { useEffect, useState, useCallback } from "react";
import { KeyPair, KeyPairCreateResult, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";

const REGIONS = ["us-east-1", "us-west-2", "eu-west-1", "ap-south-1", "ap-southeast-1"];

export default function KeyPairsPage() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canCreate = hasPermission("keypairs.create");
  const canDelete = hasPermission("keypairs.delete");
  const [keyPairs, setKeyPairs] = useState<KeyPair[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [mode, setMode] = useState<"none" | "create" | "import">("none");
  const [formAccountId, setFormAccountId] = useState<number | "">("");
  const [formRegion, setFormRegion] = useState(REGIONS[0]);
  const [keyName, setKeyName] = useState("");
  const [publicKeyMaterial, setPublicKeyMaterial] = useState("");
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const [justCreated, setJustCreated] = useState<KeyPairCreateResult | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setKeyPairs(await api.listAllKeyPairs());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load key pairs.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = selectedAccountId === "all" ? keyPairs : keyPairs.filter((k) => k.account_id === selectedAccountId);

  async function handleCreate(e: React.FormEvent) {
    e.preventDefault();
    if (formAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      const result = await api.createKeyPair(formAccountId, formRegion, keyName);
      setJustCreated(result);
      setMode("none");
      setKeyName("");
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't create the key pair.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleImport(e: React.FormEvent) {
    e.preventDefault();
    if (formAccountId === "") return;
    setSubmitting(true);
    setFormError(null);
    try {
      await api.importKeyPair(formAccountId, formRegion, keyName, publicKeyMaterial);
      setMode("none");
      setKeyName("");
      setPublicKeyMaterial("");
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't import the key pair.");
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(k: KeyPair) {
    if (!confirm(`Delete key pair "${k.key_name}"? Instances already using it keep working, but you won't be able to launch new ones with it.`))
      return;
    await api.deleteKeyPair(k.account_id, k.region, k.key_name);
    load();
  }

  function downloadPem(result: KeyPairCreateResult) {
    const blob = new Blob([result.private_key], { type: "application/x-pem-file" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${result.key_name}.pem`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Key Pairs</h2>
          <p className="text-xs text-text-dim mt-0.5">{visible.length} key pairs</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh
          </button>
          <ExportButton
            name="Key pairs"
            rows={visible.filter((k) => k.key_name !== "ERROR")}
            columns={[
              { header: "Key name", value: (k) => k.key_name },
              { header: "Key pair ID", value: (k) => k.key_pair_id },
              { header: "Region", value: (k) => k.region },
              { header: "Type", value: (k) => k.type },
              { header: "Fingerprint", value: (k) => k.fingerprint },
              { header: "Created", value: (k) => k.created },
            ]}
          />
          {canCreate && (
            <>
              <button
                onClick={() => {
                  setMode(mode === "create" ? "none" : "create");
                  setFormError(null);
                }}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {mode === "create" ? "Cancel" : "Create key pair"}
              </button>
              <button
                onClick={() => {
                  setMode(mode === "import" ? "none" : "import");
                  setFormError(null);
                }}
                className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
              >
                {mode === "import" ? "Cancel" : "Import public key"}
              </button>
            </>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {justCreated && (
        <div className="mb-6 border border-signal rounded p-4 max-w-lg space-y-2">
          <p className="text-sm text-text-primary font-medium">Save the private key for &quot;{justCreated.key_name}&quot; now</p>
          <p className="text-xs text-text-dim">
            AWS only returns this once and never stores it — if you close this without saving, it&apos;s gone for good and
            you&apos;ll need to create a new key pair.
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              onClick={() => downloadPem(justCreated)}
              className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium"
            >
              Download {justCreated.key_name}.pem
            </button>
            <button
              onClick={() => setJustCreated(null)}
              className="text-sm py-1.5 px-4 rounded border border-border text-text-secondary"
            >
              I saved it, dismiss
            </button>
          </div>
        </div>
      )}

      {(mode === "create" || mode === "import") && (
        <form onSubmit={mode === "create" ? handleCreate : handleImport} className="mb-6 border border-border rounded p-4 space-y-2 max-w-lg">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <select
              required
              value={formAccountId}
              onChange={(e) => setFormAccountId(Number(e.target.value))}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            >
              <option value="">Account…</option>
              {accounts.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </select>
            <select
              value={formRegion}
              onChange={(e) => setFormRegion(e.target.value)}
              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
            >
              {REGIONS.map((r) => (
                <option key={r} value={r}>
                  {r}
                </option>
              ))}
            </select>
          </div>
          <input
            required
            placeholder="Key pair name"
            value={keyName}
            onChange={(e) => setKeyName(e.target.value)}
            className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
          />
          {mode === "import" && (
            <textarea
              required
              placeholder="Public key material (contents of your .pub file)"
              value={publicKeyMaterial}
              onChange={(e) => setPublicKeyMaterial(e.target.value)}
              rows={4}
              className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
            />
          )}
          {formError && <p className="text-xs text-error">{formError}</p>}
          <button
            type="submit"
            disabled={submitting || formAccountId === ""}
            className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium disabled:opacity-50"
          >
            {submitting ? "Saving…" : mode === "create" ? "Create" : "Import"}
          </button>
        </form>
      )}

      {loading ? (
        <p className="text-sm text-text-dim">Loading key pairs…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No key pairs found.</p>
      ) : (
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-text-dim border-b border-border">
              <th className="font-normal py-2 pr-4">Name</th>
              <th className="font-normal py-2 pr-4">Account</th>
              <th className="font-normal py-2 pr-4">Region</th>
              <th className="font-normal py-2 pr-4">Type</th>
              <th className="font-normal py-2 pr-4">Fingerprint</th>
              <th className="font-normal py-2 pr-4">Created</th>
              <th className="font-normal py-2"></th>
            </tr>
          </thead>
          <tbody>
            {visible.map((k) => (
              <tr key={`${k.account_id}-${k.region}-${k.key_name}`} data-search-key={`${k.account_id}-${k.region}-${k.key_name}`} className="border-b border-border/60">
                <td className="py-2.5 pr-4 text-text-primary font-mono">{k.key_name}</td>
                <td className="py-2.5 pr-4 text-text-secondary">{k.account_name}</td>
                <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{k.region}</td>
                <td className="py-2.5 pr-4 text-text-secondary">{k.type ?? "—"}</td>
                <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{k.fingerprint ?? "—"}</td>
                <td className="py-2.5 pr-4 text-text-secondary text-xs">{k.created ?? "—"}</td>
                <td className="py-2.5 text-right">
                  {canDelete && (
                    <button
                      onClick={() => handleDelete(k)}
                      className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                    >
                      Delete
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  );
}
