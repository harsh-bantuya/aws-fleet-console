"use client";

import { Column, downloadText, exportFilename, toCsv } from "@/lib/export";
import { useAccountFilter } from "@/lib/account-context";
import { api } from "@/lib/api";

type AccountScoped = { account_id: number; account_name?: string };

/**
 * Downloads `rows` as CSV. Rows that carry `account_id` automatically get Account and
 * AWS account ID columns first — with many clients' accounts side by side, an export
 * without them is ambiguous. Pass exactly what the list shows (scope + filters applied).
 */
export default function ExportButton<T>({
  name,
  rows,
  columns,
  label = "Export CSV",
  className = "",
}: {
  name: string;
  rows: T[];
  columns: Column<T>[];
  label?: string;
  className?: string;
}) {
  const { accounts, selectedAccountId } = useAccountFilter();

  function handleExport() {
    const awsId = new Map(accounts.map((a) => [a.id, a.aws_account_id]));
    const first = rows[0] as unknown as AccountScoped | undefined;
    const scoped = first !== undefined && typeof first === "object" && first !== null && "account_id" in first;
    const accountCols: Column<T>[] = scoped
      ? [
          { header: "Account", value: (r) => (r as unknown as AccountScoped).account_name },
          { header: "AWS account ID", value: (r) => awsId.get((r as unknown as AccountScoped).account_id) },
        ]
      : [];
    const scope = selectedAccountId === "all" ? "all-accounts" : accounts.find((a) => a.id === selectedAccountId)?.name ?? "account";
    downloadText(toCsv([...accountCols, ...columns], rows), exportFilename(name, scope));
    // Recorded in the Activity Log (the audit middleware logs this POST). Best-effort: the
    // download already happened, so a failure here mustn't surface as an export error.
    api.recordExport({ module: name, rows: rows.length, scope }).catch(() => {});
  }

  return (
    <button
      onClick={handleExport}
      disabled={rows.length === 0}
      title={rows.length === 0 ? "Nothing to export" : `Download ${rows.length} row${rows.length === 1 ? "" : "s"} as CSV`}
      className={`text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50 ${className}`}
    >
      {label}
    </button>
  );
}
