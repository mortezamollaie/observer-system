"""Per-user feature permissions (commands, deployments, containers) and their resource keys."""

from app.db.models.users import User

FEATURE_KEYS = ("commands", "deployments", "containers")


def feature_permission_values(user: User, feature: str) -> list[str]:
    if user.is_admin:
        return ["*"]
    saved = user.feature_permissions or {}
    value = saved.get(feature, [])
    if value is True:
        return ["*"]
    if not isinstance(value, list):
        return []
    return list(dict.fromkeys(str(item) for item in value if isinstance(item, (str, int)) and not isinstance(item, bool)))


def feature_permissions_for(user: User) -> dict[str, list[str]]:
    return {feature: feature_permission_values(user, feature) for feature in FEATURE_KEYS}


def has_feature_access(user: User, feature: str, resource_id: str | int | None = None) -> bool:
    if user.is_admin:
        return True
    values = feature_permission_values(user, feature)
    if resource_id is None:
        return bool(values)
    return "*" in values or str(resource_id) in values


def container_permission_key(server_id: int, container_id: str) -> str:
    return f"{server_id}:{container_id}"
