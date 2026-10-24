from sqlalchemy.orm import Session
from .. import models, schemas
from ..aws_client import get_client, fan_out


def _client(account: models.Account, region: str):
    return get_client(account, region, "ec2")


def _source_instance_id(tags: list[dict] | None) -> str | None:
    for tag in tags or []:
        if tag.get("Key") == "SourceInstanceId":
            return tag.get("Value")
    return None


def list_amis_for(account: models.Account, region: str) -> list[dict]:
    client = _client(account, region)
    resp = client.describe_images(Owners=["self"])
    results = []
    for img in resp["Images"]:
        results.append({
            "account_id": account.id,
            "account_name": account.name,
            "region": region,
            "image_id": img["ImageId"],
            "name": img.get("Name"),
            "state": img["State"],
            "creation_date": img.get("CreationDate"),
            "source_instance_id": _source_instance_id(img.get("Tags")),
        })
    return results


def _ami_error_row(account: models.Account, region: str, exc: Exception) -> dict:
    return {
        "account_id": account.id,
        "account_name": account.name,
        "region": region,
        "image_id": "ERROR",
        "name": str(exc),
        "state": "error",
        "creation_date": None,
        "source_instance_id": None,
    }


def list_all_amis(db: Session) -> list[dict]:
    return fan_out(db, list_amis_for, _ami_error_row)


def create_ami(account: models.Account, region: str, payload: schemas.AmiCreate) -> str:
    client = _client(account, region)
    resp = client.create_image(
        InstanceId=payload.instance_id,
        Name=payload.name,
        Description=payload.description or "",
        NoReboot=True,  # safer default: never force a reboot the caller didn't ask for
        TagSpecifications=[{
            "ResourceType": "image",
            "Tags": [{"Key": "SourceInstanceId", "Value": payload.instance_id}],
        }],
    )
    return resp["ImageId"]


def deregister_ami(account: models.Account, region: str, image_id: str) -> None:
    client = _client(account, region)
    client.deregister_image(ImageId=image_id)
