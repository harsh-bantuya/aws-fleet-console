import type { IconName } from "@/components/Icon";
import type { Me } from "@/lib/api";

export type NavLink = { href: string; label: string; icon: IconName; anyOf?: string[]; adminOnly?: boolean };

export const NAV_SECTIONS: { title: string; links: NavLink[] }[] = [
  {
    title: "Overview",
    links: [
      { href: "/dashboard", label: "Dashboard", icon: "dashboard", anyOf: ["billing.view", "reports.generate"] },
      { href: "/connections", label: "Connections", icon: "flow", anyOf: ["topology.view"] },
    ],
  },
  {
    title: "Compute",
    links: [
      { href: "/", label: "EC2", icon: "server", anyOf: ["ec2.view"] },
      { href: "/asg", label: "Auto Scaling", icon: "scale", anyOf: ["asg.view"] },
      { href: "/ami-snapshots", label: "AMIs & Snapshots", icon: "disk", anyOf: ["ami.view", "snapshots.view"] },
      { href: "/lifecycle-manager", label: "Lifecycle Manager", icon: "clock", anyOf: ["dlm.view"] },
      { href: "/key-pairs", label: "Key Pairs", icon: "key", anyOf: ["keypairs.view"] },
    ],
  },
  {
    title: "Containers",
    links: [
      { href: "/ecs", label: "ECS", icon: "box", anyOf: ["ecs.view"] },
      { href: "/ecr", label: "ECR", icon: "layers", anyOf: ["ecr.view"] },
      { href: "/eks", label: "EKS", icon: "hexagon", anyOf: ["eks.view"] },
    ],
  },
  { title: "Storage", links: [{ href: "/s3", label: "S3", icon: "bucket", anyOf: ["s3.view"] }] },
  { title: "Networking", links: [{ href: "/route53", label: "Route 53", icon: "globe", anyOf: ["route53.view"] }] },
  { title: "Database", links: [{ href: "/rds", label: "RDS", icon: "database", anyOf: ["rds.view"] }] },
  {
    title: "Security",
    links: [
      { href: "/security-groups", label: "Security Groups", icon: "shield", anyOf: ["security_groups.view"] },
      { href: "/iam", label: "IAM", icon: "users", anyOf: ["iam.view"] },
      { href: "/access-control", label: "Access Control", icon: "lock", adminOnly: true },
      { href: "/activity", label: "Activity Log", icon: "activity", anyOf: ["audit.view"] },
    ],
  },
  {
    title: "Cost",
    links: [
      { href: "/billing", label: "Billing", icon: "receipt", anyOf: ["billing.view"] },
      { href: "/cost-agent", label: "Cost Agent", icon: "spark", anyOf: ["cost_agent.view"] },
      { href: "/optimizers", label: "AWS Optimizers", icon: "gauge", anyOf: ["optimizer.view"] },
    ],
  },
  { title: "Reports", links: [{ href: "/reports", label: "Estate Report", icon: "sheet", anyOf: ["reports.generate"] }] },
];

/** Nav sections filtered to what this user may open — shared by the sidebar and universal search. */
export function visibleNavSections(me: Me, hasPermission: (key: string) => boolean) {
  return NAV_SECTIONS.map((s) => ({
    ...s,
    links: s.links.filter((l) => (l.adminOnly ? me.is_admin : l.anyOf!.some((key) => hasPermission(key)))),
  })).filter((s) => s.links.length > 0);
}
