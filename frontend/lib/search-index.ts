import type { IconName } from "@/components/Icon";
import { api } from "@/lib/api";

export type SearchItem = {
  id: string;
  group: string;
  icon: IconName;
  title: string;
  subtitle: string;
  /** Extra values that match but aren't shown unless they're what matched (IPs, ARNs, key IDs…). */
  fields: (string | null | undefined)[];
  href: string;
  accountId?: number;
  /** Must equal the page's row key — the page tags that row with data-search-key. */
  focusKey?: string;
  tab?: string;
};

export type SearchSource = {
  key: string;
  label: string;
  permission: string;
  load: () => Promise<SearchItem[]>;
};

const dot = (...parts: (string | number | null | undefined)[]) => parts.filter((p) => p !== null && p !== undefined && p !== "").join(" · ");

// Every list endpoint marks an account/region it couldn't reach with an "ERROR" row — never index those.
const ok = (id: string) => id !== "ERROR";

export const SEARCH_SOURCES: SearchSource[] = [
  {
    key: "ec2",
    label: "EC2 instances",
    permission: "ec2.view",
    load: async () =>
      (await api.listAllInstances())
        .filter((i) => ok(i.instance_id))
        .map((i) => ({
          id: `ec2:${i.account_id}:${i.region}:${i.instance_id}`,
          group: "EC2 instances",
          icon: "server",
          title: i.name || i.instance_id,
          subtitle: dot(i.name ? i.instance_id : null, i.instance_type, i.state, i.account_name, i.region),
          fields: [i.instance_id, i.private_ip, i.public_ip, i.key_name],
          href: "/",
          accountId: i.account_id,
          focusKey: `ec2-${i.account_id}-${i.region}-${i.instance_id}`,
        })),
  },
  {
    key: "asg",
    label: "Auto Scaling groups",
    permission: "asg.view",
    load: async () =>
      (await api.listAllAsgs())
        .filter((g) => ok(g.name))
        .map((g) => ({
          id: `asg:${g.account_id}:${g.region}:${g.name}`,
          group: "Auto Scaling groups",
          icon: "scale",
          title: g.name,
          subtitle: dot(`${g.instance_count} running`, `desired ${g.desired_capacity}`, g.account_name, g.region),
          fields: [g.launch_template_name],
          href: "/asg",
          accountId: g.account_id,
          focusKey: `${g.account_id}-${g.region}-${g.name}`,
        })),
  },
  {
    key: "ami",
    label: "AMIs",
    permission: "ami.view",
    load: async () =>
      (await api.listAllAmis())
        .filter((a) => ok(a.image_id))
        .map((a) => ({
          id: `ami:${a.account_id}:${a.region}:${a.image_id}`,
          group: "AMIs",
          icon: "disk",
          title: a.name || a.image_id,
          subtitle: dot(a.name ? a.image_id : null, a.state, a.account_name, a.region),
          fields: [a.image_id, a.source_instance_id],
          href: "/ami-snapshots",
          accountId: a.account_id,
          focusKey: `${a.account_id}-${a.region}-${a.image_id}`,
        })),
  },
  {
    key: "snapshots",
    label: "EBS snapshots",
    permission: "snapshots.view",
    load: async () =>
      (await api.listAllSnapshots())
        .filter((s) => ok(s.snapshot_id))
        .map((s) => ({
          id: `snap:${s.account_id}:${s.region}:${s.snapshot_id}`,
          group: "EBS snapshots",
          icon: "disk",
          title: s.snapshot_id,
          subtitle: dot(s.volume_id, s.volume_size !== null ? `${s.volume_size} GiB` : null, s.account_name, s.region),
          fields: [s.description],
          href: "/ami-snapshots",
          accountId: s.account_id,
          focusKey: `${s.account_id}-${s.region}-${s.snapshot_id}`,
        })),
  },
  {
    key: "dlm",
    label: "Lifecycle policies",
    permission: "dlm.view",
    load: async () =>
      (await api.listAllDlmPolicies())
        .filter((p) => ok(p.policy_id))
        .map((p) => ({
          id: `dlm:${p.account_id}:${p.region}:${p.policy_id}`,
          group: "Lifecycle policies",
          icon: "clock",
          title: p.description || p.policy_id,
          subtitle: dot(p.description ? p.policy_id : null, p.state, p.account_name, p.region),
          fields: [p.policy_id, ...Object.entries(p.target_tags).map(([k, v]) => `${k}=${v}`)],
          href: "/lifecycle-manager",
          accountId: p.account_id,
          focusKey: `${p.account_id}-${p.region}-${p.policy_id}`,
        })),
  },
  {
    key: "keypairs",
    label: "Key pairs",
    permission: "keypairs.view",
    load: async () =>
      (await api.listAllKeyPairs())
        .filter((k) => ok(k.key_name))
        .map((k) => ({
          id: `kp:${k.account_id}:${k.region}:${k.key_name}`,
          group: "Key pairs",
          icon: "key",
          title: k.key_name,
          subtitle: dot(k.key_pair_id, k.account_name, k.region),
          fields: [k.fingerprint],
          href: "/key-pairs",
          accountId: k.account_id,
          focusKey: `${k.account_id}-${k.region}-${k.key_name}`,
        })),
  },
  {
    key: "rds",
    label: "RDS instances",
    permission: "rds.view",
    load: async () =>
      (await api.listAllRdsInstances())
        .filter((i) => ok(i.db_instance_identifier))
        .map((i) => ({
          id: `rds:${i.account_id}:${i.region}:${i.db_instance_identifier}`,
          group: "RDS instances",
          icon: "database",
          title: i.db_instance_identifier,
          subtitle: dot(i.engine, i.instance_class, i.status, i.account_name, i.region),
          fields: [i.endpoint_address, i.source_db_instance_identifier],
          href: "/rds",
          accountId: i.account_id,
          focusKey: `rds-${i.account_id}-${i.region}-${i.db_instance_identifier}`,
        })),
  },
  {
    key: "rds-clusters",
    label: "RDS clusters",
    permission: "rds.view",
    load: async () =>
      (await api.listAllRdsClusters())
        .filter((c) => ok(c.cluster_identifier))
        .map((c) => ({
          id: `rdsc:${c.account_id}:${c.region}:${c.cluster_identifier}`,
          group: "RDS clusters",
          icon: "database",
          title: c.cluster_identifier,
          subtitle: dot(c.engine, c.status, c.account_name, c.region),
          fields: c.member_identifiers,
          href: "/rds",
          accountId: c.account_id,
          focusKey: `${c.account_id}-${c.region}-${c.cluster_identifier}`,
        })),
  },
  {
    key: "rds-snapshots",
    label: "RDS snapshots",
    permission: "rds.view",
    load: async () =>
      (await api.listAllRdsSnapshots())
        .filter((s) => ok(s.snapshot_id))
        .map((s) => ({
          id: `rdss:${s.account_id}:${s.region}:${s.snapshot_id}`,
          group: "RDS snapshots",
          icon: "database",
          title: s.snapshot_id,
          subtitle: dot(s.db_instance_identifier, s.snapshot_type, s.account_name, s.region),
          fields: [],
          href: "/rds",
          accountId: s.account_id,
          focusKey: `${s.account_id}-${s.region}-${s.snapshot_id}`,
        })),
  },
  {
    key: "s3",
    label: "S3 buckets",
    permission: "s3.view",
    load: async () =>
      (await api.s3Buckets()).buckets
        .filter((b) => ok(b.name))
        .map((b) => ({
          id: `s3:${b.account_id}:${b.name}`,
          group: "S3 buckets",
          icon: "bucket",
          title: b.name,
          subtitle: dot(b.public_status === "public" ? "PUBLIC" : null, b.account_name, b.region),
          fields: [b.encryption, b.kms_key],
          href: "/s3",
          accountId: b.account_id,
          focusKey: `${b.account_id}-${b.name}`,
        })),
  },
  {
    key: "route53-zones",
    label: "Route 53 zones",
    permission: "route53.view",
    load: async () =>
      (await api.listAllRoute53Zones())
        .filter((z) => ok(z.zone_id))
        .map((z) => ({
          id: `r53z:${z.account_id}:${z.zone_id}`,
          group: "Hosted zones",
          icon: "globe",
          title: z.name,
          subtitle: dot(z.private ? "private" : "public", `${z.record_count} records`, z.account_name),
          fields: [z.zone_id, z.comment, ...z.vpcs],
          href: "/route53",
          accountId: z.account_id,
          focusKey: `${z.account_id}-${z.zone_id}`,
        })),
  },
  {
    key: "route53-records",
    label: "DNS records",
    permission: "route53.view",
    load: async () =>
      (await api.listAllRoute53Records())
        .filter((r) => ok(r.zone_id))
        .map((r) => ({
          id: `r53r:${r.account_id}:${r.zone_id}:${r.name}:${r.type}:${r.set_identifier ?? ""}`,
          group: "DNS records",
          icon: "globe",
          title: r.name,
          subtitle: dot(r.type, r.alias_target ? `alias → ${r.alias_target}` : r.values.slice(0, 2).join(", "), r.routing, r.account_name),
          fields: [r.alias_target, ...r.values, r.set_identifier],
          href: "/route53",
          accountId: r.account_id,
          // "<zone key>|<record key>": the page expands the zone, then the record row flashes.
          focusKey: `${r.account_id}-${r.zone_id}|${r.name}|${r.type}|${r.set_identifier ?? ""}`,
        })),
  },
  {
    key: "ecr",
    label: "ECR repositories",
    permission: "ecr.view",
    load: async () =>
      (await api.listAllEcrRepositories())
        .filter((r) => ok(r.repository_name))
        .map((r) => ({
          id: `ecr:${r.arn}`,
          group: "ECR repositories",
          icon: "layers",
          title: r.repository_name,
          subtitle: dot(r.account_name, r.region),
          fields: [r.repository_uri, r.arn],
          href: "/ecr",
          accountId: r.account_id,
          focusKey: `${r.account_id}-${r.region}-${r.repository_name}`,
        })),
  },
  {
    key: "ecs-clusters",
    label: "ECS clusters",
    permission: "ecs.view",
    load: async () =>
      (await api.listAllEcsClusters())
        .filter((c) => ok(c.cluster_name))
        .map((c) => ({
          id: `ecsc:${c.cluster_arn}`,
          group: "ECS clusters",
          icon: "box",
          title: c.cluster_name,
          subtitle: dot(`${c.active_services} services`, `${c.running_tasks} tasks`, c.account_name, c.region),
          fields: [c.cluster_arn],
          href: "/ecs",
          accountId: c.account_id,
          focusKey: `${c.account_id}-${c.region}-${c.cluster_name}`,
        })),
  },
  {
    key: "ecs-services",
    label: "ECS services",
    permission: "ecs.view",
    load: async () =>
      (await api.listAllEcsServices())
        .filter((s) => ok(s.service_name))
        .map((s) => ({
          id: `ecss:${s.service_arn}`,
          group: "ECS services",
          icon: "box",
          title: s.service_name,
          subtitle: dot(s.cluster_name, `${s.running_count}/${s.desired_count} tasks`, s.account_name, s.region),
          fields: [s.service_arn, s.task_definition, ...s.security_group_ids, ...s.target_group_arns],
          href: "/ecs",
          accountId: s.account_id,
          focusKey: `${s.account_id}-${s.region}-${s.service_arn}`,
        })),
  },
  {
    key: "eks-clusters",
    label: "EKS clusters",
    permission: "eks.view",
    load: async () =>
      (await api.listAllEksClusters())
        .filter((c) => ok(c.cluster_name))
        .map((c) => ({
          id: `eksc:${c.account_id}:${c.region}:${c.cluster_name}`,
          group: "EKS clusters",
          icon: "hexagon",
          title: c.cluster_name,
          subtitle: dot(c.version ? `v${c.version}` : null, c.status, c.account_name, c.region),
          fields: [c.arn, c.endpoint, c.vpc_id, c.cluster_security_group_id, ...c.nodegroup_names],
          href: "/eks",
          accountId: c.account_id,
          focusKey: `${c.account_id}-${c.region}-${c.cluster_name}`,
        })),
  },
  {
    key: "eks-nodegroups",
    label: "EKS node groups",
    permission: "eks.view",
    load: async () =>
      (await api.listAllEksNodegroups())
        .filter((n) => ok(n.nodegroup_name))
        .map((n) => ({
          id: `eksn:${n.account_id}:${n.region}:${n.cluster_name}:${n.nodegroup_name}`,
          group: "EKS node groups",
          icon: "hexagon",
          title: n.nodegroup_name,
          subtitle: dot(n.cluster_name, n.instance_types.join(", "), `${n.desired_size} nodes`, n.account_name, n.region),
          fields: n.asg_names,
          href: "/eks",
          accountId: n.account_id,
          focusKey: `${n.account_id}-${n.region}-${n.cluster_name}-${n.nodegroup_name}`,
        })),
  },
  {
    // Load balancers and target groups only exist on the connections map.
    key: "topology",
    label: "Load balancers & target groups",
    permission: "topology.view",
    load: async () =>
      (await api.topology()).regions.flatMap((r) =>
        r.nodes
          .filter((n) => n.kind === "load_balancer" || n.kind === "target_group")
          .map((n) => ({
            id: `topo:${r.account_id}:${r.region}:${n.id}`,
            group: n.kind === "load_balancer" ? "Load balancers" : "Target groups",
            icon: "flow" as const,
            title: n.label,
            subtitle: dot(n.sublabel, r.account_name, r.region),
            fields: Object.values(n.meta),
            href: "/connections",
            accountId: r.account_id,
            focusKey: `${r.account_id}|${r.region}|${n.id}`,
          }))
      ),
  },
  {
    key: "security-groups",
    label: "Security groups",
    permission: "security_groups.view",
    load: async () =>
      (await api.listAllSecurityGroups())
        .filter((g) => ok(g.group_id))
        .map((g) => ({
          id: `sg:${g.account_id}:${g.region}:${g.group_id}`,
          group: "Security groups",
          icon: "shield",
          title: g.group_name,
          subtitle: dot(g.group_id, g.vpc_id, g.account_name, g.region),
          fields: [g.description, ...[...g.inbound_rules, ...g.outbound_rules].flatMap((r) => [r.cidr, r.description])],
          href: "/security-groups",
          accountId: g.account_id,
          focusKey: `${g.account_id}-${g.region}-${g.group_id}`,
        })),
  },
  {
    key: "iam-users",
    label: "IAM users",
    permission: "iam.view",
    load: async () =>
      (await api.listIamUsers())
        .filter((u) => ok(u.user_name))
        .map((u) => ({
          id: `iamu:${u.account_id}:${u.user_name}`,
          group: "IAM users",
          icon: "users",
          title: u.user_name,
          subtitle: dot("IAM user", u.account_name),
          // Access key IDs are here so a leaked/unknown AKIA… can be traced to its owner.
          fields: [u.arn, u.user_id, ...u.groups, ...u.access_keys.map((k) => k.access_key_id)],
          href: "/iam",
          accountId: u.account_id,
          focusKey: `${u.account_id}:${u.user_name}`,
          tab: "users",
        })),
  },
  {
    key: "iam-groups",
    label: "IAM groups",
    permission: "iam.view",
    load: async () =>
      (await api.listIamGroups())
        .filter((g) => ok(g.group_name))
        .map((g) => ({
          id: `iamg:${g.account_id}:${g.group_name}`,
          group: "IAM groups",
          icon: "users",
          title: g.group_name,
          subtitle: dot(`${g.members.length} member${g.members.length === 1 ? "" : "s"}`, g.account_name),
          fields: [g.arn, ...g.members],
          href: "/iam",
          accountId: g.account_id,
          focusKey: `${g.account_id}:${g.group_name}`,
          tab: "groups",
        })),
  },
  {
    key: "iam-roles",
    label: "IAM roles",
    permission: "iam.view",
    load: async () =>
      (await api.listIamRoles())
        .filter((r) => ok(r.role_name))
        .map((r) => ({
          id: `iamr:${r.account_id}:${r.role_name}`,
          group: "IAM roles",
          icon: "users",
          title: r.role_name,
          subtitle: dot("IAM role", r.account_name),
          fields: [r.arn, r.description],
          href: "/iam",
          accountId: r.account_id,
          focusKey: `${r.account_id}:${r.role_name}`,
          tab: "roles",
        })),
  },
  {
    key: "iam-policies",
    label: "IAM policies",
    permission: "iam.view",
    load: async () =>
      (await api.listIamPolicies())
        .filter((p) => ok(p.policy_name))
        .map((p) => ({
          id: `iamp:${p.account_id}:${p.arn}`,
          group: "IAM policies",
          icon: "users",
          title: p.policy_name,
          subtitle: dot(`${p.attachment_count} attachment${p.attachment_count === 1 ? "" : "s"}`, p.account_name),
          fields: [p.arn, p.description],
          href: "/iam",
          accountId: p.account_id,
          focusKey: `${p.account_id}:${p.arn}`,
          tab: "policies",
        })),
  },
];

