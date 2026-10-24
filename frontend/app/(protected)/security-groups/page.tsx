"use client";

import { useEffect, useState, useCallback } from "react";
import { SecurityGroup, SgRule, api } from "@/lib/api";
import ExportButton from "@/components/ExportButton";
import { useExpandOnSearchFocus } from "@/lib/search-context";
import { useAccountFilter } from "@/lib/account-context";
import { useAuth } from "@/lib/auth-context";

const PROTOCOLS = [
  { value: "tcp", label: "TCP" },
  { value: "udp", label: "UDP" },
  { value: "icmp", label: "ICMP" },
  { value: "-1", label: "All traffic" },
];

const OPEN_CIDRS = ["0.0.0.0/0", "::/0"];

const emptyRuleForm = { direction: "ingress" as "ingress" | "egress", protocol: "tcp", from_port: 443, to_port: 443, cidr: "", description: "" };

export default function SecurityGroupsPage() {
  const { selectedAccountId } = useAccountFilter();
  const { hasPermission } = useAuth();
  const canManage = hasPermission("security_groups.manage");
  const [groups, setGroups] = useState<SecurityGroup[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [ruleFormFor, setRuleFormFor] = useState<string | null>(null);
  const [ruleForm, setRuleForm] = useState(emptyRuleForm);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      setGroups(await api.listAllSecurityGroups());
    } catch (err) {
      setError(err instanceof Error ? err.message : "Couldn't load security groups.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const visible = selectedAccountId === "all" ? groups : groups.filter((g) => g.account_id === selectedAccountId);

  function groupKey(g: SecurityGroup) {
    return `${g.account_id}-${g.region}-${g.group_id}`;
  }

  useExpandOnSearchFocus(setExpanded, (k) => groups.some((x) => groupKey(x) === k));

  async function handleAddRule(e: React.FormEvent, g: SecurityGroup) {
    e.preventDefault();
    setFormError(null);
    try {
      await api.addSecurityGroupRule(g.account_id, g.region, g.group_id, {
        ...ruleForm,
        from_port: ruleForm.protocol === "-1" ? undefined : ruleForm.from_port,
        to_port: ruleForm.protocol === "-1" ? undefined : ruleForm.to_port,
      });
      setRuleFormFor(null);
      setRuleForm(emptyRuleForm);
      load();
    } catch (err) {
      setFormError(err instanceof Error ? err.message : "Couldn't add the rule.");
    }
  }

  async function handleRevoke(g: SecurityGroup, rule: SgRule, direction: "ingress" | "egress") {
    if (rule.cidr === null) {
      alert("This rule references another security group, not a CIDR — revoke it from the AWS console.");
      return;
    }
    if (!confirm(`Revoke ${direction} rule ${rule.protocol}:${rule.from_port ?? "*"}-${rule.to_port ?? "*"} from ${rule.cidr}?`)) return;
    await api.revokeSecurityGroupRule(g.account_id, g.region, g.group_id, {
      direction,
      protocol: rule.protocol,
      from_port: rule.from_port ?? undefined,
      to_port: rule.to_port ?? undefined,
      cidr: rule.cidr,
      description: rule.description ?? undefined,
    });
    load();
  }

  function RuleTable({ rules, g, direction }: { rules: SgRule[]; g: SecurityGroup; direction: "ingress" | "egress" }) {
    if (rules.length === 0) return <p className="text-xs text-text-dim">No {direction} rules.</p>;
    return (
      <table className="w-full text-xs">
        <thead>
          <tr className="text-left text-text-dim border-b border-border/60">
            <th className="font-normal py-1.5 pr-4">Protocol</th>
            <th className="font-normal py-1.5 pr-4">Ports</th>
            <th className="font-normal py-1.5 pr-4">CIDR</th>
            <th className="font-normal py-1.5 pr-4">Description</th>
            <th className="font-normal py-1.5"></th>
          </tr>
        </thead>
        <tbody>
          {rules.map((r, idx) => (
            <tr key={idx} className="border-b border-border/40">
              <td className="py-1.5 pr-4 text-text-secondary">{r.protocol === "-1" ? "All" : r.protocol}</td>
              <td className="py-1.5 pr-4 text-text-secondary font-mono">
                {r.from_port === null && r.to_port === null ? "All" : `${r.from_port}-${r.to_port}`}
              </td>
              <td className="py-1.5 pr-4 font-mono">
                {r.cidr ? (
                  <span className={OPEN_CIDRS.includes(r.cidr) ? "text-error" : "text-text-secondary"}>
                    {r.cidr}
                    {OPEN_CIDRS.includes(r.cidr) && " (open to internet)"}
                  </span>
                ) : (
                  <span className="text-text-dim">—</span>
                )}
              </td>
              <td className="py-1.5 pr-4 text-text-secondary">{r.description ?? "—"}</td>
              <td className="py-1.5 text-right">
                {canManage && (
                  <button
                    onClick={() => handleRevoke(g, r, direction)}
                    className="text-xs px-2 py-0.5 rounded border border-border text-text-secondary hover:border-error hover:text-error"
                  >
                    Revoke
                  </button>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    );
  }

  return (
    <div>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div>
          <h2 className="text-base font-medium text-text-primary">Security Groups</h2>
          <p className="text-xs text-text-dim mt-0.5">{visible.length} groups — IP whitelisting for inbound/outbound access</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <ExportButton
            name="Security group rules"
            label="Export rules CSV"
            rows={visible
              .filter((g) => g.group_id !== "ERROR")
              .flatMap((g) => [
                ...g.inbound_rules.map((r) => ({ ...g, direction: "inbound", rule: r as SgRule | null })),
                ...g.outbound_rules.map((r) => ({ ...g, direction: "outbound", rule: r as SgRule | null })),
                ...(g.inbound_rules.length + g.outbound_rules.length === 0 ? [{ ...g, direction: "", rule: null as SgRule | null }] : []),
              ])}
            columns={[
              { header: "Group name", value: (x) => x.group_name },
              { header: "Group ID", value: (x) => x.group_id },
              { header: "Region", value: (x) => x.region },
              { header: "VPC", value: (x) => x.vpc_id },
              { header: "Direction", value: (x) => x.direction },
              { header: "Protocol", value: (x) => (x.rule ? (x.rule.protocol === "-1" ? "all" : x.rule.protocol) : null) },
              { header: "Ports", value: (x) => (x.rule ? (x.rule.from_port === null ? "all" : x.rule.from_port === x.rule.to_port ? x.rule.from_port : `${x.rule.from_port}-${x.rule.to_port}`) : null) },
              { header: "CIDR", value: (x) => x.rule?.cidr },
              { header: "Rule description", value: (x) => x.rule?.description },
            ]}
          />
          <button onClick={load} className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal">
            Refresh
          </button>
        </div>
      </div>

      {error && <p className="text-sm text-error mb-4">{error}</p>}

      {loading ? (
        <p className="text-sm text-text-dim">Loading security groups…</p>
      ) : visible.length === 0 ? (
        <p className="text-sm text-text-secondary">No security groups found.</p>
      ) : (
        <div className="space-y-2">
          {visible.map((g) => {
            const key = groupKey(g);
            const isOpen = expanded === key;
            return (
              <div key={key} data-search-key={key} className="border border-border rounded">
                <button
                  onClick={() => setExpanded(isOpen ? null : key)}
                  className="w-full flex items-center justify-between px-4 py-2.5 text-left"
                >
                  <div>
                    <span className="text-sm text-text-primary">{g.group_name}</span>
                    <span className="text-xs text-text-dim font-mono ml-2">{g.group_id}</span>
                  </div>
                  <div className="text-xs text-text-dim">
                    {g.account_name} · {g.region}
                  </div>
                </button>
                {isOpen && (
                  <div className="px-4 pb-4 border-t border-border pt-3 space-y-4">
                    {g.description && <p className="text-xs text-text-dim">{g.description}</p>}

                    <div>
                      <p className="text-xs text-text-secondary font-medium mb-1.5">Inbound</p>
                      <RuleTable rules={g.inbound_rules} g={g} direction="ingress" />
                    </div>
                    <div>
                      <p className="text-xs text-text-secondary font-medium mb-1.5">Outbound</p>
                      <RuleTable rules={g.outbound_rules} g={g} direction="egress" />
                    </div>

                    {canManage && (ruleFormFor === key ? (
                      <form onSubmit={(e) => handleAddRule(e, g)} className="space-y-2 max-w-md border-t border-border pt-3">
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                          <select
                            value={ruleForm.direction}
                            onChange={(e) => setRuleForm({ ...ruleForm, direction: e.target.value as "ingress" | "egress" })}
                            className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
                          >
                            <option value="ingress">Inbound</option>
                            <option value="egress">Outbound</option>
                          </select>
                          <select
                            value={ruleForm.protocol}
                            onChange={(e) => setRuleForm({ ...ruleForm, protocol: e.target.value })}
                            className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
                          >
                            {PROTOCOLS.map((p) => (
                              <option key={p.value} value={p.value}>
                                {p.label}
                              </option>
                            ))}
                          </select>
                        </div>
                        {ruleForm.protocol !== "-1" && (
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                            <input
                              type="number"
                              placeholder="From port"
                              value={ruleForm.from_port}
                              onChange={(e) => setRuleForm({ ...ruleForm, from_port: Number(e.target.value) })}
                              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
                            />
                            <input
                              type="number"
                              placeholder="To port"
                              value={ruleForm.to_port}
                              onChange={(e) => setRuleForm({ ...ruleForm, to_port: Number(e.target.value) })}
                              className="text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary"
                            />
                          </div>
                        )}
                        <input
                          required
                          placeholder="CIDR (e.g. 203.0.113.4/32)"
                          value={ruleForm.cidr}
                          onChange={(e) => setRuleForm({ ...ruleForm, cidr: e.target.value })}
                          className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim font-mono"
                        />
                        <input
                          placeholder="Description (optional)"
                          value={ruleForm.description}
                          onChange={(e) => setRuleForm({ ...ruleForm, description: e.target.value })}
                          className="w-full text-sm bg-bg border border-border rounded px-2 py-1.5 text-text-primary placeholder:text-text-dim"
                        />
                        {OPEN_CIDRS.includes(ruleForm.cidr.trim()) && (
                          <p className="text-xs text-error bg-error/10 border border-error/30 rounded px-3 py-2">
                            {ruleForm.cidr.trim()} opens this port to the entire internet, not just a whitelisted IP.
                          </p>
                        )}
                        {formError && <p className="text-xs text-error">{formError}</p>}
                        <div className="flex flex-wrap gap-2">
                          <button type="submit" className="text-sm py-1.5 px-4 rounded bg-signal text-bg font-medium">
                            Add rule
                          </button>
                          <button
                            type="button"
                            onClick={() => setRuleFormFor(null)}
                            className="text-sm py-1.5 px-4 rounded border border-border text-text-secondary"
                          >
                            Cancel
                          </button>
                        </div>
                      </form>
                    ) : (
                      <button
                        onClick={() => {
                          setRuleFormFor(key);
                          setRuleForm(emptyRuleForm);
                          setFormError(null);
                        }}
                        className="text-xs px-3 py-1.5 rounded border border-border text-text-secondary hover:text-text-primary hover:border-signal"
                      >
                        Add rule
                      </button>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
