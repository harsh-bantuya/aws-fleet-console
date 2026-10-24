import { ResourceBilling } from "./api";

export function resourceBillingRowFor(
  rows: ResourceBilling[],
  accountId: number,
  service: "EC2" | "RDS"
): ResourceBilling | null {
  return rows.find((r) => r.account_id === accountId && r.service === service) ?? null;
}

export function actualCostFor(
  rows: ResourceBilling[],
  accountId: number,
  service: "EC2" | "RDS",
  resourceId: string
): number | null {
  const row = resourceBillingRowFor(rows, accountId, service);
  if (!row || !row.available) return null;
  return row.by_resource[resourceId] ?? null;
}
