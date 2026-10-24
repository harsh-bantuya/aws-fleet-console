"use client";

import { useEffect, useState, useCallback } from "react";
import InstanceTable from "@/components/InstanceTable";
import { Instance, ResourceBilling, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";
import { resourceBillingRowFor } from "@/lib/resource-billing";

export default function Home() {
  const { accounts, selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const [instances, setInstances] = useState<Instance[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [resourceBilling, setResourceBilling] = useState<ResourceBilling[]>([]);
  const [refreshingActual, setRefreshingActual] = useState(false);

  const loadInstances = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setInstances(await api.listAllInstances());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load instances.");
    } finally {
      setLoading(false);
    }
  }, []);

  const loadResourceBilling = useCallback(async () => {
    try {
      setResourceBilling((await api.resourceBillingSummary()).filter((r) => r.service === "EC2"));
    } catch {
      // cache-only endpoint; ignore failures here, actual-cost column just falls back to the estimate
    }
  }, []);

  useEffect(() => {
    loadInstances();
    loadResourceBilling();
  }, [loadInstances, loadResourceBilling]);

  async function handleRefreshActual() {
    if (selectedAccountId === "all") return;
    if (
      !confirm(
        "Fetch real per-instance costs from AWS Cost Explorer for this account? This calls a billed API (~$0.01) and only works if you've enabled resource-level data in this account's Billing console preferences. Shows the last 14 days only."
      )
    )
      return;
    setRefreshingActual(true);
    try {
      const row = await api.refreshResourceBilling(selectedAccountId, "ec2");
      setResourceBilling((prev) => [...prev.filter((r) => !(r.account_id === row.account_id && r.service === "EC2")), row]);
      if (!row.available) alert(row.note ?? "Resource-level data isn't available for this account yet.");
    } catch (err) {
      alert(err instanceof Error ? err.message : "Couldn't refresh actual costs.");
    } finally {
      setRefreshingActual(false);
    }
  }

  const visibleInstances =
    selectedAccountId === "all" ? instances : instances.filter((i) => i.account_id === selectedAccountId);

  const actualCostRow =
    selectedAccountId === "all" ? null : resourceBillingRowFor(resourceBilling, selectedAccountId, "EC2");

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">
            {selectedAccountId === "all" ? "All accounts" : accounts.find((a) => a.id === selectedAccountId)?.name}
          </h2>
          <p className="text-xs text-text-dim mt-0.5">
            {visibleInstances.length} instances
            {actualCostRow && (
              <>
                {" · "}
                actual costs {actualCostRow.available ? "available" : "unavailable"} as of{" "}
                {new Date(actualCostRow.fetched_at).toLocaleString()}
              </>
            )}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={loadInstances}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            Refresh
          </button>
          <ExportButton
            name="EC2 instances"
            rows={visibleInstances.filter((i) => i.instance_id !== "ERROR")}
            columns={[
              { header: "Name", value: (i) => i.name },
              { header: "Instance ID", value: (i) => i.instance_id },
              { header: "Region", value: (i) => i.region },
              { header: "Type", value: (i) => i.instance_type },
              { header: "State", value: (i) => i.state },
              { header: "Private IP", value: (i) => i.private_ip },
              { header: "Public IP", value: (i) => i.public_ip },
              { header: "Key pair", value: (i) => i.key_name },
              { header: "Est. hourly (USD)", value: (i) => i.estimated_hourly_cost },
              { header: "Est. monthly (USD)", value: (i) => i.estimated_monthly_cost },
            ]}
          />
          {hasPermission("billing.refresh") && (
            <button
              disabled={selectedAccountId === "all" || refreshingActual}
              onClick={handleRefreshActual}
              title={selectedAccountId === "all" ? "Select a single account to fetch its actual per-instance costs" : undefined}
              className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal disabled:opacity-50"
            >
              {refreshingActual ? "Refreshing…" : "Refresh actual costs (calls AWS)"}
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Loading instances…</p>
      ) : accounts.length === 0 ? (
        <p className="text-sm text-text-secondary">Add an AWS account from the sidebar to see its EC2 instances here.</p>
      ) : (
        <InstanceTable instances={visibleInstances} onChanged={loadInstances} resourceBilling={resourceBilling} />
      )}
    </div>
  );
}
