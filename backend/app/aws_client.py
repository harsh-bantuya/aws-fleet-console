import contextvars
from concurrent.futures import ThreadPoolExecutor, as_completed
from typing import Callable

import boto3
from botocore.config import Config
from sqlalchemy.orm import Session

from . import models
from .audit_context import user_agent_marker
from .crypto import decrypt_secret


def get_client(account: models.Account, region: str, service_name: str, config: Config | None = None):
    """Single choke point for building a boto3 client from a stored account's
    credentials. Every service module (EC2, ASG, AMI, snapshots, DLM, key pairs)
    goes through this so credential handling never gets duplicated — and so every call
    carries the acting app user in its User-Agent (see audit_context), which is what lets
    CloudTrail events made with the shared key be attributed to a person."""
    creds = account.credential
    return boto3.client(
        service_name,
        region_name=region,
        aws_access_key_id=creds.access_key_id,
        aws_secret_access_key=decrypt_secret(creds.encrypted_secret_key),
        config=Config(user_agent_extra=user_agent_marker()).merge(config or Config()),
    )


def enabled_region_jobs(db: Session) -> list[tuple[models.Account, str]]:
    jobs = []
    for account in db.query(models.Account).all():
        # Force both lazy relationships to load here, sequentially, in the caller's
        # thread — not later inside get_client(), which fan_out calls from a pool of
        # worker threads. SQLAlchemy's Session isn't thread-safe, so a lazy load
        # triggered concurrently from multiple workers can corrupt the query
        # (observed as bogus AttributeErrors / "tuple index out of range" under load).
        _ = account.credential
        for enabled_region in account.regions:
            if enabled_region.enabled:
                jobs.append((account, enabled_region.region_code))
    return jobs


def account_fan_out(
    db: Session,
    worker: Callable[[models.Account], list[dict]],
    error_row: Callable[[models.Account, Exception], dict],
) -> list[dict]:
    """Same as fan_out, but for a partition-global service (IAM, Invoicing) that has
    no per-region data — one job per account instead of per (account, region)."""
    accounts = db.query(models.Account).all()
    for account in accounts:
        _ = account.credential  # see the eager-load note in enabled_region_jobs
    results: list[dict] = []
    with ThreadPoolExecutor(max_workers=min(10, max(1, len(accounts)))) as pool:
        # copy_context per job so worker threads still know which app user they act for
        futures = {pool.submit(contextvars.copy_context().run, worker, account): account for account in accounts}
        for future in as_completed(futures):
            account = futures[future]
            try:
                results.extend(future.result())
            except Exception as exc:
                results.append(error_row(account, exc))
    return results


def fan_out(
    db: Session,
    worker: Callable[[models.Account, str], list[dict]],
    error_row: Callable[[models.Account, str, Exception], dict],
) -> list[dict]:
    """Run `worker(account, region)` across every enabled (account, region) pair in
    parallel, same pattern as the original EC2 aggregation: a failure in one job never
    fails the whole request, it's surfaced as a single synthetic error row instead."""
    jobs = enabled_region_jobs(db)
    results: list[dict] = []
    with ThreadPoolExecutor(max_workers=min(10, max(1, len(jobs)))) as pool:
        futures = {
            pool.submit(contextvars.copy_context().run, worker, account, region): (account, region) for account, region in jobs
        }
        for future in as_completed(futures):
            account, region = futures[future]
            try:
                results.extend(future.result())
            except Exception as exc:
                results.append(error_row(account, region, exc))
    return results
