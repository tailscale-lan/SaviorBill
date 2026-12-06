"""与面板的后台同步：把流量和状态同步回计费系统，检查 API 令牌有效期。"""

from __future__ import annotations

import logging
from datetime import timedelta
from typing import TYPE_CHECKING

from sqlalchemy import text

from utils.datetime_utils import utc_now

from .client import PanelAuthError, PanelError, token_expires_at
from .config import load_config
from .issuer import _ts

if TYPE_CHECKING:
    from .plugin import SubscriptionPlugin

SYNC_JOB = "sync"
COMPONENT = "subscription.sync"
TITLE = "Синхронизация панели"
TOKEN_COMPONENT = "subscription.token"
TOKEN_TITLE = "Токен панели"
log = logging.getLogger("saviorbill.plugins.subscription")
TOKEN_WARN_DAYS = 7
PAGE = 500
ORPHAN_GRACE = timedelta(minutes=30)

_UPDATE = text(
    """
    UPDATE plugin_subscription.panel_links SET
        panel_user_id = :uid, short_uuid = :short, panel_status = :status,
        used_bytes = :used, limit_bytes = :limit, reset_strategy = :reset,
        last_reset_at = :last_reset, device_limit = :devices, online_at = :online,
        expire_at = :expire, synced_at = NOW(), updated_at = NOW()
    WHERE panel_username = :uname
    """
)


async def check_token(plugin: SubscriptionPlugin, token: str) -> None:
    exp = token_expires_at(token)
    if exp is None:
        await plugin.alerts.set_status(TOKEN_COMPONENT, TOKEN_TITLE, True, "У токена нет срока действия")
        return
    left = exp - utc_now()
    if left <= timedelta(days=TOKEN_WARN_DAYS):
        days = max(0, left.days)
        await plugin.alerts.set_status(
            TOKEN_COMPONENT, TOKEN_TITLE, False, f"Токен панели истекает через {days} дн.", {"expires_at": exp.isoformat()}
        )
        await plugin.alerts.raise_alert(
            "subscription.token_expiring", TOKEN_COMPONENT, "Токен панели скоро истечёт",
            f"API-токен панели истекает {exp:%Y-%m-%d %H:%M} (UTC). "
            "Создайте новый токен в панели и обновите его в настройках плагина.",
            key=exp.isoformat(),
        )
    else:
        await plugin.alerts.set_status(
            TOKEN_COMPONENT, TOKEN_TITLE, True, f"Токен действует до {exp:%Y-%m-%d}", {"expires_at": exp.isoformat()}
        )


async def reconcile(plugin: SubscriptionPlugin, client, prefix: str, seen: dict[str, dict]) -> dict[str, int]:
    """清理面板上计费系统里已经不存在的东西。

    * 管理员删除了用户：订单随之级联删除，但面板用户还在，需要删掉（只删
      创建时间较早的，以免误删还没来得及提交关联记录的新开通）。
    * 账户被封禁或按本人要求注销：停用访问；解封后若订单仍有效则重新启用。
    """
    ids: dict[int, dict] = {}
    for name, user in seen.items():
        tail = name[len(prefix):]
        if tail.isdigit():
            ids[int(tail)] = user
    deleted = disabled = enabled = 0
    cutoff = utc_now() - ORPHAN_GRACE
    async with plugin.get_db_session() as session:
        existing = set(
            (
                await session.scalars(
                    text("SELECT id FROM user_services WHERE id = ANY(:ids)"), {"ids": list(ids)}
                )
            ).all()
        ) if ids else set()
        blocked = (
            await session.execute(
                text(
                    """
                    SELECT l.usvc_id, l.panel_user_id, (r.key = 'banned') AS banned
                    FROM plugin_subscription.panel_links l
                    JOIN accounts a ON a.id = l.account_id
                    JOIN user_services u ON u.id = l.usvc_id
                    LEFT JOIN roles r ON r.id = a.role_id
                    WHERE l.panel_user_id IS NOT NULL AND (
                        (r.key = 'banned' AND l.panel_status = 'ACTIVE')
                        OR (r.key IS DISTINCT FROM 'banned' AND l.blocked_at IS NOT NULL
                            AND u.status = 'active')
                    )
                    """
                )
            )
        ).all()
        for usvc_id, user in ids.items():
            created = _ts(user.get("createdAt"))
            if usvc_id in existing or created is None or created > cutoff:
                continue
            log.info("panel orphan usvc=%s panel_user=%s: deleting", usvc_id, user["id"])
            await client.delete_user(int(user["id"]))
            await session.execute(
                text("DELETE FROM plugin_subscription.panel_links WHERE usvc_id = :id"), {"id": usvc_id}
            )
            deleted += 1
        for row in blocked:
            log.info("account banned=%s usvc=%s panel_user=%s", row.banned, row.usvc_id, row.panel_user_id)
            if row.banned:
                await client.disable_user(int(row.panel_user_id))
                disabled += 1
            else:
                await client.enable_user(int(row.panel_user_id))
                enabled += 1
            await session.execute(
                text(
                    """
                    UPDATE plugin_subscription.panel_links
                    SET panel_status = :st, blocked_at = CASE WHEN :banned THEN NOW() END
                    WHERE usvc_id = :id
                    """
                ),
                {"id": row.usvc_id, "st": "DISABLED" if row.banned else "ACTIVE", "banned": row.banned},
            )
        await session.commit()
    return {"deleted": deleted, "disabled": disabled, "enabled": enabled}


