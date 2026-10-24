const API_BASE = process.env.NEXT_PUBLIC_API_BASE ?? "http://localhost:8000";

export type Account = {
  id: number;
  name: string;
  aws_account_id: string;
  created_at: string;
  regions: string[];
  access_key_id: string;
  credential_last_rotated: string | null;
};

export type Instance = {
  account_id: number;
  account_name: string;
  region: string;
  instance_id: string;
  name: string | null;
  instance_type: string;
  state: string;
  private_ip: string | null;
  public_ip: string | null;
  key_name: string | null;
  estimated_hourly_cost: number;
  estimated_monthly_cost: number;
};

export type Asg = {
  account_id: number;
  account_name: string;
  region: string;
  name: string;
  min_size: number;
  max_size: number;
  desired_capacity: number;
  instance_count: number;
  launch_template_name: string | null;
};

export type LaunchTemplate = {
  account_id: number;
  account_name: string;
  region: string;
  name: string;
  template_id: string;
};

export type Ami = {
  account_id: number;
  account_name: string;
  region: string;
  image_id: string;
  name: string | null;
  state: string;
  creation_date: string | null;
  source_instance_id: string | null;
};

export type Snapshot = {
  account_id: number;
  account_name: string;
  region: string;
  snapshot_id: string;
  volume_id: string | null;
  state: string;
  progress: string | null;
  start_time: string | null;
  volume_size: number | null;
  description: string | null;
};

export type DlmPolicy = {
  account_id: number;
  account_name: string;
  region: string;
  policy_id: string;
  description: string | null;
  state: string;
  target_tags: Record<string, string>;
};

export type KeyPair = {
  account_id: number;
  account_name: string;
  region: string;
  key_name: string;
  key_pair_id: string;
  fingerprint: string | null;
  type: string | null;
  created: string | null;
};

export type KeyPairCreateResult = {
  key_name: string;
  key_pair_id: string;
  fingerprint: string | null;
  private_key: string;
};

export type RdsInstance = {
  account_id: number;
  account_name: string;
  region: string;
  db_instance_identifier: string;
  engine: string;
  engine_version: string | null;
  instance_class: string;
  status: string;
  allocated_storage: number | null;
  multi_az: boolean;
  publicly_accessible: boolean;
  endpoint_address: string | null;
  endpoint_port: number | null;
  is_replica: boolean;
  source_db_instance_identifier: string | null;
  estimated_hourly_cost: number;
  estimated_monthly_cost: number;
};

export type RdsCluster = {
  account_id: number;
  account_name: string;
  region: string;
  cluster_identifier: string;
  engine: string;
  status: string;
  member_identifiers: string[];
};

export type RdsSnapshot = {
  account_id: number;
  account_name: string;
  region: string;
  snapshot_id: string;
  db_instance_identifier: string;
  status: string;
  engine: string | null;
  snapshot_type: string | null;
  created_at: string | null;
  allocated_storage: number | null;
};

export type SgRule = {
  protocol: string;
  from_port: number | null;
  to_port: number | null;
  cidr: string | null;
  description: string | null;
};

export type SecurityGroup = {
  account_id: number;
  account_name: string;
  region: string;
  group_id: string;
  group_name: string;
  description: string | null;
  vpc_id: string | null;
  inbound_rules: SgRule[];
  outbound_rules: SgRule[];
};

export type S3Bucket = {
  account_id: number;
  account_name: string;
  name: string;
  region: string;
  created_at: string | null;
  public_status: "public" | "not_public" | "blocked" | "unknown";
  public_reasons: string[];
  block_public_access: Record<"BlockPublicAcls" | "IgnorePublicAcls" | "BlockPublicPolicy" | "RestrictPublicBuckets", boolean>;
  account_fully_blocked: boolean;
  policy_public: boolean;
  acl_public_to: string[];
  acls_disabled: boolean;
  object_ownership: string | null;
  website_enabled: boolean;
  versioning: string;
  encryption: string | null;
  kms_key: string | null;
  bucket_key_enabled: boolean;
  lifecycle_rules: number;
  check_errors: string[];
  size_bytes: number | null;
  object_count: number | null;
  storage_by_class: Record<string, number>;
  metrics_as_of: string | null;
  est_monthly_storage_cost: number | null;
};

export type S3BucketList = { generated_at: string; from_cache: boolean; buckets: S3Bucket[] };

export type Route53Zone = {
  account_id: number;
  account_name: string;
  zone_id: string;
  name: string;
  private: boolean;
  comment: string | null;
  record_count: number;
  vpcs: string[];
};

export type Route53Record = {
  account_id: number;
  account_name: string;
  zone_id: string;
  zone_name: string;
  name: string;
  type: string;
  ttl: number | null;
  values: string[];
  alias_target: string | null;
  evaluate_target_health: boolean | null;
  set_identifier: string | null;
  routing: string | null;
  health_check_id: string | null;
};

export type Route53RecordPage = { truncated: boolean; records: Route53Record[] };

