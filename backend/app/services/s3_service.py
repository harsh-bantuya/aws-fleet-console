"""S3 buckets across every account: size, estimated storage cost, and whether each bucket
is publicly accessible — plus the settings that decide that (Block Public Access, policy,
ACLs) and the usual hygiene ones (versioning, encryption, lifecycle).

S3 bucket listing is global (one call per account), but every per-bucket call has to go
to the bucket's own region, and sizes come from CloudWatch in that region. Sizes are the
daily `BucketSizeBytes` / `NumberOfObjects` storage metrics AWS publishes for free — never
an object listing, which would be slow and billed per request on large buckets. Those
metrics lag by about a day, which the UI states.

Roughly 9 API calls per bucket, so the assembled result is cached for a few minutes.
"""

import contextvars
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from botocore.exceptions import ClientError
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import account_fan_out, get_client
from . import pricing_service

CACHE_TTL_SECONDS = 600
_BUCKET_WORKERS = 8

_PUBLIC_GRANTEES = {
    "http://acs.amazonaws.com/groups/global/AllUsers": "everyone",
    "http://acs.amazonaws.com/groups/global/AuthenticatedUsers": "any AWS account",
}
_BPA_FLAGS = ("BlockPublicAcls", "IgnorePublicAcls", "BlockPublicPolicy", "RestrictPublicBuckets")
# Error codes that mean "this setting isn't configured", not "we couldn't check".
_NOT_CONFIGURED = {
    "NoSuchPublicAccessBlockConfiguration",
    "NoSuchBucketPolicy",
    "OwnershipControlsNotFoundError",
    "ServerSideEncryptionConfigurationNotFoundError",
    "NoSuchLifecycleConfiguration",
    "NoSuchWebsiteConfiguration",
}

_cache_lock = threading.Lock()
_cache: dict = {"at": 0.0, "generated_at": None, "buckets": None}


def _code(exc: ClientError) -> str:
    return exc.response.get("Error", {}).get("Code", "")


def _probe(errors: list[str], label: str, fn, default=None):
    """Run one per-bucket call. "Not configured" answers return `default`; anything else
    (usually AccessDenied) is recorded so the UI can say the check was incomplete."""
    try:
        return fn()
    except ClientError as exc:
        if _code(exc) not in _NOT_CONFIGURED:
            errors.append(f"{label}: {_code(exc) or exc}")
        return default


def _account_bpa(account: models.Account) -> tuple[dict | None, str | None]:
    client = get_client(account, "us-east-1", "s3control")
    try:
        return client.get_public_access_block(AccountId=account.aws_account_id)["PublicAccessBlockConfiguration"], None
    except ClientError as exc:
        if _code(exc) == "NoSuchPublicAccessBlockConfiguration":
            return {}, None
        return None, f"account Block Public Access: {_code(exc) or exc}"


