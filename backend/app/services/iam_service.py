import contextvars
import json
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Callable, TypeVar
from urllib.parse import unquote

from botocore.exceptions import ClientError
from fastapi import HTTPException
from sqlalchemy.orm import Session

from .. import models
from ..aws_client import account_fan_out, get_client

# IAM is a partition-global service — there's no per-region data, boto3 just needs
# *a* region name to build the client. Every other module here fans out per
# (account, region); IAM fans out per account only.
IAM_REGION = "us-east-1"

T = TypeVar("T")
R = TypeVar("R")


def _client(account: models.Account):
    return get_client(account, IAM_REGION, "iam")


def _aws_message(exc: ClientError) -> str:
    return exc.response.get("Error", {}).get("Message", str(exc))


def _parse_document(raw) -> dict:
    """IAM's wire format for a policy document (AssumeRolePolicyDocument,
    PolicyVersion.Document) is a URL-encoded JSON string, but botocore's own
    `json_decode_policies` handler already decodes it for us — so `raw` normally
    arrives as a plain dict. Falls back to decoding it ourselves in case that ever
    changes, rather than assuming either shape."""
    return raw if isinstance(raw, dict) else json.loads(unquote(raw))


def _parallel_map(items: list[T], fn: Callable[[T], R], max_workers: int = 8) -> list[R]:
    if not items:
        return []
    with ThreadPoolExecutor(max_workers=min(max_workers, len(items))) as pool:
        # copy_context per item so AWS calls in workers still carry the acting app user
        futures = [pool.submit(contextvars.copy_context().run, fn, item) for item in items]
        return [f.result() for f in futures]


# --- users ---


def _attached_policies_for(client, kind: str, name: str) -> list[dict]:
    """`kind` is 'user' | 'group' | 'role' — boto3's list_attached_*_policies calls
    only differ by the kwarg name and method name, both spelled out here."""
    kwarg = f"{kind.capitalize()}Name"
    paginator = client.get_paginator(f"list_attached_{kind}_policies")
    attached = []
    for page in paginator.paginate(**{kwarg: name}):
        for p in page.get("AttachedPolicies", []):
            attached.append({"policy_name": p["PolicyName"], "policy_arn": p["PolicyArn"]})
    return attached


def _access_keys_for(client, user_name: str) -> list[dict]:
    resp = client.list_access_keys(UserName=user_name)
    return [
        {"access_key_id": k["AccessKeyId"], "status": k["Status"], "created": k["CreateDate"]}
        for k in resp.get("AccessKeyMetadata", [])
    ]


def _groups_for_user(client, user_name: str) -> list[str]:
    paginator = client.get_paginator("list_groups_for_user")
    return [g["GroupName"] for page in paginator.paginate(UserName=user_name) for g in page.get("Groups", [])]


def _user_row(account: models.Account, client, user: dict) -> dict:
    name = user["UserName"]
    return {
        "account_id": account.id,
        "account_name": account.name,
        "user_name": name,
        "user_id": user["UserId"],
        "arn": user["Arn"],
        "created": user["CreateDate"],
        "password_last_used": user.get("PasswordLastUsed"),
        "groups": _groups_for_user(client, name),
        "attached_policies": _attached_policies_for(client, "user", name),
        "access_keys": _access_keys_for(client, name),
    }


def _users_for_account(account: models.Account) -> list[dict]:
    client = _client(account)
    paginator = client.get_paginator("list_users")
    users = [u for page in paginator.paginate() for u in page.get("Users", [])]
    return _parallel_map(users, lambda u: _user_row(account, client, u))


def _user_error_row(account: models.Account, exc: Exception) -> dict:
    now = datetime.now(timezone.utc)
    return {
        "account_id": account.id,
        "account_name": account.name,
        "user_name": "ERROR",
        "user_id": "",
        "arn": str(exc),
        "created": now,
        "password_last_used": None,
        "groups": [],
        "attached_policies": [],
        "access_keys": [],
    }


def list_all_users(db: Session) -> list[dict]:
    return account_fan_out(db, _users_for_account, _user_error_row)