export type EcrRepository = {
  account_id: number;
  account_name: string;
  region: string;
  repository_name: string;
  repository_uri: string;
  arn: string;
  created_at: string | null;
  tag_mutability: string | null;
  scan_on_push: boolean;
  encryption: string | null;
};

export type EcrImage = {
  digest: string;
  tags: string[];
  pushed_at: string | null;
  size_bytes: number | null;
  last_pulled_at: string | null;
  media_type: string | null;
  scan_status: string | null;
  finding_counts: Record<string, number>;
};

export type EcrImagePage = { truncated: boolean; images: EcrImage[] };

export type EcsCluster = {
  account_id: number;
  account_name: string;
  region: string;
  cluster_name: string;
  cluster_arn: string;
  status: string;
  active_services: number;
  running_tasks: number;
  pending_tasks: number;
  container_instances: number;
  capacity_providers: string[];
};

export type EcsService = {
  account_id: number;
  account_name: string;
  region: string;
  cluster_name: string;
  service_name: string;
  service_arn: string;
  status: string;
  desired_count: number;
  running_count: number;
  pending_count: number;
  launch_type: string | null;
  task_definition: string | null;
  rollout_state: string | null;
  target_group_arns: string[];
  security_group_ids: string[];
  subnet_ids: string[];
  created_at: string | null;
};

export type EksCluster = {
  account_id: number;
  account_name: string;
  region: string;
  cluster_name: string;
  arn: string;
  status: string;
  version: string | null;
  platform_version: string | null;
  endpoint: string | null;
  endpoint_public_access: boolean;
  vpc_id: string | null;
  cluster_security_group_id: string | null;
  security_group_ids: string[];
  nodegroup_names: string[];
  created_at: string | null;
};

export type EksNodegroup = {
  account_id: number;
  account_name: string;
  region: string;
  cluster_name: string;
  nodegroup_name: string;
  status: string;
  version: string | null;
  instance_types: string[];
  capacity_type: string | null;
  ami_type: string | null;
  min_size: number;
  max_size: number;
  desired_size: number;
  asg_names: string[];
};

export type TopologyColumn = "dns" | "entry" | "target_group" | "compute" | "database";

export type TopologyNode = {
  id: string;
  kind: "dns_record" | "load_balancer" | "target_group" | "ec2" | "ecs_service" | "eks_cluster" | "ip" | "lambda" | "alb" | "rds";
  column: TopologyColumn;
  label: string;
  sublabel: string;
  meta: Record<string, string>;
};

export type TopologyEdge = {
  source: string;
  target: string;
  kind: "dns" | "listener" | "registers" | "target" | "network";
  label: string;
};

export type RegionTopology = {
  account_id: number;
  account_name: string;
  region: string;
  error: string | null;
  nodes: TopologyNode[];
  edges: TopologyEdge[];
};

export type Topology = { generated_at: string; from_cache: boolean; regions: RegionTopology[] };

// --- IAM ---

export type IamAttachedPolicy = { policy_name: string; policy_arn: string };
export type IamAccessKey = { access_key_id: string; status: "Active" | "Inactive"; created: string };
export type IamAccessKeyCreateResult = { access_key_id: string; secret_access_key: string; status: string; created: string };

export type IamUser = {
  account_id: number;
  account_name: string;
  user_name: string;
  user_id: string;
  arn: string;
  created: string;
  password_last_used: string | null;
  groups: string[];
  attached_policies: IamAttachedPolicy[];
  access_keys: IamAccessKey[];
};

export type IamGroup = {
  account_id: number;
  account_name: string;
  group_name: string;
  group_id: string;
  arn: string;
  created: string;
  members: string[];
  attached_policies: IamAttachedPolicy[];
};

export type IamRole = {
  account_id: number;
  account_name: string;
  role_name: string;
  role_id: string;
  arn: string;
  created: string;
  description: string | null;
  trust_policy: Record<string, unknown>;
  attached_policies: IamAttachedPolicy[];
};

export type IamPolicy = {
  account_id: number;
  account_name: string;
  policy_name: string;
  arn: string;
  description: string | null;
  attachment_count: number;
  created: string;
  updated: string;
  document: Record<string, unknown>;
};

export type IamManagedPolicySummary = { policy_name: string; arn: string; description: string | null };

export type ServiceCost = { service: string; cost: number };

export type Billing = {
  account_id: number;
  account_name: string;
  fetched_at: string;
  period_start: string;
  period_end: string;
  total_cost: number;
  currency: string;
  by_service: ServiceCost[];
  from_cache: boolean;
};

export type BillingMonthly = {
  account_id: number;
  account_name: string;
  month: string;
  fetched_at: string;
  total_cost: number;
  currency: string;
  by_service: ServiceCost[];
  from_cache: boolean;
};

export type ResourceBilling = {
  account_id: number;
  account_name: string;
  service: "EC2" | "RDS";
  fetched_at: string;
  period_start: string;
  period_end: string;
  currency: string;
  available: boolean;
  note: string | null;
  by_resource: Record<string, number>;
  from_cache: boolean;
};

