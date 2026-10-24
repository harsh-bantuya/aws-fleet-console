// Rolls up raw AWS service names ("Amazon Relational Database Service", "EC2 - Other", …)
// into a handful of plain-language categories a non-technical reader recognizes.
// Order is fixed and doubles as the chart color order (identity, never re-sorted).
export const CATEGORY_ORDER = ["Compute", "Database", "Storage", "Networking", "Security", "Monitoring", "Messaging", "Other"] as const;
export type Category = (typeof CATEGORY_ORDER)[number];

// Dataviz categorical slots 1–7 (CSS vars, light/dark steps in globals.css), fixed order — "Other" is a neutral
// gray catch-all rather than the 8th hue, per the palette's own "fold into Other" rule.
export const CATEGORY_COLOR: Record<Category, string> = {
  Compute: "var(--viz-1)",
  Database: "var(--viz-2)",
  Storage: "var(--viz-3)",
  Networking: "var(--viz-4)",
  Security: "var(--viz-5)",
  Monitoring: "var(--viz-6)",
  Messaging: "var(--viz-7)",
  Other: "var(--viz-other)",
};

const EXACT_MAP: Record<string, Category> = {
  "EC2 - Other": "Compute",
  "Amazon Elastic Compute Cloud - Compute": "Compute",
  "AWS Lambda": "Compute",
  "Amazon Elastic Container Service": "Compute",
  "Amazon Elastic Kubernetes Service": "Compute",
  "Amazon Lightsail": "Compute",
  "Amazon Relational Database Service": "Database",
  "Amazon DynamoDB": "Database",
  "Amazon ElastiCache": "Database",
  "Amazon Redshift": "Database",
  "Amazon Simple Storage Service": "Storage",
  "Amazon Elastic Block Store": "Storage",
  "AWS Backup": "Storage",
  "Amazon Elastic File System": "Storage",
  "Amazon CloudFront": "Networking",
  "Amazon Elastic Load Balancing": "Networking",
  "Amazon Virtual Private Cloud": "Networking",
  "Amazon Route 53": "Networking",
  "Amazon API Gateway": "Networking",
  "AWS Direct Connect": "Networking",
  "AWS WAF": "Security",
  "AWS Secrets Manager": "Security",
  "AWS Certificate Manager": "Security",
  "AWS Key Management Service": "Security",
  "Amazon GuardDuty": "Security",
  "AWS Shield": "Security",
  "AWS Identity and Access Management Access Analyzer": "Security",
  AmazonCloudWatch: "Monitoring",
  "CloudWatch Events": "Monitoring",
  "AWS CloudTrail": "Monitoring",
  "AWS Config": "Monitoring",
  "Amazon Simple Email Service": "Messaging",
  "Amazon Simple Notification Service": "Messaging",
  "Amazon Simple Queue Service": "Messaging",
  "AWS Billing Conductor": "Other",
  "Tax": "Other",
};

const KEYWORD_RULES: [RegExp, Category][] = [
  [/compute|ec2|lambda|lightsail|kubernetes|container/i, "Compute"],
  [/database|rds|dynamodb|redshift|elasticache|neptune|aurora/i, "Database"],
  [/storage|s3|ebs|efs|backup|glacier/i, "Storage"],
  [/cloudfront|load balanc|vpc|route 53|api gateway|direct connect|transit gateway|network/i, "Networking"],
  [/waf|secrets manager|certificate|key management|guardduty|shield|firewall|security/i, "Security"],
  [/cloudwatch|cloudtrail|config|x-ray|observability/i, "Monitoring"],
  [/simple email|simple notification|simple queue|messaging|eventbridge/i, "Messaging"],
];

export function categoryFor(service: string): Category {
  if (EXACT_MAP[service]) return EXACT_MAP[service];
  for (const [pattern, category] of KEYWORD_RULES) {
    if (pattern.test(service)) return category;
  }
  return "Other";
}
