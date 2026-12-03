"""Which bot delivers each type of notification."""

from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.api.deps import get_db, require_admin
from app.api.routes.telegram.common import serialize_chat
from app.db.models.commands import ServerCommand, ServerCommandProject, ServerCommandTag
from app.db.models.deployments import AutoDeploymentProject
from app.db.models.telegram import TelegramBot, TelegramChat, TelegramNotificationRoute
from app.db.models.users import User
from app.schemas.telegram import RoutePayload

router = APIRouter(prefix="/api/v1/telegram", tags=["telegram"])


@router.get("/routing")
def get_routing(
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    categories = database.scalars(
        select(ServerCommandTag).order_by(func.lower(ServerCommandTag.name), ServerCommandTag.id)
    ).all()
    project_counts = dict(database.execute(
        select(ServerCommandProject.tag_id, func.count(ServerCommandProject.id))
        .where(ServerCommandProject.is_archived.is_(False), ServerCommandProject.tag_id.is_not(None))
        .group_by(ServerCommandProject.tag_id)
    ).all())
    deployments = database.scalars(
        select(AutoDeploymentProject)
        .where(AutoDeploymentProject.is_archived.is_(False))
        .order_by(AutoDeploymentProject.name, AutoDeploymentProject.id)
    ).all()
    bots = database.scalars(
        select(TelegramBot).order_by(TelegramBot.name, TelegramBot.id)
    ).all()
    approved_counts = dict(database.execute(
        select(TelegramChat.bot_id, func.count(TelegramChat.id))
        .where(TelegramChat.is_allowed.is_(True))
        .group_by(TelegramChat.bot_id)
    ).all())
    chats = database.scalars(
        select(TelegramChat)
        .join(TelegramBot, TelegramBot.id == TelegramChat.bot_id)
        .where(TelegramBot.is_active.is_(True), TelegramChat.is_allowed.is_(True))
        .order_by(TelegramBot.name, TelegramChat.label, TelegramChat.id)
    ).all()
    routes = database.scalars(select(TelegramNotificationRoute)).all()
    bot_by_id = {bot.id: bot for bot in bots}
    route_bot_ids: dict[tuple[str, int], list[int]] = {}
    for route in routes:
        route_bot_ids.setdefault((route.target_type, route.target_id), []).append(route.bot_id)
    for selected_bot_ids in route_bot_ids.values():
        selected_bot_ids.sort()
    return {
        "command_categories": [{
            "id": category.id,
            "name": category.name,
            "project_count": project_counts.get(category.id, 0),
        } for category in categories],
        "deployments": [{
            "id": item.id,
            "name": item.name,
            "provider": item.provider,
            "repository_url": item.repository_url,
            "branch": item.branch,
            "trigger_event": item.trigger_event,
            "is_active": item.is_active,
        } for item in deployments],
        "bots": [{
            "id": bot.id,
            "name": bot.name,
            "username": bot.username,
            "is_active": bot.is_active,
            "approved_chat_count": approved_counts.get(bot.id, 0),
        } for bot in bots],
        "chats": [{
            **serialize_chat(chat),
            "bot_id": chat.bot_id,
            "bot_name": bot_by_id[chat.bot_id].name,
        } for chat in chats if chat.bot_id in bot_by_id],
        "routes": [{
            "target_type": target_type,
            "target_id": target_id,
            "bot_ids": selected_bot_ids,
        } for (target_type, target_id), selected_bot_ids in route_bot_ids.items()],
    }


@router.put("/routing/{target_type}/{target_id}")
def save_route(
    target_type: Literal["command", "deployment", "category_success", "category_failure"],
    target_id: int,
    payload: RoutePayload,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> dict:
    if target_type in {"category_success", "category_failure"}:
        target = database.get(ServerCommandTag, target_id)
        if target is None:
            raise HTTPException(status_code=404, detail="Command category not found")
    elif target_type == "command":
        target = database.get(ServerCommand, target_id)
        project = database.get(ServerCommandProject, target.project_id) if target else None
        if target is None or target.is_archived or project is None or project.is_archived:
            raise HTTPException(status_code=404, detail="Active command not found")
    else:
        target = database.get(AutoDeploymentProject, target_id)
        if target is None or target.is_archived:
            raise HTTPException(status_code=404, detail="Deployment webhook not found")
    bot_ids = list(dict.fromkeys(payload.bot_ids))
    if bot_ids:
        selected_bots = database.scalars(select(TelegramBot).where(
            TelegramBot.id.in_(bot_ids),
            TelegramBot.is_active.is_(True),
        )).all()
        if len(selected_bots) != len(bot_ids):
            raise HTTPException(status_code=404, detail="One or more active Telegram bots were not found")
        approved_bot_ids = set(database.scalars(
            select(TelegramChat.bot_id).where(
                TelegramChat.bot_id.in_(bot_ids),
                TelegramChat.is_allowed.is_(True),
            ).distinct()
        ).all())
        if approved_bot_ids != set(bot_ids):
            raise HTTPException(status_code=400, detail="Each selected bot must have at least one approved chat")

    existing_routes = database.scalars(select(TelegramNotificationRoute).where(
        TelegramNotificationRoute.target_type == target_type,
        TelegramNotificationRoute.target_id == target_id,
    )).all()
    existing_by_bot = {route.bot_id: route for route in existing_routes}
    selected_bot_ids = set(bot_ids)
    for route in existing_routes:
        if route.bot_id not in selected_bot_ids:
            database.delete(route)
    for bot_id in bot_ids:
        if bot_id not in existing_by_bot:
            database.add(TelegramNotificationRoute(
                target_type=target_type,
                target_id=target_id,
                bot_id=bot_id,
            ))
    database.commit()
    return {"target_type": target_type, "target_id": target_id, "bot_ids": bot_ids}


@router.delete("/routing/{target_type}/{target_id}", status_code=status.HTTP_204_NO_CONTENT)
def delete_route(
    target_type: Literal["command", "deployment", "category_success", "category_failure"],
    target_id: int,
    _: User = Depends(require_admin),
    database: Session = Depends(get_db),
) -> None:
    routes = database.scalars(select(TelegramNotificationRoute).where(
        TelegramNotificationRoute.target_type == target_type,
        TelegramNotificationRoute.target_id == target_id,
    )).all()
    if routes:
        for route in routes:
            database.delete(route)
        database.commit()
