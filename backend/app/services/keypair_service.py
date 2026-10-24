from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def list_keypairs_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    resp = client.describe_key_pairs()
    results = []
    for kp in resp.get("KeyPairs", []):
        results.append({
            "account_id": account.id,
            "account_name": account.name,
            "region": region,
            "key_name": kp["KeyName"],
            "key_pair_id": kp.get("KeyPairId", ""),
            "fingerprint": kp.get("KeyFingerprint"),
            "type": kp.get("KeyType"),
            "created": kp["CreateTime"].isoformat() if kp.get("CreateTime") else None,
        })
    return results


def _keypair_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "key_name": "ERROR",
        "key_pair_id": "",
        "fingerprint": None,
        "type": None,
        "created": str(exc),
    }


def list_all_keypairs(db: Session) -> list[dict]:
    return fan_out(db, list_keypairs_for, _keypair_error_row)


def create_keypair(account: models.Account, region: str, key_name: str) -> dict:
    """The private key material is only ever available in this response — AWS never
    stores or returns it again, so there is nothing for us to persist or read back later."""
    client = _client(account, region)
    resp = client.create_key_pair(KeyName=key_name)
    return {
        "key_name": resp["KeyName"],
        "key_pair_id": resp.get("KeyPairId", ""),
        "fingerprint": resp.get("KeyFingerprint"),
        "private_key": resp["KeyMaterial"],
    }


def import_keypair(account: models.Account, region: str, payload: schemas.KeyPairImport) -> dict:
    client = _client(account, region)
    resp = client.import_key_pair(
        KeyName=payload.key_name,
        PublicKeyMaterial=payload.public_key_material.encode(),
    )
    return {
        "key_name": resp["KeyName"],
        "key_pair_id": resp.get("KeyPairId", ""),
        "fingerprint": resp.get("KeyFingerprint"),
    }


def delete_keypair(account: models.Account, region: str, key_name: str) -> None:
    client = _client(account, region)
    client.delete_key_pair(KeyName=key_name)