export type Invoice = {
  account_id: number;
  account_name: string;
  aws_account_id: string;
  invoice_id: string; // "ERROR" marks an account whose invoices couldn't be fetched; the message is in tax_authority_status
  billing_month: number | null;
  billing_year: number | null;
  issued_date: string;
  due_date: string | null;
  invoice_type: string | null;
  bill_type: string | null;
  total_amount: number | null;
  currency: string | null;
  tax_authority_status: string | null;
};

export type InvoicePdf = {
  invoice_id: string;
  document_url: string | null;
  expires: string | null;
  supplemental_documents: { document_type: string | null; document_id: string | null; document_url: string | null; expires: string | null }[];
};

export type BillingSyncStatus = {
  running: boolean;
  pending_account_ids: number[];
  failed: { account_id: number; message: string; at: string }[];
  last_completed_at: string | null;
  auto_refresh: boolean;
};

export type Finding = {
  key: string;
  severity: "critical" | "high" | "medium";
  category: "security" | "cost";
  title: string;
  sheet: string;
  count: number;
  by_account: { account_name: string; count: number }[];
  est_monthly_waste: number | null;
  items?: { account_name: string; region: string; resource: string; detail: string }[]; // absent on scans made before drill-down existed
};

export type LatestFindings = {
  generated_at: string;
  findings: Finding[];
  totals: Record<string, number>;
} | null;

export type ReportJob = {
  id: string;
  status: "running" | "done" | "failed";
  step: string;
  done: number;
  total: number;
  started_at: string;
  finished_at: string | null;
  requested_by: string;
  error: string | null;
  filename: string | null;
  size_bytes: number | null;
};

export type AuditEvent = {
  id: number;
  at: string;
  request_id: string;
  username: string | null;
  role_name: string | null;
  action: string;
  method: string;
  path: string;
  account_id: number | null;
  account_name: string | null;
  aws_account_id: string | null;
  region: string | null;
  resource: string | null;
  request_json: string | null;
  outcome: "success" | "failed" | "denied";
  status_code: number;
  error: string | null;
  ip: string | null;
  user_agent: string | null;
  duration_ms: number;
};

export type AuditEventPage = { total: number; items: AuditEvent[] };

export type AuditFilters = Partial<{
  username: string;
  account_id: number;
  action: string;
  outcome: string;
  q: string;
  since: string;
}>;

export type AuditFacets = {
  usernames: string[];
  actions: string[];
  last_24h: { by_outcome: Record<string, number>; users: number };
  recording_since: string | null;
  retention_days: number;
};

export type CloudTrailEvent = {
  event_id: string | null;
  at: string | null;
  event_name: string | null;
  event_source: string | null;
  region: string | null;
  read_only: boolean;
  source_ip: string | null;
  user_agent: string;
  error_code: string | null;
  error_message: string | null;
  resources: string[];
  origin: "app" | "app_system" | "outside";
  app_user: string | null;
  request_id: string | null;
};

export type CloudTrailCrossCheck = {
  account_id: number;
  account_name: string;
  aws_account_id: string;
  access_key_id: string;
  start: string;
  end: string;
  regions: string[];
  errors: { region: string; message: string }[];
  truncated: boolean;
  attribution_since: string | null;
  summary: {
    total: number;
    via_app: number;
    via_app_system: number;
    outside: number;
    outside_writes: number;
    by_app_user: Record<string, number>;
    outside_sources: { source_ip: string | null; user_agent: string; count: number }[];
  };
  events: CloudTrailEvent[];
};

export type OptimizerState = { status: string; updated_at: string | null; error: string | null; reason?: string | null };
export type OptimizerAccountStatus = {
  account_id: number;
  account_name: string;
  aws_account_id: string;
  cost_optimization_hub: OptimizerState;
  compute_optimizer: OptimizerState;
};
export type OptimizerFinding = {
  account_id: number;
  account_name: string;
  source: string;
  action: string | null;
  resource_type: string | null;
  resource_id: string | null;
  region: string | null;
  current: string | null;
  recommended: string | null;
  est_monthly_savings: number | null;
  savings_percent: number | null;
  est_monthly_cost: number | null;
  effort: string | null;
  restart_needed: boolean | null;
  rollback_possible: boolean | null;
  refreshed_at: string | null;
};
export type OptimizerFindings = {
  generated_at: string;
  from_cache: boolean;
  accounts: { account_id: number; account_name: string; source: string | null; deduped_monthly_savings: number | null; errors: string[]; findings: OptimizerFinding[] }[];
};
export type OptimizerService = "cost_optimization_hub" | "compute_optimizer";
export type EnrollmentResult = { account_id: number; account_name: string; service: OptimizerService; ok: boolean; status?: string; error?: string };

