export type TrustPolicyPresetKey = "ec2" | "lambda" | "ecs_tasks" | "cross_account" | "custom";

export const TRUST_POLICY_PRESET_LABELS: Record<TrustPolicyPresetKey, string> = {
  ec2: "EC2 instance",
  lambda: "Lambda function",
  ecs_tasks: "ECS task",
  cross_account: "Another AWS account",
  custom: "Custom JSON",
};

function servicePrincipalDocument(service: string) {
  return {
    Version: "2012-10-17",
    Statement: [{ Effect: "Allow", Principal: { Service: service }, Action: "sts:AssumeRole" }],
  };
}

export function trustPolicyForPreset(preset: TrustPolicyPresetKey, crossAccountId: string): object | null {
  switch (preset) {
    case "ec2":
      return servicePrincipalDocument("ec2.amazonaws.com");
    case "lambda":
      return servicePrincipalDocument("lambda.amazonaws.com");
    case "ecs_tasks":
      return servicePrincipalDocument("ecs-tasks.amazonaws.com");
    case "cross_account":
      if (!crossAccountId.trim()) return null;
      return {
        Version: "2012-10-17",
        Statement: [
          { Effect: "Allow", Principal: { AWS: `arn:aws:iam::${crossAccountId.trim()}:root` }, Action: "sts:AssumeRole" },
        ],
      };
    case "custom":
      return null;
  }
}
