"use client";

import { useState } from "react";
import { useBillSelection } from "@/lib/bill-selection-context";

export default function BillReportBar() {
  const { items, clear, totalHourly, totalMonthly } = useBillSelection();
  const [open, setOpen] = useState(false);

  if (items.length === 0) return null;

  return (
    <>
      <div className="fixed bottom-0 left-0 right-0 lg:left-64 z-40 border-t border-border bg-bg/95 backdrop-blur px-4 sm:px-6 py-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-text-secondary">
          {items.length} resource{items.length === 1 ? "" : "s"} selected · est.{" "}
          <span className="font-mono text-text-primary">${totalMonthly.toFixed(2)}/mo</span>
        </span>
        <div className="flex flex-wrap gap-2">
          <button
            onClick={clear}
            className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
          >
            Clear selection
          </button>
          <button
            onClick={() => setOpen(true)}
            className="text-xs px-3 py-1.5 rounded bg-signal text-bg font-medium"
          >
            Get bill report
          </button>
        </div>
      </div>

      {open && (
        <div className="fixed inset-0 z-50 bg-black/50 flex items-center justify-center p-4 sm:p-6" onClick={() => setOpen(false)}>
          <div
            className="bg-bg border border-border rounded max-w-lg w-full max-h-[80vh] overflow-auto"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b border-border flex items-center justify-between">
              <h3 className="text-sm font-medium text-text-primary">Bill report — selected resources</h3>
              <button onClick={() => setOpen(false)} className="text-xs text-text-dim hover:text-text-primary">
                Close
              </button>
            </div>
            <table className="w-full text-xs">
              <thead>
                <tr className="text-left text-text-dim border-b border-border">
                  <th className="font-normal py-2 pl-4 pr-2">Resource</th>
                  <th className="font-normal py-2 pr-2">Account</th>
                  <th className="font-normal py-2 pr-2">Region</th>
                  <th className="font-normal py-2 pr-2 text-right">Est. $/hr</th>
                  <th className="font-normal py-2 pr-4 text-right">Est. $/mo</th>
                </tr>
              </thead>
              <tbody>
                {items.map((i) => (
                  <tr key={i.key} className="border-b border-border/60">
                    <td className="py-2 pl-4 pr-2">
                      <span className="text-text-dim mr-1">{i.kind}</span>
                      <span className="font-mono text-text-primary">{i.identifier}</span>
                    </td>
                    <td className="py-2 pr-2 text-text-secondary">{i.accountName}</td>
                    <td className="py-2 pr-2 text-text-secondary font-mono">{i.region}</td>
                    <td className="py-2 pr-2 text-right font-mono text-text-secondary">{i.hourlyCost.toFixed(4)}</td>
                    <td className="py-2 pr-4 text-right font-mono text-text-secondary">{i.monthlyCost.toFixed(2)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td colSpan={3} className="py-2 pl-4 pr-2 text-text-dim">
                    Total
                  </td>
                  <td className="py-2 pr-2 text-right font-mono text-text-primary">{totalHourly.toFixed(4)}</td>
                  <td className="py-2 pr-4 text-right font-mono text-text-primary">{totalMonthly.toFixed(2)}</td>
                </tr>
              </tfoot>
            </table>
            <p className="text-xs text-text-dim px-4 py-3 border-t border-border">
              Estimated from on-demand pricing rates, not a live AWS Cost Explorer figure — see the Billing page for actual account spend.
            </p>
          </div>
        </div>
      )}
    </>
  );
}