export type CostAgentRec = {
  id: number;
  fingerprint: string;
  title: string;
  category: string;
  account_ids: number[];
  resources: string[];
  est_monthly_savings: number;
  confidence: "high" | "medium" | "low";
  effort: "low" | "medium" | "high";
  risk: "low" | "medium" | "high";
  evidence: string;
  steps: string[];
  status: "open" | "accepted" | "in_progress" | "done" | "dismissed";
  feedback: string | null;
  status_by: string | null;
  status_at: string | null;
  times_seen: number;
  in_latest_run: boolean;
  verified: boolean | null;
  verified_note: string | null;
  observed_monthly_savings: number | null;
};

export type CostAgentReport = {
  executive_summary: string;
  current_monthly_spend: number;
  achievable_monthly_spend: number;
  target_assessment: string;
  recommendations: unknown[];
  verified_savings: { fingerprint: string; outcome: string; observed_monthly_savings: number | null; note: string }[];
  questions: string[];
  data_gaps: string[];
};

export type CostAgentRun = {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: "running" | "done" | "failed" | "interrupted";
  trigger: string;
  model: string;
  error: string | null;
  turns: number;
  cost_explorer_calls: number;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  cache_write_tokens: number;
  run_cost_usd: number;
  steps: { at: string; text: string }[];
  report?: CostAgentReport | null;
};

export type CostAgentStatus = {
  configured: boolean;
  model: string;
  schedule_days: number;
  next_scheduled_at: string | null;
  target_monthly: number;
  spend: { last_complete_month: string | null; last_complete_month_total: number | null; last_30_days_total: number; by_month: Record<string, number> };
  latest_run: CostAgentRun | null;
  running_run: CostAgentRun | null;
};

export type CostAgentQuestion = { id: number; run_id: number; question: string; answer: string | null; answered_by: string | null; answered_at: string | null };
export type CostAgentNote = { id: number; topic: string; content: string; source: string; updated_at: string };

export type Me = {
  username: string;
  role_id: number;
  role_name: string;
  is_admin: boolean;
  permissions: string[];
};

export type Permission = { key: string; description: string; service: string };

export type Role = {
  id: number;
  name: string;
  is_admin: boolean;
  permissions: string[];
  user_count: number;
  created_at: string;
};

export type AppUser = {
  id: number;
  username: string;
  role_id: number;
  role_name: string;
  is_admin: boolean;
  is_active: boolean;
  created_at: string;
  last_login_at: string | null;
};

class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { "Content-Type": "application/json" },
    credentials: "include",
    ...init,
  });
  if (!res.ok) {
    const body = await res.text();
    throw new ApiError(res.status, `${res.status} ${res.statusText}: ${body}`);
  }
  if (res.status === 204) return undefined as T;
  return res.json();
}

export { ApiError };

function auditQuery(filters: AuditFilters) {
  const qs = new URLSearchParams();
  for (const [k, v] of Object.entries(filters)) if (v !== undefined && v !== "") qs.set(k, String(v));
  return qs.toString();
}