def _bucket_details(account: models.Account, bucket: dict, account_bpa: dict | None) -> dict:
    name = bucket["Name"]
    region = bucket["Region"]
    s3 = get_client(account, region, "s3")
    errors: list[str] = []

    bucket_bpa = _probe(errors, "Block Public Access", lambda: s3.get_public_access_block(Bucket=name)["PublicAccessBlockConfiguration"], {})
    policy_public = _probe(errors, "policy status", lambda: s3.get_bucket_policy_status(Bucket=name)["PolicyStatus"]["IsPublic"], False)
    ownership = _probe(
        errors, "object ownership", lambda: s3.get_bucket_ownership_controls(Bucket=name)["OwnershipControls"]["Rules"][0]["ObjectOwnership"]
    )
    acl_grants = _probe(errors, "ACL", lambda: s3.get_bucket_acl(Bucket=name)["Grants"], [])
    versioning = _probe(errors, "versioning", lambda: s3.get_bucket_versioning(Bucket=name).get("Status"))
    encryption_rules = _probe(
        errors, "encryption", lambda: s3.get_bucket_encryption(Bucket=name)["ServerSideEncryptionConfiguration"]["Rules"], []
    )
    lifecycle_rules = _probe(errors, "lifecycle", lambda: s3.get_bucket_lifecycle_configuration(Bucket=name)["Rules"], [])
    website = _probe(errors, "website", lambda: bool(s3.get_bucket_website(Bucket=name)), False)

    # Effective Block Public Access: a flag is on if either the account or the bucket sets it.
    effective = {f: bool((account_bpa or {}).get(f) or (bucket_bpa or {}).get(f)) for f in _BPA_FLAGS}

    # ACLs are switched off entirely when object ownership is "bucket owner enforced".
    acls_disabled = ownership == "BucketOwnerEnforced"
    acl_public_to = sorted({
        f"{_PUBLIC_GRANTEES[g['Grantee']['URI']]} ({g['Permission'].lower().replace('_', ' ')})"
        for g in acl_grants or []
        if g.get("Grantee", {}).get("URI") in _PUBLIC_GRANTEES
    })

    reasons: list[str] = []
    if policy_public and not effective["RestrictPublicBuckets"]:
        reasons.append("bucket policy grants public access")
    if acl_public_to and not acls_disabled and not effective["IgnorePublicAcls"]:
        reasons.append("ACL grants " + ", ".join(acl_public_to))
    if website and reasons:
        reasons.append("static website hosting is on")

    if reasons:
        status = "public"
    elif all(effective.values()):
        status = "blocked"
    else:
        status = "not_public"  # nothing public today, but Block Public Access wouldn't stop it

    sse = (encryption_rules[0].get("ApplyServerSideEncryptionByDefault") or {}) if encryption_rules else {}
    return {
        "name": name,
        "region": region,
        "created_at": bucket.get("CreationDate"),
        "public_status": status,
        "public_reasons": reasons,
        "block_public_access": effective,
        "account_fully_blocked": bool(account_bpa) and all(account_bpa.get(f) for f in _BPA_FLAGS),
        "policy_public": bool(policy_public),
        "acl_public_to": acl_public_to,
        "acls_disabled": acls_disabled,
        "object_ownership": ownership,
        "website_enabled": bool(website),
        "versioning": versioning or "Disabled",
        "encryption": sse.get("SSEAlgorithm"),
        "kms_key": sse.get("KMSMasterKeyID"),
        "bucket_key_enabled": bool(encryption_rules and encryption_rules[0].get("BucketKeyEnabled")),
        "lifecycle_rules": len([r for r in lifecycle_rules or [] if r.get("Status") == "Enabled"]),
        "check_errors": errors,
    }


def _metrics_for_region(account: models.Account, region: str, names: set[str]) -> dict[str, dict]:
    """Latest daily size (per storage class) and object count for each bucket in `region`."""
    cw = get_client(account, region, "cloudwatch")
    series: list[tuple[str, str, str]] = []  # (bucket, metric, storage type)
    for metric in ("BucketSizeBytes", "NumberOfObjects"):
        for page in cw.get_paginator("list_metrics").paginate(Namespace="AWS/S3", MetricName=metric):
            for m in page["Metrics"]:
                dims = {d["Name"]: d["Value"] for d in m["Dimensions"]}
                if dims.get("BucketName") in names:
                    series.append((dims["BucketName"], metric, dims.get("StorageType", "")))

    out: dict[str, dict] = {}
    end = datetime.now(timezone.utc)
    start = end - timedelta(days=4)  # metrics are daily and land ~1 day late
    for i in range(0, len(series), 500):  # GetMetricData takes up to 500 queries
        batch = series[i:i + 500]
        queries = [{
            "Id": f"m{j}",
            "MetricStat": {
                "Metric": {"Namespace": "AWS/S3", "MetricName": metric, "Dimensions": [
                    {"Name": "BucketName", "Value": bucket}, {"Name": "StorageType", "Value": storage_type}]},
                "Period": 86400,
                "Stat": "Average",
            },
        } for j, (bucket, metric, storage_type) in enumerate(batch)]
        for page in cw.get_paginator("get_metric_data").paginate(MetricDataQueries=queries, StartTime=start, EndTime=end):
            for result in page["MetricDataResults"]:
                if not result["Values"]:
                    continue
                bucket, metric, storage_type = batch[int(result["Id"][1:])]
                latest = max(zip(result["Timestamps"], result["Values"]), key=lambda tv: tv[0])
                entry = out.setdefault(bucket, {"by_class": {}, "objects": None, "as_of": None})
                if metric == "BucketSizeBytes":
                    entry["by_class"][storage_type] = latest[1]
                else:
                    entry["objects"] = int(latest[1])
                entry["as_of"] = max(filter(None, [entry["as_of"], latest[0]]))
    return out


