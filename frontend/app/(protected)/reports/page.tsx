"use client";

import { useCallback, useEffect, useState } from "react";
import { ReportJob, api } from "@/lib/api";
import { useAuth } from "@/lib/auth-context";
import { useAccountFilter } from "@/lib/account-context";

// Mirrors report_service.SHEETS — what the workbook contains, grouped for reading.
const CONTENTS: { group: string; sheets: string[] }[] = [
  { group: "Overview", sheets: ["Summary (plain-language totals + findings)", "Accounts", "Errors"] },
  { group: "Compute", sheets: ["EC2 Instances", "Auto Scaling Groups", "Launch Templates", "Lambda Functions", "Key Pairs"] },
  { group: "Storage", sheets: ["EBS Volumes", "EBS Snapshots", "AMIs", "Lifecycle Policies", "S3 Buckets"] },
  { group: "Database", sheets: ["RDS Instances", "RDS Clusters", "RDS Snapshots"] },
  { group: "Network", sheets: ["VPCs", "Subnets", "Load Balancers", "Elastic IPs", "NAT Gateways"] },
  { group: "Security & IAM", sheets: ["Security Groups", "Security Group Rules", "IAM Users", "IAM Access Keys", "IAM Groups", "IAM Roles", "IAM Policies"] },
  { group: "Cost", sheets: ["Cost by Service (30d)", "Monthly Cost", "Resource Costs", "Invoices (12 months)"] },
  { group: "Everything else", sheets: ["All Tagged Resources (every AWS service)"] },
];

function formatSize(bytes: number | null) {
  if (!bytes) return "";
  return bytes > 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

function duration(job: ReportJob) {
  const end = job.finished_at ? new Date(job.finished_at) : new Date();
  const secs = Math.max(0, Math.round((end.getTime() - new Date(job.started_at).getTime()) / 1000));
  return secs >= 60 ? `${Math.floor(secs / 60)}m ${secs % 60}s` : `${secs}s`;
}

export default function ReportsPage() {
  const { hasPermission } = useAuth();
  const { accounts } = useAccountFilter();
  const canGenerate = hasPermission("reports.generate");
  const [jobs, setJobs] = useState<ReportJob[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [downloading, setDownloading] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setJobs(await api.listReports());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load reports.");
    }
  }, []);

  useEffect(() => {
    if (canGenerate) load();
  }, [canGenerate, load]);

  const running = jobs.find((j) => j.status === "running") ?? null;
  const runningId = running?.id;

  // Poll only while a job is running.
  useEffect(() => {
    if (!runningId) return;
    const t = setInterval(load, 2000);
    return () => clearInterval(t);
  }, [runningId, load]);

  async function generate() {
    setStarting(true);
    setError(null);
    try {
      const job = await api.startReport();
      setJobs((prev) => [job, ...prev.filter((j) => j.id !== job.id)]);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't start the report.");
    } finally {
      setStarting(false);
    }
  }

  async function download(job: ReportJob) {
    setDownloading(job.id);
    try {
      const blob = await api.downloadReport(job.id);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = job.filename ?? "aws-estate-report.xlsx";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't download the report.");
    } finally {
      setDownloading(null);
    }
  }

  if (!canGenerate) {
    return <p className="text-sm text-text-secondary">You don’t have permission to generate reports. Ask an admin for “reports.generate”.</p>;
  }

  const pct = running ? Math.round((running.done / Math.max(1, running.total)) * 100) : 0;

  return (
    <div className="max-w-5xl">
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Estate Report</h2>
          <p className="text-xs text-text-dim mt-0.5">
            One Excel workbook covering all {accounts.length} accounts and every enabled region — technical detail, security and cost.
          </p>
        </div>
        <button
          onClick={generate}
          disabled={starting || !!running}
          className="text-sm px-4 py-2 rounded bg-signal text-bg font-medium disabled:opacity-50 whitespace-nowrap"
        >
          {running ? "Generating…" : starting ? "Starting…" : "Generate report"}
        </button>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {running && (
        <div className="border border-signal/40 rounded p-4 mb-6">
          <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
            <p className="text-sm text-text-primary">
              Collecting <span className="text-signal">{running.step}</span>
            </p>
            <p className="text-xs text-text-dim font-mono">
              {running.done}/{running.total} · {duration(running)}
            </p>
          </div>
          <div className="h-1.5 rounded bg-surfaceRaised overflow-hidden">
            <div className="h-full bg-signal transition-all duration-500" style={{ width: `${pct}%` }} />
          </div>
          <p className="text-xs text-text-dim mt-2">
            Usually takes 1–3 minutes. You can leave this page — the report keeps building and will be listed here.
          </p>
        </div>
      )}

      <div className="border border-border rounded p-4 mb-6">
        <h3 className="text-sm font-medium text-text-primary mb-3">Recent reports</h3>
        {jobs.length === 0 ? (
          <p className="text-xs text-text-dim">No reports yet. Click “Generate report” to build one.</p>
        ) : (
          <div className="divide-y divide-border/60">
            {jobs.map((job) => (
              <div key={job.id} className="flex flex-wrap items-center justify-between gap-3 py-2.5">
                <div className="min-w-0">
                  <p className="text-sm text-text-primary truncate">{job.filename ?? "Estate report"}</p>
                  <p className="text-xs text-text-dim">
                    {new Date(job.started_at).toLocaleString()} · by {job.requested_by} · {duration(job)}
                    {job.size_bytes ? ` · ${formatSize(job.size_bytes)}` : ""}
                  </p>
                  {job.status === "failed" && <p className="text-xs text-error mt-0.5">Failed: {job.error}</p>}
                </div>
                {job.status === "done" ? (
                  <button
                    onClick={() => download(job)}
                    disabled={downloading === job.id}
                    className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
                  >
                    {downloading === job.id ? "Downloading…" : "Download XLSX"}
                  </button>
                ) : (
                  <span className={`text-xs ${job.status === "failed" ? "text-error" : "text-pending"}`}>
                    {job.status === "failed" ? "Failed" : "In progress"}
                  </span>
                )}
              </div>
            ))}
          </div>
        )}
        <p className="text-xs text-text-dim mt-3">Reports are kept for 6 hours on the server, then need regenerating.</p>
      </div>

      <div className="border border-border rounded p-4">
        <h3 className="text-sm font-medium text-text-primary mb-1">What’s in the workbook</h3>
        <p className="text-xs text-text-dim mb-4">
          Read-only — nothing in AWS is changed. Cost sheets use the cached Cost Explorer data, so generating a report costs nothing.
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {CONTENTS.map((c) => (
            <div key={c.group}>
              <p className="text-[11px] font-medium uppercase tracking-wider text-text-dim mb-1.5">{c.group}</p>
              <ul className="space-y-1">
                {c.sheets.map((s) => (
                  <li key={s} className="text-xs text-text-secondary">
                    {s}
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