async def sync_panel(plugin: SubscriptionPlugin) -> dict[str, int]:
    async with plugin.get_db_session() as session:
        cfg = await load_config(plugin, session)
    if not cfg.configured:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, "Панель не настроена")
        return {}
    await check_token(plugin, cfg.token)
    client = cfg.client()
    prefix = f"{cfg.username_prefix}_"
    seen: dict[str, dict] = {}
    stats = {"panel_users": 0, "updated": 0, "missing": 0}
    try:
        start = 0
        while True:
            users, total = await client.list_users(start, PAGE)
            stats["panel_users"] = total
            async with plugin.get_db_session() as session:
                for user in users:
                    name = str(user.get("username") or "")
                    if not name.startswith(prefix):
                        continue
                    seen[name] = user
                    traffic = user.get("userTraffic") or {}
                    res = await session.execute(
                        _UPDATE,
                        {
                            "uname": name,
                            "uid": int(user["id"]),
                            "short": user.get("shortUuid"),
                            "status": user.get("status"),
                            "used": int(traffic.get("usedTrafficBytes") or 0),
                            "limit": int(user.get("trafficLimitBytes") or 0),
                            "reset": user.get("trafficLimitStrategy"),
                            "last_reset": _ts(user.get("lastTrafficResetAt")),
                            "devices": user.get("hwidDeviceLimit"),
                            "online": _ts(traffic.get("onlineAt")),
                            "expire": _ts(user.get("expireAt")),
                        },
                    )
                    stats["updated"] += res.rowcount or 0
                await session.commit()
            start += len(users)
            if not users or start >= total:
                break
    except PanelAuthError as exc:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, "Панель отклонила API-токен")
        await plugin.alerts.set_status(TOKEN_COMPONENT, TOKEN_TITLE, False, "Токен недействителен или истёк")
        await plugin.alerts.raise_alert(
            "subscription.token_invalid", TOKEN_COMPONENT, "Токен панели недействителен",
            f"Панель отклонила текущий API-токен (HTTP {exc.status}). "
            "Выдача, продление и синхронизация трафика не работают — обновите токен как можно скорее.",
            key="invalid",
        )
        return stats
    except PanelError as exc:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, f"Синхронизация не удалась: {exc}")
        await plugin.alerts.raise_alert(
            "subscription.sync_failed", COMPONENT, "Синхронизация с панелью не удалась", str(exc), key="sync"
        )
        return stats

    async with plugin.get_db_session() as session:
        rows = (
            await session.execute(
                text(
                    """
                    SELECT l.panel_username, l.usvc_id FROM plugin_subscription.panel_links l
                    JOIN user_services u ON u.id = l.usvc_id
                    WHERE u.status = 'active'
                    """
                )
            )
        ).all()
    missing = [r.usvc_id for r in rows if r.panel_username not in seen]
    try:
        stats.update(await reconcile(plugin, client, prefix, seen))
    except PanelError as exc:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, f"Синхронизация не удалась: {exc}")
        await plugin.alerts.raise_alert(
            "subscription.sync_failed", COMPONENT, "Синхронизация с панелью не удалась", str(exc), key="sync"
        )
        return stats
    log.info("panel sync: %s, missing=%s", stats, missing[:20])
    stats["missing"] = len(missing)
    if missing:
        await plugin.alerts.raise_alert(
            "subscription.user_missing", COMPONENT, "В панели нет пользователей",
            f"Для {len(missing)} действующих подписок нет пользователя в панели "
            f"(заказы {', '.join(map(str, missing[:20]))}). "
            "Возможно, их удалили в панели вручную — эти пользователи не смогут подключиться.",
            key=",".join(map(str, missing[:20])),
            details={"usvc_ids": missing},
        )
        await plugin.alerts.set_status(COMPONENT, TITLE, False, f"В панели нет {len(missing)} подписок", stats)
    else:
        await plugin.alerts.set_status(COMPONENT, TITLE, True, f"Синхронизировано подписок: {stats['updated']}", stats)
    return stats


__all__ = ["SYNC_JOB", "check_token", "reconcile", "sync_panel"]