export type ScoredItem = { item: SearchItem; score: number; matchedField: string | null };

/**
 * Every whitespace-separated term must appear somewhere on the item (title, subtitle or a
 * hidden field), so "prod 10.0.1" narrows to that account's matching IP. Title hits rank
 * above subtitle hits, which rank above hidden-field hits.
 */
export function scoreItem(item: SearchItem, terms: string[], phrase: string): ScoredItem | null {
  const title = item.title.toLowerCase();
  const subtitle = item.subtitle.toLowerCase();
  const fields = item.fields.filter((f): f is string => !!f);
  const lowerFields = fields.map((f) => f.toLowerCase());
  const haystack = [title, subtitle, ...lowerFields].join("\n");
  if (!terms.every((t) => haystack.includes(t))) return null;

  let score = 0;
  if (title === phrase) score += 100;
  else if (title.startsWith(phrase)) score += 60;
  else if (title.includes(phrase)) score += 40;
  if (lowerFields.some((f) => f === phrase)) score += 80; // exact ID / IP / ARN
  for (const t of terms) {
    if (title.includes(t)) score += 10;
    else if (subtitle.includes(t)) score += 4;
    else score += 1;
  }

  // Surface the hidden value that matched, so a hit on an IP or ARN explains itself.
  let matchedField: string | null = null;
  if (!title.includes(phrase) && !subtitle.includes(phrase)) {
    const idx = lowerFields.findIndex((f) => f.includes(phrase) || terms.some((t) => f.includes(t)));
    if (idx >= 0) matchedField = fields[idx];
  }
  return { item, score, matchedField };
}
