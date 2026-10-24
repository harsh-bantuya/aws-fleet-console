from sqlalchemy.orm import Session
from .. import models
from ..aws_client import get_client, fan_out

# Images load per repository on demand; a cap keeps one huge repo from timing out the page.
MAX_IMAGES = 1000


def _client(account: models.Account, region: str):
    return get_client(account, region, "ecr")


def list_repositories_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    results = []
    for page in client.get_paginator("describe_repositories").paginate():
        for r in page["repositories"]:
            encryption = r.get("encryptionConfiguration") or {}
            results.append({
                "account_id": account.id,
                "account_name": account.name,
                "region": region,
                "repository_name": r["repositoryName"],
                "repository_uri": r.get("repositoryUri", ""),
                "arn": r.get("repositoryArn", ""),
                "created_at": r.get("createdAt"),
                "tag_mutability": r.get("imageTagMutability"),
                "scan_on_push": (r.get("imageScanningConfiguration") or {}).get("scanOnPush", False),
                "encryption": encryption.get("encryptionType"),
            })
    return results


def _error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "repository_name": "ERROR",
        "repository_uri": str(exc),
        "arn": "",
        "created_at": None,
        "tag_mutability": None,
        "scan_on_push": False,
        "encryption": None,
    }


def list_all_repositories(db: Session) -> list[dict]:
    return fan_out(db, list_repositories_for, _error_row)


def list_images(account: models.Account, region: str, repository: str) -> dict:
    client = _client(account, region)
    images = []
    pages = client.get_paginator("describe_images").paginate(
        repositoryName=repository, PaginationConfig={"MaxItems": MAX_IMAGES, "PageSize": 100}
    )
    for page in pages:
        for img in page["imageDetails"]:
            findings = img.get("imageScanFindingsSummary") or {}
            images.append({
                "digest": img["imageDigest"],
                "tags": img.get("imageTags", []),
                "pushed_at": img.get("imagePushedAt"),
                "size_bytes": img.get("imageSizeInBytes"),
                "last_pulled_at": img.get("lastRecordedPullTime"),
                "media_type": img.get("artifactMediaType") or img.get("imageManifestMediaType"),
                "scan_status": (img.get("imageScanStatus") or {}).get("status"),
                "finding_counts": findings.get("findingSeverityCounts", {}),
            })
    images.sort(key=lambda i: i["pushed_at"].timestamp() if i["pushed_at"] else 0, reverse=True)
    return {"truncated": len(images) >= MAX_IMAGES, "images": images}
