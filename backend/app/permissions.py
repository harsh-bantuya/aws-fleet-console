"""The full permission catalog for the custom role matrix.

Every key is `<service>.<action>` and maps to one or more router endpoints via
`Depends(require_permission(key))`. Admin roles (`Role.is_admin`) bypass this
matrix entirely and implicitly hold every permission — see auth.require_permission.
Account credential management (routers/accounts.py POST/PUT/DELETE) and every IAM
mutation (routers/iam.py POST/PATCH/DELETE — creating/deleting users, attaching
policies, minting access keys) are NOT part of this catalog on purpose: both are
gated by `auth.require_admin` directly and can never be granted to a non-admin
role, regardless of the matrix. Only "iam.view" is delegable.
"""

PERMISSIONS: dict[str, str] = {
    "ec2.view": "View EC2 instances",
    "ec2.start_stop": "Start / stop EC2 instances",
    "rds.view": "View RDS instances, clusters, and snapshots",
    "rds.start_stop": "Start / stop / reboot RDS instances",
    "rds.modify": "Modify RDS instance class/storage, promote read replicas",
    "rds.create": "Create RDS instances, read replicas, and restore from snapshot",
    "rds.delete": "Delete RDS instances and snapshots",
    "asg.view": "View Auto Scaling groups and launch templates",
    "asg.create": "Create Auto Scaling groups",
    "asg.modify": "Update Auto Scaling group capacity",
    "asg.delete": "Delete Auto Scaling groups",
    "ami.view": "View AMIs",
    "ami.create": "Create AMIs",
    "ami.delete": "Deregister AMIs",
    "snapshots.view": "View EBS snapshots",
    "snapshots.create": "Create EBS snapshots",
    "snapshots.delete": "Delete EBS snapshots",
    "dlm.view": "View Lifecycle Manager policies",
    "dlm.create": "Create Lifecycle Manager policies",
    "dlm.modify": "Enable / disable Lifecycle Manager policies",
    "dlm.delete": "Delete Lifecycle Manager policies",
    "keypairs.view": "View key pairs",
    "keypairs.create": "Create / import key pairs",
    "keypairs.delete": "Delete key pairs",
    "ecr.view": "View ECR repositories and their images",
    "ecs.view": "View ECS clusters and services",
    "eks.view": "View EKS clusters and node groups",
    "topology.view": "View the connections map (load balancers, target groups, compute, and which databases they can reach)",
    "route53.view": "View Route 53 hosted zones and DNS records",
    "s3.view": "View S3 buckets, their size and estimated storage cost, and whether they're publicly accessible",
    "security_groups.view": "View security groups",
    "security_groups.manage": "Add / revoke security group rules",
    "iam.view": "View IAM users, groups, roles, and policies",
    "billing.view": "View cached billing and cost data",
    "billing.refresh": "Refresh billing data from AWS Cost Explorer (calls a billed API)",
    "audit.view": "View the activity log of every user's actions, and cross-check AWS CloudTrail for use of the stored keys",
    "optimizer.view": "See whether AWS Cost Optimization Hub / Compute Optimizer are on in each account, and their findings",
    "optimizer.manage": "Turn AWS Cost Optimization Hub / Compute Optimizer on or off per account",
    "cost_agent.view": "See the AI cost agent's findings, notes, and run history",
    "cost_agent.manage": "Run the AI cost agent (uses the Anthropic API — a few dollars per run), mark recommendations, answer its questions, edit its notes",
    "reports.generate": "Generate and download the all-accounts XLSX report (includes IAM and cost data)",
}

# Starter roles seeded on first run — the Admin can freely edit, delete, or add
# to these afterward via the roles API; they're just sane non-admin defaults.
DEFAULT_ROLES: dict[str, list[str]] = {
    "Operator": [
        "ec2.view", "ec2.start_stop",
        "rds.view", "rds.start_stop",
        "asg.view", "ami.view", "snapshots.view", "dlm.view",
        "keypairs.view", "security_groups.view",
        "ecr.view", "ecs.view", "eks.view", "route53.view", "s3.view", "topology.view", "optimizer.view",
        "billing.view",
    ],
    # Not audit.view: seeing every user's activity is an admin/auditor call, not a viewer default.
    "Viewer": [key for key in PERMISSIONS if key.endswith(".view") and key != "audit.view"],
}


def service_of(permission: str) -> str:
    return permission.split(".", 1)[0]
