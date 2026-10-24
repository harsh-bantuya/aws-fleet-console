"use client";

import { useState } from "react";
import { Invoice, api } from "@/lib/api";

function monthValue(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
}

// Last 12 billing months, current month included.
function defaultRange(): { start: string; end: string } {
  const now = new Date();
  return { start: monthValue(new Date(now.getFullYear(), now.getMonth() - 11, 1)), end: monthValue(now) };
}

// "YYYY-MM" month inputs → the backend's half-open [start, end) date range; the
// backend splits it into one query per billing month.
function toDateRange(start: string, end: string): { start: string; end: string } {
  const [ey, em] = end.split("-").map(Number);
  return { start: `${start}-01`, end: monthValue(new Date(ey, em, 1)) + "-01" };
}

function billingPeriod(inv: Invoice): string {
  if (!inv.billing_month || !inv.billing_year) return "—";
  return new Date(inv.billing_year, inv.billing_month - 1, 1).toLocaleString(undefined, { month: "short", year: "numeric" });
}

// Live AWS Invoicing API — not cached, so it only loads when asked. The call itself
// is free (unlike Cost Explorer), but it fans out to every account at once.
export default function InvoicesPanel({ selectedAccountId }: { selectedAccountId: number | "all" }) {
  const [{ start, end }, setRange] = useState(defaultRange);
  const [invoices, setInvoices] = useState<Invoice[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [downloading, setDownloading] = useState<string | null>(null);
  const [zipping, setZipping] = useState(false);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      if (!start || !end || start > end) throw new Error("Pick a start month on or before the end month.");
      const range = toDateRange(start, end);
      setInvoices(await api.listInvoices(range.start, range.end));
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load invoices.");
    } finally {
      setLoading(false);
    }
  }

  async function downloadAll() {
    if (!start || !end || start > end) {
      setError("Pick a start month on or before the end month.");
      return;
    }
    setZipping(true);
    setError(null);
    try {
      const range = toDateRange(start, end);
      const blob = await api.downloadInvoicesZip(range.start, range.end, selectedAccountId === "all" ? undefined : selectedAccountId);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `aws-invoices_${start}_to_${end}.zip`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't build the invoice ZIP.");
    } finally {
      setZipping(false);
    }
  }

  async function download(inv: Invoice) {
    const key = `${inv.account_id}:${inv.invoice_id}`;
    // Open the tab synchronously so the popup blocker treats it as a user action,
    // then point it at the presigned AWS URL once we have it.
    const tab = window.open("", "_blank");
    setDownloading(key);
    try {
      const pdf = await api.getInvoicePdf(inv.account_id, inv.invoice_id);
      if (!pdf.document_url) throw new Error("AWS returned no download link for this invoice.");
      if (tab) tab.location.href = pdf.document_url;
      else window.location.href = pdf.document_url;
    } catch (err) {
      tab?.close();
      alert(err instanceof Error ? err.message : "Couldn't download invoice.");
    } finally {
      setDownloading(null);
    }
  }

  const scoped = (invoices ?? []).filter((i) => selectedAccountId === "all" || i.account_id === selectedAccountId);
  const failed = scoped.filter((i) => i.invoice_id === "ERROR");
  const rows = scoped
    .filter((i) => i.invoice_id !== "ERROR")
    .sort((a, b) => b.issued_date.localeCompare(a.issued_date) || a.account_name.localeCompare(b.account_name));

  return (
    <div className="border border-border rounded p-4 mb-6">
      <div className="flex items-center justify-between mb-3 gap-3 flex-wrap">
        <div>
          <h3 className="text-sm font-medium text-text-primary">Invoices</h3>
          <p className="text-xs text-text-dim mt-0.5">Official AWS invoices (PDF), fetched live for every account with billing access</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <input
            type="month"
            value={start}
            onChange={(e) => setRange((r) => ({ ...r, start: e.target.value }))}
            className="text-xs bg-surface border border-border rounded px-2 py-1.5 text-text-primary"
          />
          <span className="text-xs text-text-dim">to</span>
          <input
            type="month"
            value={end}
            onChange={(e) => setRange((r) => ({ ...r, end: e.target.value }))}
            className="text-xs bg-surface border border-border rounded px-2 py-1.5 text-text-primary"
          />
          <button
            onClick={load}
            disabled={loading}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50 whitespace-nowrap"
          >
            {loading ? "Loading…" : invoices ? "Reload invoices" : "Load invoices"}
          </button>
          <button
            onClick={downloadAll}
            disabled={zipping}
            title="One folder per account, files named Mon-YYYY.pdf"
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50 whitespace-nowrap"
          >
            {zipping ? "Building ZIP…" : "Download all (ZIP)"}
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-error mb-3">{error}</p>}

      {invoices === null ? (
        !loading && <p className="text-xs text-text-dim">Click “Load invoices” to fetch them from AWS.</p>
      ) : (
        <>
          {rows.length === 0 ? (
            <p className="text-xs text-text-secondary">No invoices found in this date range.</p>
          ) : (
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-text-dim border-b border-border/60">
                  <th className="font-normal py-1.5 pr-4">Account</th>
                  <th className="font-normal py-1.5 pr-4">Invoice</th>
                  <th className="font-normal py-1.5 pr-4">Period</th>
                  <th className="font-normal py-1.5 pr-4">Issued</th>
                  <th className="font-normal py-1.5 pr-4">Due</th>
                  <th className="font-normal py-1.5 pr-4 text-right">Amount</th>
                  <th className="font-normal py-1.5 text-right"></th>
                </tr>
              </thead>
              <tbody>
                {rows.map((inv) => {
                  const key = `${inv.account_id}:${inv.invoice_id}`;
                  return (
                    <tr key={key} className="border-b border-border/40">
                      <td className="py-1.5 pr-4 text-text-secondary">{inv.account_name}</td>
                      <td className="py-1.5 pr-4 text-text-secondary font-mono">{inv.invoice_id}</td>
                      <td className="py-1.5 pr-4 text-text-secondary">{billingPeriod(inv)}</td>
                      <td className="py-1.5 pr-4 text-text-secondary">{new Date(inv.issued_date).toLocaleDateString()}</td>
                      <td className="py-1.5 pr-4 text-text-secondary">
                        {inv.due_date ? new Date(inv.due_date).toLocaleDateString() : "—"}
                      </td>
                      <td className="py-1.5 pr-4 text-right text-text-secondary font-mono">
                        {inv.total_amount !== null ? `${inv.currency ?? ""} ${inv.total_amount.toFixed(2)}` : "—"}
                      </td>
                      <td className="py-1.5 text-right">
                        <button
                          onClick={() => download(inv)}
                          disabled={downloading === key}
                          className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
                        >
                          {downloading === key ? "Preparing…" : "Download PDF"}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}

          {failed.length > 0 && (
            <details className="mt-4">
              <summary className="text-xs text-error cursor-pointer">
                {failed.length} account{failed.length === 1 ? "" : "s"} couldn’t be fetched — show why
              </summary>
              <ul className="mt-2 space-y-1.5">
                {failed.map((f) => (
                  <li key={f.account_id} className="text-xs text-text-secondary">
                    <span className="text-text-primary">{f.account_name}</span>: {f.tax_authority_status}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </>
      )}
    </div>
  );
}
