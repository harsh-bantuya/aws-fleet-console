from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "dlm")


def list_policies_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    resp = client.get_lifecycle_policies()
    results = []
    for p in resp.get("Policies", []):
        results.append({
            "account_id": account.id,
            "account_name": account.name,
            "region": region,
            "policy_id": p["PolicyId"],
            "description": p.get("Description"),
            "state": p.get("State"),
            "target_tags": p.get("Tags") or {},
        })
    return results


def _dlm_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "policy_id": "ERROR",
        "description": str(exc),
        "state": "error",
        "target_tags": {},
    }


def list_all_policies(db: Session) -> list[dict]:
    return fan_out(db, list_policies_for, _dlm_error_row)


def create_policy(account: models.Account, region: str, payload: schemas.DlmPolicyCreate) -> str:
    client = _client(account, region)
    resp = client.create_lifecycle_policy(
        Description=payload.description,
        State="ENABLED",
        ExecutionRoleArn=payload.iam_role_arn,
        PolicyDetails={
            "ResourceTypes": [payload.resource_type],
            "TargetTags": [{"Key": payload.target_tag_key, "Value": payload.target_tag_value}],
            "Schedules": [{
                "Name": payload.schedule_name,
                "CreateRule": {"Interval": payload.interval_hours, "IntervalUnit": "HOURS"},
                "RetainRule": {"Count": payload.retain_count},
            }],
        },
    )
    return resp["PolicyId"]


def update_policy_state(account: models.Account, region: str, policy_id: str, state: str) -> None:
    client = _client(account, region)
    client.update_lifecycle_policy(PolicyId=policy_id, State=state)


def delete_policy(account: models.Account, region: str, policy_id: str) -> None:
    client = _client(account, region)
    client.delete_lifecycle_policy(PolicyId=policy_id)
