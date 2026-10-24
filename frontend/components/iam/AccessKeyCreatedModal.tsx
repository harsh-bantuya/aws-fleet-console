"use client";

import { useState } from "react";
import { Account, IamAccessKeyCreateResult, api } from "@/lib/api";

function CopyField({ label, value }: { label: string; value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <p className="text-xs text-text-dim mb-1">{label}</p>
      <div className="flex gap-1.5">
        <input readOnly value={value} className="flex-1 text-xs font-mono bg-bg border border-border rounded px-2 py-1.5 text-text-primary" />
        <button
          onClick={async () => {
            await navigator.clipboard.writeText(value);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          }}
          className="text-xs px-2 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
    </div>
  );
}

export default function AccessKeyCreatedModal({
  accessKey,
  userName,
  account,
  onClose,
}: {
  accessKey: IamAccessKeyCreateResult;
  userName: string;
  account: Account;
  onClose: () => void;
}) {
  const [linking, setLinking] = useState(false);
  const [linked, setLinked] = useState(false);
  const [linkError, setLinkError] = useState<string | null>(null);

  async function handleLink() {
    if (
      !confirm(
        `Replace the credentials this console uses for "${account.name}" with this new access key? The console will use it for every AWS call to this account from now on.`
      )
    )
      return;
    setLinking(true);
    setLinkError(null);
    try {
      await api.updateAccount(account.id, { access_key_id: accessKey.access_key_id, secret_access_key: accessKey.secret_access_key });
      setLinked(true);
    } catch (err) {
      setLinkError(err instanceof Error ? err.message : "Couldn't save this as the account's credential.");
    } finally {
      setLinking(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 px-4">
      <div className="w-full max-w-md border border-border rounded bg-surfaceRaised p-5 space-y-4">
        <div>
          <h3 className="text-sm font-medium text-text-primary">Access key created for {userName}</h3>
          <p className="text-xs text-error mt-1">
            The secret access key is shown only once. Copy it now — AWS will never show it again.
          </p>
        </div>

        <CopyField label="Access key ID" value={accessKey.access_key_id} />
        <CopyField label="Secret access key" value={accessKey.secret_access_key} />

        <div className="border-t border-border pt-3">
          {linked ? (
            <p className="text-xs text-running">Saved as this console's credential for {account.name}.</p>
          ) : (
            <>
              <button
                disabled={linking}
                onClick={handleLink}
                className="w-full text-xs py-1.5 rounded border border-signal text-signal hover:bg-signal/10 disabled:opacity-50"
              >
                {linking ? "Saving…" : `Use as this console's credential for "${account.name}"`}
              </button>
              <p className="text-xs text-text-dim mt-1.5">
                Directly wires this key into the account's stored credentials here — no manual copy-paste into the sidebar.
              </p>
              {linkError && <p className="text-xs text-error mt-1.5">{linkError}</p>}
            </>
          )}
        </div>

        <button onClick={onClose} className="w-full text-sm py-1.5 rounded border border-border text-text-secondary hover:text-text-primary">
          Done
        </button>
      </div>
    </div>
  );
}
