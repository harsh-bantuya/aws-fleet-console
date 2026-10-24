"use client";

import { useState } from "react";
import { Instance, ResourceBilling, api } from "@/lib/api";
import { useBillSelection, BillItem } from "@/lib/bill-selection-context";
import { actualCostFor } from "@/lib/resource-billing";
import { useAuth } from "@/lib/auth-context";

const STATE_COLOR: Record<string, string> = {
  running: "bg-running",
  stopped: "bg-stopped",
  pending: "bg-pending",
  stopping: "bg-pending",
  terminated: "bg-text-dim",
  error: "bg-error",
};

export default function InstanceTable({
  instances,
  onChanged,
  resourceBilling = [],
}: {
  instances: Instance[];
  onChanged: () => void;
  resourceBilling?: ResourceBilling[];
}) {
  const [pending, setPending] = useState<string | null>(null);
  const { isSelected, toggle } = useBillSelection();
  const { hasPermission } = useAuth();
  const canStartStop = hasPermission("ec2.start_stop");

  function rowKey(inst: Instance) {
    return `ec2-${inst.account_id}-${inst.region}-${inst.instance_id}`;
  }

  function toBillItem(inst: Instance): BillItem {
    return {
      key: rowKey(inst),
      kind: "EC2",
      identifier: inst.instance_id,
      accountName: inst.account_name,
      region: inst.region,
      hourlyCost: inst.estimated_hourly_cost,
      monthlyCost: inst.estimated_monthly_cost,
    };
  }

  async function handleAction(inst: Instance, action: "start" | "stop") {
    setPending(inst.instance_id);
    try {
      if (action === "start") await api.startInstance(inst.account_id, inst.region, inst.instance_id);
      else await api.stopInstance(inst.account_id, inst.region, inst.instance_id);
      onChanged();
    } finally {
      setPending(null);
    }
  }

  if (instances.length === 0) {
    return (
      <div className="text-center py-16 text-text-secondary text-sm">
        No instances found for the accounts and regions you've registered.
      </div>
    );
  }

  return (
    <table className="w-full text-sm">
      <thead>
        <tr className="text-left text-text-dim border-b border-border">
          <th className="font-normal py-2 pr-2 w-8"></th>
          <th className="font-normal py-2 pr-4">Instance</th>
          <th className="font-normal py-2 pr-4">Account</th>
          <th className="font-normal py-2 pr-4">Region</th>
          <th className="font-normal py-2 pr-4">Type</th>
          <th className="font-normal py-2 pr-4">State</th>
          <th className="font-normal py-2 pr-4">Private IP</th>
          <th className="font-normal py-2 pr-4">Public IP</th>
          <th className="font-normal py-2 pr-4">Billing (est.)</th>
          <th className="font-normal py-2"></th>
        </tr>
      </thead>
      <tbody>
        {instances.map((inst) => (
          <tr key={rowKey(inst)} data-search-key={rowKey(inst)} className="border-b border-border/60">
            <td className="py-2.5 pr-2">
              <input
                type="checkbox"
                checked={isSelected(rowKey(inst))}
                onChange={() => toggle(toBillItem(inst))}
                className="align-middle"
              />
            </td>
            <td className="py-2.5 pr-4">
              <div className="text-text-primary">{inst.name ?? "—"}</div>
              <div className="text-xs text-text-dim font-mono">{inst.instance_id}</div>
            </td>
            <td className="py-2.5 pr-4 text-text-secondary">{inst.account_name}</td>
            <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{inst.region}</td>
            <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{inst.instance_type}</td>
            <td className="py-2.5 pr-4">
              <span className="inline-flex items-center gap-1.5">
                <span className={`w-1.5 h-1.5 rounded-full ${STATE_COLOR[inst.state] ?? "bg-text-dim"}`} />
                <span className="text-text-secondary">{inst.state}</span>
              </span>
            </td>
            <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{inst.private_ip ?? "—"}</td>
            <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">{inst.public_ip ?? "—"}</td>
            <td className="py-2.5 pr-4 text-text-secondary font-mono text-xs">
              {(() => {
                const actual = actualCostFor(resourceBilling, inst.account_id, "EC2", inst.instance_id);
                return (
                  <>
                    {actual !== null && <div className="text-text-primary">${actual.toFixed(2)} actual (14d)</div>}
                    <div>
                      ${inst.estimated_hourly_cost.toFixed(4)}/hr · ${inst.estimated_monthly_cost.toFixed(2)}/mo est.
                    </div>
                  </>
                );
              })()}
            </td>
            <td className="py-2.5 text-right">
              {canStartStop && inst.state === "running" && (
                <button
                  disabled={pending === inst.instance_id}
                  onClick={() => handleAction(inst, "stop")}
                  className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-error hover:text-error disabled:opacity-50"
                >
                  Stop
                </button>
              )}
              {canStartStop && inst.state === "stopped" && (
                <button
                  disabled={pending === inst.instance_id}
                  onClick={() => handleAction(inst, "start")}
                  className="text-xs px-2 py-1 rounded border border-border text-text-secondary hover:border-running hover:text-running disabled:opacity-50"
                >
                  Start
                </button>
              )}
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}
