/**
 * CSV export for every list in the app. Built client-side from the rows the page already
 * has (so it matches what's on screen — account scope and filters included), with a UTF-8
 * BOM so Excel opens non-ASCII names correctly.
 */

export type Column<T> = { header: string; value: (row: T) => unknown };

function cell(value: unknown): string {
  if (value === null || value === undefined) return "";
  let text: string;
  if (typeof value === "boolean") text = value ? "yes" : "no";
  else if (Array.isArray(value)) text = value.map((v) => (typeof v === "object" ? JSON.stringify(v) : String(v))).join("; ");
  else if (typeof value === "object") text = JSON.stringify(value);
  else text = String(value);
  // Names, tags, and descriptions come from AWS and anyone with access can set them; a value
  // starting with = + - @ would run as a formula when opened in Excel/Sheets. Numbers are safe.
  if (typeof value === "string" && /^[=+\-@\t\r]/.test(text)) text = `'${text}`;
  return /[",\n\r]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

export function toCsv<T>(columns: Column<T>[], rows: T[]): string {
  const lines = [columns.map((c) => cell(c.header)).join(",")];
  for (const row of rows) lines.push(columns.map((c) => cell(c.value(row))).join(","));
  return "﻿" + lines.join("\r\n") + "\r\n";
}

export function exportFilename(name: string, scope: string) {
  const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  const stamp = new Date().toISOString().slice(0, 16).replace("T", "_").replace(":", "");
  return `${slug(name)}_${slug(scope)}_${stamp}.csv`;
}

export function downloadText(text: string, filename: string, type = "text/csv;charset=utf-8") {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