def create_user(account: models.Account, user_name: str, groups: list[str]) -> dict:
    client = _client(account)
    try:
        user = client.create_user(UserName=user_name)["User"]
        for group_name in groups:
            client.add_user_to_group(GroupName=group_name, UserName=user_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    return _user_row(account, client, user)


def delete_user(account: models.Account, user_name: str) -> None:
    """AWS refuses DeleteUser while the user still owns anything — access keys, a
    console password, MFA devices, inline/attached policies, or group membership.
    We clear all of that first so "delete" here means delete, not "delete unless
    you clean up five other things first"."""
    client = _client(account)
    try:
        for key in _access_keys_for(client, user_name):
            client.delete_access_key(UserName=user_name, AccessKeyId=key["access_key_id"])
        for group_name in _groups_for_user(client, user_name):
            client.remove_user_from_group(GroupName=group_name, UserName=user_name)
        for policy in _attached_policies_for(client, "user", user_name):
            client.detach_user_policy(UserName=user_name, PolicyArn=policy["policy_arn"])
        for policy_name in client.list_user_policies(UserName=user_name).get("PolicyNames", []):
            client.delete_user_policy(UserName=user_name, PolicyName=policy_name)
        try:
            client.get_login_profile(UserName=user_name)
            client.delete_login_profile(UserName=user_name)
        except client.exceptions.NoSuchEntityException:
            pass
        for device in client.list_mfa_devices(UserName=user_name).get("MFADevices", []):
            client.deactivate_mfa_device(UserName=user_name, SerialNumber=device["SerialNumber"])
        client.delete_user(UserName=user_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def add_user_to_group(account: models.Account, user_name: str, group_name: str) -> None:
    try:
        _client(account).add_user_to_group(GroupName=group_name, UserName=user_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def remove_user_from_group(account: models.Account, user_name: str, group_name: str) -> None:
    try:
        _client(account).remove_user_from_group(GroupName=group_name, UserName=user_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def attach_user_policy(account: models.Account, user_name: str, policy_arn: str) -> None:
    try:
        _client(account).attach_user_policy(UserName=user_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def detach_user_policy(account: models.Account, user_name: str, policy_arn: str) -> None:
    try:
        _client(account).detach_user_policy(UserName=user_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def create_access_key(account: models.Account, user_name: str) -> dict:
    client = _client(account)
    try:
        key = client.create_access_key(UserName=user_name)["AccessKey"]
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    return {
        "access_key_id": key["AccessKeyId"],
        "secret_access_key": key["SecretAccessKey"],
        "status": key["Status"],
        "created": key["CreateDate"],
    }


def set_access_key_status(account: models.Account, user_name: str, access_key_id: str, status: str) -> None:
    try:
        _client(account).update_access_key(UserName=user_name, AccessKeyId=access_key_id, Status=status)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def delete_access_key(account: models.Account, user_name: str, access_key_id: str) -> None:
    try:
        _client(account).delete_access_key(UserName=user_name, AccessKeyId=access_key_id)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


# --- groups ---


def _group_members(client, group_name: str) -> list[str]:
    paginator = client.get_paginator("get_group")
    return [u["UserName"] for page in paginator.paginate(GroupName=group_name) for u in page.get("Users", [])]


def _group_row(account: models.Account, client, group: dict) -> dict:
    name = group["GroupName"]
    return {
        "account_id": account.id,
        "account_name": account.name,
        "group_name": name,
        "group_id": group["GroupId"],
        "arn": group["Arn"],
        "created": group["CreateDate"],
        "members": _group_members(client, name),
        "attached_policies": _attached_policies_for(client, "group", name),
    }


def _groups_for_account(account: models.Account) -> list[dict]:
    client = _client(account)
    paginator = client.get_paginator("list_groups")
    groups = [g for page in paginator.paginate() for g in page.get("Groups", [])]
    return _parallel_map(groups, lambda g: _group_row(account, client, g))


def _group_error_row(account: models.Account, exc: Exception) -> dict:
    now = datetime.now(timezone.utc)
    return {
        "account_id": account.id,
        "account_name": account.name,
        "group_name": "ERROR",
        "group_id": "",
        "arn": str(exc),
        "created": now,
        "members": [],
        "attached_policies": [],
    }


def list_all_groups(db: Session) -> list[dict]:
    return account_fan_out(db, _groups_for_account, _group_error_row)


def create_group(account: models.Account, group_name: str) -> dict:
    client = _client(account)
    try:
        group = client.create_group(GroupName=group_name)["Group"]
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    return _group_row(account, client, group)


def delete_group(account: models.Account, group_name: str) -> None:
    client = _client(account)
    try:
        for user_name in _group_members(client, group_name):
            client.remove_user_from_group(GroupName=group_name, UserName=user_name)
        for policy in _attached_policies_for(client, "group", group_name):
            client.detach_group_policy(GroupName=group_name, PolicyArn=policy["policy_arn"])
        for policy_name in client.list_group_policies(GroupName=group_name).get("PolicyNames", []):
            client.delete_group_policy(GroupName=group_name, PolicyName=policy_name)
        client.delete_group(GroupName=group_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def attach_group_policy(account: models.Account, group_name: str, policy_arn: str) -> None:
    try:
        _client(account).attach_group_policy(GroupName=group_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def detach_group_policy(account: models.Account, group_name: str, policy_arn: str) -> None:
    try:
        _client(account).detach_group_policy(GroupName=group_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


# --- roles ---


def _role_row(account: models.Account, client, role: dict) -> dict:
    name = role["RoleName"]
    return {
        "account_id": account.id,
        "account_name": account.name,
        "role_name": name,
        "role_id": role["RoleId"],
        "arn": role["Arn"],
        "created": role["CreateDate"],
        "description": role.get("Description"),
        "trust_policy": _parse_document(role["AssumeRolePolicyDocument"]) if role.get("AssumeRolePolicyDocument") else {},
        "attached_policies": _attached_policies_for(client, "role", name),
    }


def _roles_for_account(account: models.Account) -> list[dict]:
    client = _client(account)
    paginator = client.get_paginator("list_roles")
    roles = [r for page in paginator.paginate() for r in page.get("Roles", [])]
    return _parallel_map(roles, lambda r: _role_row(account, client, r))


def _role_error_row(account: models.Account, exc: Exception) -> dict:
    now = datetime.now(timezone.utc)
    return {
        "account_id": account.id,
        "account_name": account.name,
        "role_name": "ERROR",
        "role_id": "",
        "arn": str(exc),
        "created": now,
        "description": None,
        "trust_policy": {},
        "attached_policies": [],
    }


def list_all_roles(db: Session) -> list[dict]:
    return account_fan_out(db, _roles_for_account, _role_error_row)


def create_role(account: models.Account, role_name: str, trust_policy: dict, description: str | None) -> dict:
    client = _client(account)
    try:
        kwargs = {"RoleName": role_name, "AssumeRolePolicyDocument": json.dumps(trust_policy)}
        if description:
            kwargs["Description"] = description
        role = client.create_role(**kwargs)["Role"]
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    return _role_row(account, client, role)


def delete_role(account: models.Account, role_name: str) -> None:
    """Clears attached/inline policies first, same reasoning as delete_user. A role
    still wired into an instance profile (or a permissions boundary) will surface
    AWS's own DeleteConflict message rather than us guessing at that cleanup."""
    client = _client(account)
    try:
        for policy in _attached_policies_for(client, "role", role_name):
            client.detach_role_policy(RoleName=role_name, PolicyArn=policy["policy_arn"])
        for policy_name in client.list_role_policies(RoleName=role_name).get("PolicyNames", []):
            client.delete_role_policy(RoleName=role_name, PolicyName=policy_name)
        client.delete_role(RoleName=role_name)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def attach_role_policy(account: models.Account, role_name: str, policy_arn: str) -> None:
    try:
        _client(account).attach_role_policy(RoleName=role_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def detach_role_policy(account: models.Account, role_name: str, policy_arn: str) -> None:
    try:
        _client(account).detach_role_policy(RoleName=role_name, PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


# --- customer-managed policies ---


def _policy_document(client, policy_arn: str, default_version_id: str) -> dict:
    version = client.get_policy_version(PolicyArn=policy_arn, VersionId=default_version_id)["PolicyVersion"]
    return _parse_document(version["Document"])


def _policy_row(account: models.Account, client, policy: dict) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "policy_name": policy["PolicyName"],
        "arn": policy["Arn"],
        "description": policy.get("Description"),
        "attachment_count": policy.get("AttachmentCount", 0),
        "created": policy["CreateDate"],
        "updated": policy["UpdateDate"],
        "document": _policy_document(client, policy["Arn"], policy["DefaultVersionId"]),
    }


def _customer_policies_for_account(account: models.Account) -> list[dict]:
    client = _client(account)
    paginator = client.get_paginator("list_policies")
    policies = [p for page in paginator.paginate(Scope="Local") for p in page.get("Policies", [])]
    return _parallel_map(policies, lambda p: _policy_row(account, client, p))


def _policy_error_row(account: models.Account, exc: Exception) -> dict:
    now = datetime.now(timezone.utc)
    return {
        "account_id": account.id,
        "account_name": account.name,
        "policy_name": "ERROR",
        "arn": str(exc),
        "description": None,
        "attachment_count": 0,
        "created": now,
        "updated": now,
        "document": {},
    }


def list_all_customer_policies(db: Session) -> list[dict]:
    return account_fan_out(db, _customer_policies_for_account, _policy_error_row)


def create_policy(account: models.Account, policy_name: str, document: dict, description: str | None) -> dict:
    client = _client(account)
    try:
        kwargs = {"PolicyName": policy_name, "PolicyDocument": json.dumps(document)}
        if description:
            kwargs["Description"] = description
        policy = client.create_policy(**kwargs)["Policy"]
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))
    return _policy_row(account, client, policy)


def delete_policy(account: models.Account, policy_arn: str) -> None:
    """DeletePolicy refuses while the policy is attached to anything or has more
    than one version — detach everywhere and prune non-default versions first."""
    client = _client(account)
    try:
        entities = client.list_entities_for_policy(PolicyArn=policy_arn)
        for u in entities.get("PolicyUsers", []):
            client.detach_user_policy(UserName=u["UserName"], PolicyArn=policy_arn)
        for g in entities.get("PolicyGroups", []):
            client.detach_group_policy(GroupName=g["GroupName"], PolicyArn=policy_arn)
        for r in entities.get("PolicyRoles", []):
            client.detach_role_policy(RoleName=r["RoleName"], PolicyArn=policy_arn)
        for version in client.list_policy_versions(PolicyArn=policy_arn).get("Versions", []):
            if not version["IsDefaultVersion"]:
                client.delete_policy_version(PolicyArn=policy_arn, VersionId=version["VersionId"])
        client.delete_policy(PolicyArn=policy_arn)
    except ClientError as exc:
        raise HTTPException(status_code=400, detail=_aws_message(exc))


def search_managed_policies(account: models.Account, query: str, max_results: int = 30, max_scanned: int = 2000) -> list[dict]:
    """A search-as-you-type picker over AWS's ~1,500 managed policies (there's no
    server-side name filter in the API) plus this account's own customer-managed
    ones. Scans at most `max_scanned` policies so an unmatched query can't hang."""
    client = _client(account)
    query_lower = query.strip().lower()
    paginator = client.get_paginator("list_policies")
    matches: list[dict] = []
    scanned = 0
    for page in paginator.paginate(Scope="All"):
        for p in page.get("Policies", []):
            scanned += 1
            if not query_lower or query_lower in p["PolicyName"].lower():
                matches.append({"policy_name": p["PolicyName"], "arn": p["Arn"], "description": p.get("Description")})
                if len(matches) >= max_results:
                    return matches
        if scanned >= max_scanned:
            break
    return matches
