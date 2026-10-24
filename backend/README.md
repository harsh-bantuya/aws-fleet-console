# AWS Console — Backend

FastAPI service that holds encrypted per-account access keys and fans out EC2 calls
across every registered AWS account and region.

## Setup

```bash
python -m venv venv
source venv/bin/activate        # Windows: venv\Scripts\activate
pip install -r requirements.txt

cp .env.example .env
python -c "from cryptography.fernet import Fernet; print(Fernet.generate_key().decode())"
# paste the output into .env as ENCRYPTION_KEY

uvicorn app.main:app --reload --port 8000
```

API docs at http://localhost:8000/docs once it's running.

## Endpoints

- `POST /accounts` — register an AWS account (name, AWS account ID, access key pair, regions)
- `GET /accounts` — list registered accounts
- `DELETE /accounts/{id}` — remove an account and its stored credentials
- `GET /ec2/instances` — aggregated EC2 instances across every enabled account/region
- `GET /ec2/accounts/{id}/regions/{region}/instances` — instances for one account/region
- `POST /ec2/accounts/{id}/regions/{region}/instances/{instance_id}/start`
- `POST /ec2/accounts/{id}/regions/{region}/instances/{instance_id}/stop`

## IAM policy for the access keys you register

Attach something scoped like this to each account's IAM user rather than admin access:

```json
{
  "Version": "2012-10-17",
  "Statement": [{
    "Effect": "Allow",
    "Action": ["ec2:DescribeInstances", "ec2:StartInstances", "ec2:StopInstances"],
    "Resource": "*"
  }]
}
```

### Read-only additions for S3, ECR, ECS, EKS, Route 53, and the connections map

The S3/ECR/ECS/EKS/Route 53 pages and `GET /topology` only read. If a key lacks these, that account/region
shows up as "couldn't read/map" instead of failing the whole page:

```json
{
  "Effect": "Allow",
  "Action": [
    "ecs:ListClusters", "ecs:DescribeClusters", "ecs:ListServices", "ecs:DescribeServices",
    "ecr:DescribeRepositories", "ecr:DescribeImages",
    "route53:ListHostedZones", "route53:GetHostedZone", "route53:ListResourceRecordSets",
    "s3:ListAllMyBuckets", "s3:GetBucketLocation", "s3:GetAccountPublicAccessBlock", "s3:GetBucketPublicAccessBlock",
    "s3:GetBucketPolicyStatus", "s3:GetBucketAcl", "s3:GetBucketOwnershipControls", "s3:GetBucketVersioning",
    "s3:GetEncryptionConfiguration", "s3:GetLifecycleConfiguration", "s3:GetBucketWebsite",
    "cloudwatch:ListMetrics", "cloudwatch:GetMetricData",
    "eks:ListClusters", "eks:DescribeCluster", "eks:ListNodegroups", "eks:DescribeNodegroup",
    "elasticloadbalancing:DescribeLoadBalancers", "elasticloadbalancing:DescribeListeners",
    "elasticloadbalancing:DescribeRules", "elasticloadbalancing:DescribeTargetGroups",
    "elasticloadbalancing:DescribeTargetHealth", "elasticloadbalancing:DescribeTags",
    "ec2:DescribeInstances", "ec2:DescribeSecurityGroups", "rds:DescribeDBInstances"
  ],
  "Resource": "*"
}
```

### Activity log & CloudTrail attribution

Every change made through the app (plus logins and report/invoice downloads) is written to
the `audit_events` table by `app/audit.py` — who, role, action, account/region/resource,
the request with secrets redacted, the outcome, and the AWS error if it failed. There is no
API to edit or delete it; rows older than `AUDIT_RETENTION_DAYS` (default 400) are pruned
at startup.

Every boto3 call also carries `aws-console-app/<request-id> by/<username>` in its
User-Agent, which CloudTrail records — so CloudTrail events made with an account's shared
key can be traced to the app user. The Activity Log page's "AWS CloudTrail check" uses this
to separate calls made through the app from calls made with the same key anywhere else.
It needs one more read-only action on each key: `cloudtrail:LookupEvents`.

### AWS Optimizers page (Cost Optimization Hub / Compute Optimizer)

Reading status and findings is read-only:

```json
"cost-optimization-hub:ListEnrollmentStatuses", "cost-optimization-hub:ListRecommendations",
"cost-optimization-hub:ListRecommendationSummaries",
"compute-optimizer:GetEnrollmentStatus", "compute-optimizer:GetIdleRecommendations",
"compute-optimizer:GetEC2InstanceRecommendations", "compute-optimizer:GetEBSVolumeRecommendations"
```

Turning them on or off from the app is a write, and the first enable creates each service's
service-linked role. Add this only if you want the toggles to work (otherwise enable them in
the AWS console and the page just reads them):

```json
{
  "Effect": "Allow",
  "Action": ["cost-optimization-hub:UpdateEnrollmentStatus", "compute-optimizer:UpdateEnrollmentStatus"],
  "Resource": "*"
},
{
  "Effect": "Allow",
  "Action": "iam:CreateServiceLinkedRole",
  "Resource": "*",
  "Condition": {"StringEquals": {"iam:AWSServiceName": [
    "cost-optimization-hub.bcm.amazonaws.com", "compute-optimizer.amazonaws.com"
  ]}}
}
```

### AI cost agent

`services/cost_agent.py` runs Claude (`claude-opus-5-5` by default) over read-only tools in
`services/cost_agent_tools.py` and produces ranked savings recommendations on the Cost Agent
page. It is off until `ANTHROPIC_API_KEY` is set (see `.env.example` for the other knobs).

- **What it sends to Anthropic:** account names and IDs, cost figures, and resource metadata
  (IDs, names, types, sizes, utilization). Never credentials or object contents.
- **Cost per run:** Claude usage (shown per run on the page, typically a few dollars) plus at
  most `COST_AGENT_MAX_COST_EXPLORER_CALLS` × $0.01 of Cost Explorer.
- **Schedule:** every `COST_AGENT_SCHEDULE_DAYS` days, starting only after the first manual run.
- **Learning:** recommendation statuses and feedback, the agent's own notes, and the team's
  answers to its questions are all fed into the next run.

Extra read-only actions it uses (beyond the lists above), on each account's key:

```json
"ce:GetCostAndUsage", "ce:GetSavingsPlansPurchaseRecommendation", "ce:GetReservationPurchaseRecommendation",
"cost-optimization-hub:ListRecommendations",
"compute-optimizer:GetEC2InstanceRecommendations", "compute-optimizer:GetEBSVolumeRecommendations",
"ec2:DescribeVolumes", "ec2:DescribeAddresses", "ec2:DescribeNatGateways", "ec2:DescribeSnapshots",
"logs:DescribeLogGroups", "elasticache:DescribeCacheClusters", "cloudwatch:GetMetricData"
```

## Notes on the credential model

Access keys are encrypted at rest with a Fernet key you control (`ENCRYPTION_KEY`), never
logged, and never returned by the API. This is the setup you asked for — simplest to stand
up with a handful of accounts. If the number of accounts grows, cross-account IAM roles
(`sts:AssumeRole` + an external ID) remove key rotation and secret storage entirely; that's
a swap you can make later in `aws_service.py` without touching the API shape.
