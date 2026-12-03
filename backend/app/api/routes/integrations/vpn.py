"""VPN subscriptions and nodes checked by the VPN worker."""

import json
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.api.deps import get_current_user, get_db
from app.core.crypto import decrypt_credential, encrypt_credential
from app.db.models.users import User
from app.db.models.vpn import VpnNode, VpnSubscription
from app.schemas.vpn import VpnImportRequest
from app.services.integrations.vpn import VpnImportError, fetch_subscription, parse_subscription_content

router = APIRouter(prefix="/api/v1/vpn", tags=["vpn"])


def serialize_node(node: VpnNode) -> dict[str, Any]:
    return {
        "id": node.id,
        "name": node.name,
        "protocol": node.protocol,
        "server_host": node.server_host,
        "server_port": node.server_port,
        "status": node.status,
        "latency_ms": node.latency_ms,
        "last_checked_at": node.last_checked_at,
        "last_error": node.last_error,
    }


def serialize_subscription(subscription: VpnSubscription) -> dict[str, Any]:
    return {
        "id": subscription.id,
        "name": subscription.name,
        "source_type": subscription.source_type,
        "created_at": subscription.created_at,
        "nodes": [serialize_node(node) for node in subscription.nodes],
    }


@router.get("/subscriptions")
def list_subscriptions(
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> list[dict[str, Any]]:
    records = database.scalars(
        select(VpnSubscription)
        .where(VpnSubscription.owner_id == user.id)
        .options(selectinload(VpnSubscription.nodes))
        .order_by(VpnSubscription.created_at.desc())
    ).all()
    return [serialize_subscription(record) for record in records]


@router.post("/subscriptions", status_code=status.HTTP_201_CREATED)
def import_subscription(
    payload: VpnImportRequest,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    source_url = payload.subscription_url.strip() if payload.subscription_url else ""
    try:
        content = fetch_subscription(source_url) if source_url else payload.config_text or ""
        imported_nodes = parse_subscription_content(content)
    except (VpnImportError, ValueError) as error:
        detail = str(error) if isinstance(error, VpnImportError) else "The configuration links could not be parsed."
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=detail) from None

    if source_url:
        name = payload.name.strip() or "VPN subscription"
        source_type = "subscription"
    else:
        name = payload.name.strip() or "Imported configurations"
        source_type = "manual"

    subscription = VpnSubscription(
        owner_id=user.id,
        name=name[:160],
        source_type=source_type,
        source_url_encrypted=encrypt_credential(source_url) if source_url else "",
    )
    for item in imported_nodes:
        subscription.nodes.append(VpnNode(
            owner_id=user.id,
            name=item["name"],
            protocol=item["protocol"],
            server_host=item["server_host"],
            server_port=item["server_port"],
            outbound_json_encrypted=encrypt_credential(json.dumps(item["outbound"], separators=(",", ":"))),
        ))
    database.add(subscription)
    database.commit()
    database.refresh(subscription)
    return serialize_subscription(subscription)


@router.post("/subscriptions/{subscription_id}/refresh")
def refresh_subscription(
    subscription_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> dict[str, Any]:
    subscription = database.scalar(
        select(VpnSubscription)
        .where(VpnSubscription.id == subscription_id, VpnSubscription.owner_id == user.id)
        .options(selectinload(VpnSubscription.nodes))
    )
    if subscription is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="VPN import not found")
    if subscription.source_type != "subscription" or not subscription.source_url_encrypted:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="This import has no subscription URL to refresh")
    try:
        source_url = decrypt_credential(subscription.source_url_encrypted)
        imported_nodes = parse_subscription_content(fetch_subscription(source_url))
    except (VpnImportError, ValueError, RuntimeError) as error:
        detail = str(error) if isinstance(error, VpnImportError) else "The subscription could not be refreshed."
        raise HTTPException(status_code=status.HTTP_422_UNPROCESSABLE_ENTITY, detail=detail) from None

    subscription.nodes.clear()
    for item in imported_nodes:
        subscription.nodes.append(VpnNode(
            owner_id=user.id,
            name=item["name"],
            protocol=item["protocol"],
            server_host=item["server_host"],
            server_port=item["server_port"],
            outbound_json_encrypted=encrypt_credential(json.dumps(item["outbound"], separators=(",", ":"))),
        ))
    database.commit()
    database.refresh(subscription)
    return serialize_subscription(subscription)


@router.delete("/subscriptions/{subscription_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_subscription(
    subscription_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> None:
    subscription = database.scalar(select(VpnSubscription).where(
        VpnSubscription.id == subscription_id,
        VpnSubscription.owner_id == user.id,
    ))
    if subscription is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="VPN import not found")
    database.delete(subscription)
    database.commit()


@router.delete("/nodes/{node_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_node(
    node_id: int,
    user: User = Depends(get_current_user),
    database: Session = Depends(get_db),
) -> None:
    node = database.scalar(select(VpnNode).where(VpnNode.id == node_id, VpnNode.owner_id == user.id))
    if node is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="VPN node not found")
    database.delete(node)
    database.commit()
