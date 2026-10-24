"""Static on-demand pricing estimates (us-east-1, USD) — not a Cost Explorer call.

Cost Explorer only reports actual spend aggregated per account/service, never
per-instance, so there's no free way to get a real dollar figure for a single
EC2 instance or DB instance without enabling paid resource-level tracking.
Instead we estimate from published on-demand rates, keyed by instance
type/class. Rates are approximate and meant for relative comparison across
resources, not as a substitute for the Billing page's real Cost Explorer data.
"""

HOURS_PER_MONTH = 730
STORAGE_USD_PER_GB_MONTH = 0.115  # gp2 general purpose SSD

DEFAULT_EC2_HOURLY = 0.10
EC2_HOURLY_USD: dict[str, float] = {
    "t2.nano": 0.0058,
    "t2.micro": 0.0116,
    "t2.small": 0.023,
    "t2.medium": 0.0464,
    "t2.large": 0.0928,
    "t2.xlarge": 0.1856,
    "t2.2xlarge": 0.3712,
    "t3.nano": 0.0052,
    "t3.micro": 0.0104,
    "t3.small": 0.0208,
    "t3.medium": 0.0416,
    "t3.large": 0.0832,
    "t3.xlarge": 0.1664,
    "t3.2xlarge": 0.3328,
    "t3a.micro": 0.0094,
    "t3a.small": 0.0188,
    "t3a.medium": 0.0376,
    "t3a.large": 0.0752,
    "t4g.micro": 0.0084,
    "t4g.small": 0.0168,
    "t4g.medium": 0.0336,
    "t4g.large": 0.0672,
    "m5.large": 0.096,
    "m5.xlarge": 0.192,
    "m5.2xlarge": 0.384,
    "m5.4xlarge": 0.768,
    "m5a.large": 0.086,
    "m6i.large": 0.096,
    "m6g.large": 0.077,
    "c5.large": 0.085,
    "c5.xlarge": 0.17,
    "c5.2xlarge": 0.34,
    "c6g.large": 0.068,
    "r5.large": 0.126,
    "r5.xlarge": 0.252,
    "r5.2xlarge": 0.504,
    "r6g.large": 0.1008,
    "i3.large": 0.156,
    "z1d.large": 0.186,
}

DEFAULT_RDS_HOURLY = 0.15
RDS_HOURLY_USD: dict[str, float] = {
    "db.t3.micro": 0.017,
    "db.t3.small": 0.034,
    "db.t3.medium": 0.068,
    "db.t3.large": 0.136,
    "db.t4g.micro": 0.016,
    "db.t4g.small": 0.032,
    "db.t4g.medium": 0.065,
    "db.t4g.large": 0.129,
    "db.m5.large": 0.171,
    "db.m5.xlarge": 0.342,
    "db.m5.2xlarge": 0.684,
    "db.m6g.large": 0.155,
    "db.r5.large": 0.24,
    "db.r5.xlarge": 0.48,
    "db.r6g.large": 0.217,
}


def ec2_estimate(instance_type: str, state: str) -> tuple[float, float]:
    """Returns (estimated_hourly_cost, estimated_monthly_cost). Compute only
    accrues while the instance is running — stopped instances estimate to $0."""
    rate = EC2_HOURLY_USD.get(instance_type, DEFAULT_EC2_HOURLY)
    hourly = rate if state == "running" else 0.0
    return round(hourly, 4), round(hourly * HOURS_PER_MONTH, 2)


def rds_estimate(
    instance_class: str, multi_az: bool, allocated_storage: int | None, status: str
) -> tuple[float, float]:
    """Returns (estimated_hourly_cost, estimated_monthly_cost). Storage bills
    regardless of run state; compute stops accruing once the instance is stopped.
    Multi-AZ roughly doubles both, matching the standby replica AWS bills for."""
    compute_rate = RDS_HOURLY_USD.get(instance_class, DEFAULT_RDS_HOURLY)
    compute_hourly = 0.0 if status == "stopped" else compute_rate
    storage_hourly = ((allocated_storage or 0) * STORAGE_USD_PER_GB_MONTH) / HOURS_PER_MONTH
    multiplier = 2 if multi_az else 1
    hourly = (compute_hourly + storage_hourly) * multiplier
    return round(hourly, 4), round(hourly * HOURS_PER_MONTH, 2)


# --- S3 storage (per GB-month, first-50TB tier, us-east-1) ---
# Keyed by the CloudWatch `StorageType` dimension of AWS/S3 BucketSizeBytes, so each
# storage class in a bucket is priced at its own rate. Overhead entries are the per-object
# metadata AWS bills alongside archived objects, at the rate of the class it's billed in.
S3_GB_MONTH_USD: dict[str, float] = {
    "StandardStorage": 0.023,
    "IntelligentTieringFAStorage": 0.023,
    "IntelligentTieringIAStorage": 0.0125,
    "IntelligentTieringAIAStorage": 0.004,
    "IntelligentTieringAAStorage": 0.0036,
    "IntelligentTieringDAAStorage": 0.00099,
    "StandardIAStorage": 0.0125,
    "StandardIASizeOverhead": 0.0125,
    "OneZoneIAStorage": 0.01,
    "OneZoneIASizeOverhead": 0.01,
    "ReducedRedundancyStorage": 0.024,
    "GlacierInstantRetrievalStorage": 0.004,
    "GlacierIRSizeOverhead": 0.004,
    "GlacierStorage": 0.0036,
    "GlacierStagingStorage": 0.023,
    "GlacierObjectOverhead": 0.0036,
    "GlacierS3ObjectOverhead": 0.023,
    "DeepArchiveStorage": 0.00099,
    "DeepArchiveObjectOverhead": 0.00099,
    "DeepArchiveS3ObjectOverhead": 0.023,
    "DeepArchiveStagingStorage": 0.023,
    "ExpressOneZone": 0.11,
}
DEFAULT_S3_GB_MONTH = 0.023
# Rough regional uplift over us-east-1 Standard ($0.023); unlisted regions use 1.0.
S3_REGION_MULTIPLIER: dict[str, float] = {
    "ap-south-1": 1.087,
    "ap-southeast-1": 1.087,
    "ap-southeast-2": 1.087,
    "ap-northeast-1": 1.087,
    "eu-central-1": 1.065,
    "eu-west-2": 1.043,
    "sa-east-1": 1.761,
    "us-west-1": 1.130,
}
BYTES_PER_GB = 1024 ** 3


def s3_storage_estimate(bytes_by_storage_type: dict[str, float], region: str) -> float:
    """Estimated monthly USD for what's stored right now. Storage only — requests, data
    transfer, retrievals, and volume discounts past 50 TB aren't included."""
    multiplier = S3_REGION_MULTIPLIER.get(region, 1.0)
    total = sum(
        (size / BYTES_PER_GB) * S3_GB_MONTH_USD.get(storage_type, DEFAULT_S3_GB_MONTH) * multiplier
        for storage_type, size in bytes_by_storage_type.items()
    )
    return round(total, 2)