def buckets_for_account(account: models.Account) -> list[dict]:
    s3 = get_client(account, "us-east-1", "s3")
    buckets: list[dict] = []
    for page in s3.get_paginator("list_buckets").paginate():
        for b in page["Buckets"]:
            region = b.get("BucketRegion")
            if not region:  # older API responses don't include it
                region = s3.get_bucket_location(Bucket=b["Name"]).get("LocationConstraint") or "us-east-1"
                region = "eu-west-1" if region == "EU" else region
            buckets.append({**b, "Region": region})
    if not buckets:
        return []

    account_bpa, account_bpa_error = _account_bpa(account)

    by_region: dict[str, set[str]] = {}
    for b in buckets:
        by_region.setdefault(b["Region"], set()).add(b["Name"])

    with ThreadPoolExecutor(max_workers=_BUCKET_WORKERS) as pool:
        # copy_context per job keeps the acting app user on these AWS calls (see audit_context)
        detail_futures = [pool.submit(contextvars.copy_context().run, _bucket_details, account, b, account_bpa) for b in buckets]
        metric_futures = {r: pool.submit(contextvars.copy_context().run, _metrics_for_region, account, r, names) for r, names in by_region.items()}

        metrics: dict[str, dict] = {}
        metric_errors: dict[str, str] = {}
        for region, future in metric_futures.items():
            try:
                metrics.update(future.result())
            except Exception as exc:
                metric_errors[region] = f"size metrics: {exc}"

        rows = []
        for b, future in zip(buckets, detail_futures):
            try:
                detail = future.result()
            except Exception as exc:  # e.g. bucket in a region this key can't reach
                detail = _unknown_detail(b["Name"], b["Region"], b.get("CreationDate"), exc)
            m = metrics.get(b["Name"], {})
            by_class = m.get("by_class", {})
            if account_bpa_error:
                detail["check_errors"].append(account_bpa_error)
            if b["Region"] in metric_errors:
                detail["check_errors"].append(metric_errors[b["Region"]])
            rows.append({
                "account_id": account.id,
                "account_name": account.name,
                **detail,
                "size_bytes": sum(by_class.values()) if by_class else None,
                "object_count": m.get("objects"),
                "storage_by_class": by_class,
                "metrics_as_of": m.get("as_of"),
                "est_monthly_storage_cost": pricing_service.s3_storage_estimate(by_class, b["Region"]) if by_class else None,
            })
    return rows


def _unknown_detail(name: str, region: str, created_at, exc: Exception) -> dict:
    return {
        "name": name, "region": region, "created_at": created_at, "public_status": "unknown", "public_reasons": [],
        "block_public_access": {}, "account_fully_blocked": False, "policy_public": False, "acl_public_to": [],
        "acls_disabled": False, "object_ownership": None, "website_enabled": False, "versioning": "Unknown",
        "encryption": None, "kms_key": None, "bucket_key_enabled": False, "lifecycle_rules": 0, "check_errors": [str(exc)],
    }


def _error_row(account: models.Account, exc: Exception) -> dict:
    """One row standing in for an account whose buckets couldn't be listed at all."""
    return {
        "account_id": account.id, "account_name": account.name, **_unknown_detail("ERROR", "", None, exc),
        "size_bytes": None, "object_count": None, "storage_by_class": {}, "metrics_as_of": None, "est_monthly_storage_cost": None,
    }


def invalidate_cache() -> None:
    with _cache_lock:
        _cache.update(at=0.0, generated_at=None, buckets=None)


def get_buckets(db: Session, refresh: bool = False) -> dict:
    with _cache_lock:
        fresh = _cache["buckets"] is not None and time.time() - _cache["at"] < CACHE_TTL_SECONDS
        if fresh and not refresh:
            return {"generated_at": _cache["generated_at"], "from_cache": True, "buckets": _cache["buckets"]}
    buckets = account_fan_out(db, buckets_for_account, _error_row)
    buckets.sort(key=lambda b: (b["account_name"].lower(), b["name"]))
    generated_at = datetime.now(timezone.utc)
    with _cache_lock:
        _cache.update(at=time.time(), generated_at=generated_at, buckets=buckets)
    return {"generated_at": generated_at, "from_cache": False, "buckets": buckets}