export const api = {
  // --- auth ---
  login: (username: string, password: string) =>
    request<Me>("/auth/login", { method: "POST", body: JSON.stringify({ username, password }) }),
  logout: () => request("/auth/logout", { method: "POST" }),
  me: () => request<Me>("/auth/me"),

  // --- roles & permissions (admin-only) ---
  listRoles: () => request<Role[]>("/roles"),
  createRole: (payload: { name: string; permissions: string[] }) =>
    request<Role>("/roles", { method: "POST", body: JSON.stringify(payload) }),
  updateRole: (id: number, payload: Partial<{ name: string; permissions: string[] }>) =>
    request<Role>(`/roles/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteRole: (id: number) => request(`/roles/${id}`, { method: "DELETE" }),
  permissionsCatalog: () => request<Permission[]>("/permissions/catalog"),

  // --- users (admin-only) ---
  listUsers: () => request<AppUser[]>("/users"),
  createUser: (payload: { username: string; password: string; role_id: number }) =>
    request<AppUser>("/users", { method: "POST", body: JSON.stringify(payload) }),
  updateUser: (id: number, payload: Partial<{ password: string; role_id: number; is_active: boolean }>) =>
    request<AppUser>(`/users/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteUser: (id: number) => request(`/users/${id}`, { method: "DELETE" }),

  // --- accounts ---
  listAccounts: () => request<Account[]>("/accounts"),
  createAccount: (payload: {
    name: string;
    aws_account_id: string;
    access_key_id: string;
    secret_access_key: string;
    regions: string[];
  }) => request<Account>("/accounts", { method: "POST", body: JSON.stringify(payload) }),
  updateAccount: (
    id: number,
    payload: Partial<{
      name: string;
      access_key_id: string;
      secret_access_key: string;
      regions: string[];
    }>
  ) => request<Account>(`/accounts/${id}`, { method: "PUT", body: JSON.stringify(payload) }),
  deleteAccount: (id: number) => request(`/accounts/${id}`, { method: "DELETE" }),

  // --- ec2 ---
  listAllInstances: () => request<Instance[]>("/ec2/instances"),
  startInstance: (accountId: number, region: string, instanceId: string) =>
    request(`/ec2/accounts/${accountId}/regions/${region}/instances/${instanceId}/start`, { method: "POST" }),
  stopInstance: (accountId: number, region: string, instanceId: string) =>
    request(`/ec2/accounts/${accountId}/regions/${region}/instances/${instanceId}/stop`, { method: "POST" }),

  // --- auto scaling ---
  listAllAsgs: () => request<Asg[]>("/asg/groups"),
  listLaunchTemplates: (accountId: number, region: string) =>
    request<LaunchTemplate[]>(`/asg/accounts/${accountId}/regions/${region}/launch-templates`),
  createAsg: (
    accountId: number,
    region: string,
    payload: {
      name: string;
      launch_template_name: string;
      min_size: number;
      max_size: number;
      desired_capacity: number;
      availability_zones: string[];
    }
  ) => request(`/asg/accounts/${accountId}/regions/${region}/groups`, { method: "POST", body: JSON.stringify(payload) }),
  updateAsgCapacity: (
    accountId: number,
    region: string,
    name: string,
    payload: Partial<{ min_size: number; max_size: number; desired_capacity: number }>
  ) =>
    request(`/asg/accounts/${accountId}/regions/${region}/groups/${name}/capacity`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  deleteAsg: (accountId: number, region: string, name: string) =>
    request(`/asg/accounts/${accountId}/regions/${region}/groups/${name}`, { method: "DELETE" }),

  // --- amis ---
  listAllAmis: () => request<Ami[]>("/ami/images"),
  createAmi: (accountId: number, region: string, payload: { instance_id: string; name: string; description?: string }) =>
    request<{ image_id: string }>(`/ami/accounts/${accountId}/regions/${region}/images`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deregisterAmi: (accountId: number, region: string, imageId: string) =>
    request(`/ami/accounts/${accountId}/regions/${region}/images/${imageId}`, { method: "DELETE" }),

  // --- snapshots ---
  listAllSnapshots: () => request<Snapshot[]>("/snapshots"),
  createSnapshot: (accountId: number, region: string, payload: { volume_id: string; description?: string }) =>
    request<{ snapshot_id: string }>(`/snapshots/accounts/${accountId}/regions/${region}`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  deleteSnapshot: (accountId: number, region: string, snapshotId: string) =>
    request(`/snapshots/accounts/${accountId}/regions/${region}/${snapshotId}`, { method: "DELETE" }),

  // --- lifecycle manager (DLM) ---
  listAllDlmPolicies: () => request<DlmPolicy[]>("/dlm/policies"),
  createDlmPolicy: (
    accountId: number,
    region: string,
    payload: {
      description: string;
      resource_type: string;
      target_tag_key: string;
      target_tag_value: string;
      schedule_name: string;
      interval_hours: number;
      retain_count: number;
      iam_role_arn: string;
    }
  ) =>
    request<{ policy_id: string }>(`/dlm/accounts/${accountId}/regions/${region}/policies`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  setDlmPolicyState: (accountId: number, region: string, policyId: string, state: "ENABLED" | "DISABLED") =>
    request(`/dlm/accounts/${accountId}/regions/${region}/policies/${policyId}/state`, {
      method: "PATCH",
      body: JSON.stringify({ state }),
    }),
  deleteDlmPolicy: (accountId: number, region: string, policyId: string) =>
    request(`/dlm/accounts/${accountId}/regions/${region}/policies/${policyId}`, { method: "DELETE" }),

  // --- key pairs ---
  listAllKeyPairs: () => request<KeyPair[]>("/keypairs"),
  createKeyPair: (accountId: number, region: string, keyName: string) =>
    request<KeyPairCreateResult>(`/keypairs/accounts/${accountId}/regions/${region}`, {
      method: "POST",
      body: JSON.stringify({ key_name: keyName }),
    }),
  importKeyPair: (accountId: number, region: string, keyName: string, publicKeyMaterial: string) =>
    request(`/keypairs/accounts/${accountId}/regions/${region}/import`, {
      method: "POST",
      body: JSON.stringify({ key_name: keyName, public_key_material: publicKeyMaterial }),
    }),
  deleteKeyPair: (accountId: number, region: string, keyName: string) =>
    request(`/keypairs/accounts/${accountId}/regions/${region}/${keyName}`, { method: "DELETE" }),

  // --- rds ---
  listAllRdsInstances: () => request<RdsInstance[]>("/rds/instances"),
  listAllRdsClusters: () => request<RdsCluster[]>("/rds/clusters"),
  listAllRdsSnapshots: () => request<RdsSnapshot[]>("/rds/snapshots"),
  createRdsInstance: (
    accountId: number,
    region: string,
    payload: {
      db_instance_identifier: string;
      engine: string;
      engine_version?: string;
      instance_class: string;
      allocated_storage: number;
      master_username: string;
      master_password: string;
      db_name?: string;
      multi_az: boolean;
      publicly_accessible: boolean;
      vpc_security_group_ids: string[];
    }
  ) => request(`/rds/accounts/${accountId}/regions/${region}/instances`, { method: "POST", body: JSON.stringify(payload) }),
  modifyRdsInstance: (
    accountId: number,
    region: string,
    identifier: string,
    payload: Partial<{ instance_class: string; allocated_storage: number; multi_az: boolean; apply_immediately: boolean }>
  ) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}`, {
      method: "PATCH",
      body: JSON.stringify(payload),
    }),
  startRdsInstance: (accountId: number, region: string, identifier: string) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}/start`, { method: "POST" }),
  stopRdsInstance: (accountId: number, region: string, identifier: string) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}/stop`, { method: "POST" }),
  rebootRdsInstance: (accountId: number, region: string, identifier: string) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}/reboot`, { method: "POST" }),
  deleteRdsInstance: (
    accountId: number,
    region: string,
    identifier: string,
    payload: { skip_final_snapshot: boolean; final_snapshot_identifier?: string }
  ) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}`, {
      method: "DELETE",
      body: JSON.stringify(payload),
    }),
  createRdsSnapshot: (accountId: number, region: string, payload: { db_instance_identifier: string; snapshot_id: string }) =>
    request(`/rds/accounts/${accountId}/regions/${region}/snapshots`, { method: "POST", body: JSON.stringify(payload) }),
  deleteRdsSnapshot: (accountId: number, region: string, snapshotId: string) =>
    request(`/rds/accounts/${accountId}/regions/${region}/snapshots/${snapshotId}`, { method: "DELETE" }),
  restoreRdsSnapshot: (
    accountId: number,
    region: string,
    snapshotId: string,
    payload: { new_db_instance_identifier: string; instance_class?: string; multi_az?: boolean }
  ) =>
    request(`/rds/accounts/${accountId}/regions/${region}/snapshots/${snapshotId}/restore`, {
      method: "POST",
      body: JSON.stringify({ ...payload, snapshot_id: snapshotId }),
    }),
  createRdsReadReplica: (
    accountId: number,
    region: string,
    sourceIdentifier: string,
    payload: { replica_identifier: string; instance_class?: string }
  ) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${sourceIdentifier}/read-replica`, {
      method: "POST",
      body: JSON.stringify({ ...payload, source_db_instance_identifier: sourceIdentifier }),
    }),
  promoteRdsReadReplica: (accountId: number, region: string, identifier: string) =>
    request(`/rds/accounts/${accountId}/regions/${region}/instances/${identifier}/promote`, { method: "POST" }),

  // --- Route 53 / ECR / ECS / EKS (read-only) ---
  // --- S3 (cached server-side for a few minutes) ---
  s3Buckets: (refresh = false) => request<S3BucketList>(`/s3/buckets${refresh ? "?refresh=true" : ""}`),
  listAllRoute53Zones: () => request<Route53Zone[]>("/route53/zones"),
  listAllRoute53Records: () => request<Route53Record[]>("/route53/records"),
  listRoute53Records: (accountId: number, zoneId: string) =>
    request<Route53RecordPage>(`/route53/accounts/${accountId}/zones/${encodeURIComponent(zoneId)}/records`),
  listAllEcrRepositories: () => request<EcrRepository[]>("/ecr/repositories"),
  listEcrImages: (accountId: number, region: string, repository: string) =>
    request<EcrImagePage>(`/ecr/accounts/${accountId}/regions/${region}/images?repository=${encodeURIComponent(repository)}`),
  listAllEcsClusters: () => request<EcsCluster[]>("/ecs/clusters"),
  listAllEcsServices: () => request<EcsService[]>("/ecs/services"),
  listAllEksClusters: () => request<EksCluster[]>("/eks/clusters"),
  listAllEksNodegroups: () => request<EksNodegroup[]>("/eks/nodegroups"),

  // --- connections map (cached server-side for a few minutes) ---
  topology: (refresh = false) => request<Topology>(`/topology${refresh ? "?refresh=true" : ""}`),

  // --- security groups ---
  listAllSecurityGroups: () => request<SecurityGroup[]>("/security-groups"),
  addSecurityGroupRule: (
    accountId: number,
    region: string,
    groupId: string,
    payload: { direction: "ingress" | "egress"; protocol: string; from_port?: number; to_port?: number; cidr: string; description?: string }
  ) =>
    request(`/security-groups/accounts/${accountId}/regions/${region}/${groupId}/rules`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  revokeSecurityGroupRule: (
    accountId: number,
    region: string,
    groupId: string,
    payload: { direction: "ingress" | "egress"; protocol: string; from_port?: number; to_port?: number; cidr: string; description?: string }
  ) =>
    request(`/security-groups/accounts/${accountId}/regions/${region}/${groupId}/rules/revoke`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),

  // --- IAM ---
  // Mutations are Admin-only on the backend (require_admin), regardless of the
  // permission matrix — IAM control can grant AWS-wide access.
  listIamUsers: () => request<IamUser[]>("/iam/users"),
  createIamUser: (accountId: number, payload: { user_name: string; groups?: string[] }) =>
    request<IamUser>(`/iam/accounts/${accountId}/users`, { method: "POST", body: JSON.stringify({ groups: [], ...payload }) }),
  deleteIamUser: (accountId: number, userName: string) => request(`/iam/accounts/${accountId}/users/${userName}`, { method: "DELETE" }),
  addUserToGroup: (accountId: number, userName: string, groupName: string) =>
    request(`/iam/accounts/${accountId}/users/${userName}/groups`, { method: "POST", body: JSON.stringify({ group_name: groupName }) }),
  removeUserFromGroup: (accountId: number, userName: string, groupName: string) =>
    request(`/iam/accounts/${accountId}/users/${userName}/groups/${groupName}`, { method: "DELETE" }),
  attachUserPolicy: (accountId: number, userName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/users/${userName}/policies`, { method: "POST", body: JSON.stringify({ policy_arn: policyArn }) }),
  detachUserPolicy: (accountId: number, userName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/users/${userName}/policies/${policyArn}`, { method: "DELETE" }),
  createIamAccessKey: (accountId: number, userName: string) =>
    request<IamAccessKeyCreateResult>(`/iam/accounts/${accountId}/users/${userName}/access-keys`, { method: "POST" }),
  setIamAccessKeyStatus: (accountId: number, userName: string, accessKeyId: string, status: "Active" | "Inactive") =>
    request(`/iam/accounts/${accountId}/users/${userName}/access-keys/${accessKeyId}`, {
      method: "PATCH",
      body: JSON.stringify({ status }),
    }),
  deleteIamAccessKey: (accountId: number, userName: string, accessKeyId: string) =>
    request(`/iam/accounts/${accountId}/users/${userName}/access-keys/${accessKeyId}`, { method: "DELETE" }),

  listIamGroups: () => request<IamGroup[]>("/iam/groups"),
  createIamGroup: (accountId: number, groupName: string) =>
    request<IamGroup>(`/iam/accounts/${accountId}/groups`, { method: "POST", body: JSON.stringify({ group_name: groupName }) }),
  deleteIamGroup: (accountId: number, groupName: string) => request(`/iam/accounts/${accountId}/groups/${groupName}`, { method: "DELETE" }),
  attachGroupPolicy: (accountId: number, groupName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/groups/${groupName}/policies`, { method: "POST", body: JSON.stringify({ policy_arn: policyArn }) }),
  detachGroupPolicy: (accountId: number, groupName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/groups/${groupName}/policies/${policyArn}`, { method: "DELETE" }),

  listIamRoles: () => request<IamRole[]>("/iam/roles"),
  createIamRole: (accountId: number, payload: { role_name: string; trust_policy: Record<string, unknown>; description?: string }) =>
    request<IamRole>(`/iam/accounts/${accountId}/roles`, { method: "POST", body: JSON.stringify(payload) }),
  deleteIamRole: (accountId: number, roleName: string) => request(`/iam/accounts/${accountId}/roles/${roleName}`, { method: "DELETE" }),
  attachRolePolicy: (accountId: number, roleName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/roles/${roleName}/policies`, { method: "POST", body: JSON.stringify({ policy_arn: policyArn }) }),
  detachRolePolicy: (accountId: number, roleName: string, policyArn: string) =>
    request(`/iam/accounts/${accountId}/roles/${roleName}/policies/${policyArn}`, { method: "DELETE" }),

  listIamPolicies: () => request<IamPolicy[]>("/iam/policies"),
  createIamPolicy: (accountId: number, payload: { policy_name: string; document: Record<string, unknown>; description?: string }) =>
    request<IamPolicy>(`/iam/accounts/${accountId}/policies`, { method: "POST", body: JSON.stringify(payload) }),
  deleteIamPolicy: (accountId: number, policyArn: string) => request(`/iam/accounts/${accountId}/policies/${policyArn}`, { method: "DELETE" }),
  searchManagedPolicies: (accountId: number, q: string) =>
    request<IamManagedPolicySummary[]>(`/iam/accounts/${accountId}/policies/search?q=${encodeURIComponent(q)}`),

  // --- billing ---
  billingSummary: () => request<Billing[]>("/billing/summary"),
  billingSyncStatus: () => request<BillingSyncStatus>("/billing/sync-status"),
  getBilling: (accountId: number) => request<Billing>(`/billing/accounts/${accountId}`),
  refreshBilling: (accountId: number) => request<Billing>(`/billing/accounts/${accountId}/refresh`, { method: "POST" }),

  // --- monthly billing history (for dashboard charts + month comparison) ---
  billingMonthlySummary: (accountId?: number) =>
    request<BillingMonthly[]>(`/billing/monthly/summary${accountId !== undefined ? `?account_id=${accountId}` : ""}`),
  refreshBillingMonthly: (accountId: number) =>
    request<BillingMonthly[]>(`/billing/accounts/${accountId}/monthly/refresh`, { method: "POST" }),

  // --- per-resource billing (real cost, last 14 days, requires AWS opt-in) ---
  resourceBillingSummary: () => request<ResourceBilling[]>("/billing/resources/summary"),
  refreshResourceBilling: (accountId: number, service: "ec2" | "rds") =>
    request<ResourceBilling>(`/billing/accounts/${accountId}/resources/${service}/refresh`, { method: "POST" }),

  // --- all-accounts XLSX report (background job, polled) ---
  startReport: () => request<ReportJob>("/reports", { method: "POST" }),
  listReports: () => request<ReportJob[]>("/reports"),
  latestFindings: () => request<LatestFindings>("/reports/latest-findings"),
  getReport: (id: string) => request<ReportJob>(`/reports/${id}`),
  downloadReport: async (id: string) => {
    const res = await fetch(`${API_BASE}/reports/${id}/download`, { credentials: "include" });
    if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}: ${await res.text()}`);
    return res.blob();
  },

  // --- AWS-native optimizers (Cost Optimization Hub / Compute Optimizer) ---
  optimizerStatus: () => request<OptimizerAccountStatus[]>("/optimizers/status"),
  optimizerFindings: (refresh = false) => request<OptimizerFindings>(`/optimizers/findings${refresh ? "?refresh=true" : ""}`),
  setOptimizerEnrollment: (service: OptimizerService, active: boolean, accountIds?: number[]) =>
    request<EnrollmentResult[]>("/optimizers/enrollment", {
      method: "POST",
      body: JSON.stringify({ service, active, account_ids: accountIds ?? null }),
    }),

  // --- AI cost agent ---
  costAgentStatus: () => request<CostAgentStatus>("/cost-agent/status"),
  startCostAgentRun: () => request<CostAgentRun>("/cost-agent/runs", { method: "POST" }),
  costAgentRuns: () => request<CostAgentRun[]>("/cost-agent/runs"),
  costAgentRecommendations: () => request<CostAgentRec[]>("/cost-agent/recommendations"),
  updateCostAgentRec: (id: number, payload: { status?: string; feedback?: string }) =>
    request<CostAgentRec>(`/cost-agent/recommendations/${id}`, { method: "PATCH", body: JSON.stringify(payload) }),
  costAgentQuestions: () => request<CostAgentQuestion[]>("/cost-agent/questions"),
  answerCostAgentQuestion: (id: number, answer: string) =>
    request(`/cost-agent/questions/${id}/answer`, { method: "POST", body: JSON.stringify({ answer }) }),
  costAgentNotes: () => request<CostAgentNote[]>("/cost-agent/notes"),
  saveCostAgentNote: (topic: string, content: string) =>
    request<CostAgentNote>("/cost-agent/notes", { method: "POST", body: JSON.stringify({ topic, content }) }),
  deleteCostAgentNote: (id: number) => request(`/cost-agent/notes/${id}`, { method: "DELETE" }),
  setCostAgentTarget: (target_monthly: number) =>
    request("/cost-agent/target", { method: "PUT", body: JSON.stringify({ target_monthly }) }),

  // --- CSV exports are built in the browser; this only records that one happened ---
  recordExport: (payload: { module: string; rows: number; scope: string }) =>
    request<void>("/exports", { method: "POST", body: JSON.stringify(payload) }),

  // --- activity log (read-only; recorded server-side by AuditMiddleware) ---
  auditEvents: (filters: AuditFilters, offset = 0, limit = 100) =>
    request<AuditEventPage>(`/audit/events?${auditQuery(filters)}&offset=${offset}&limit=${limit}`),
  auditFacets: () => request<AuditFacets>("/audit/facets"),
  exportAudit: async (filters: AuditFilters) => {
    const res = await fetch(`${API_BASE}/audit/export?${auditQuery(filters)}`, { credentials: "include" });
    if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}: ${await res.text()}`);
    return res.blob();
  },
  cloudTrailCrossCheck: (accountId: number, hours: number) =>
    request<CloudTrailCrossCheck>(`/audit/cloudtrail?account_id=${accountId}&hours=${hours}`),

  // --- AWS-issued invoices (live Invoicing API call, free) ---
  listInvoices: (start: string, end: string) =>
    request<Invoice[]>(`/billing/invoices?start=${start}&end=${end}`),
  // Returns the ZIP as a Blob — not JSON, so it bypasses request().
  downloadInvoicesZip: async (start: string, end: string, accountId?: number) => {
    const qs = `start=${start}&end=${end}${accountId !== undefined ? `&account_id=${accountId}` : ""}`;
    const res = await fetch(`${API_BASE}/billing/invoices/zip?${qs}`, { credentials: "include" });
    if (!res.ok) throw new ApiError(res.status, `${res.status} ${res.statusText}: ${await res.text()}`);
    return res.blob();
  },
  getInvoicePdf: (accountId: number, invoiceId: string) =>
    request<InvoicePdf>(`/billing/accounts/${accountId}/invoices/${encodeURIComponent(invoiceId)}/pdf`),
};
