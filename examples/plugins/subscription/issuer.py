"""交付方式“订阅面板”：每个订单对应面板（Remnawave）里的一个用户。

服务设置（``service.settings`` 或套餐的实际设置）：

* ``traffic_gb``：流量上限，GB（0 表示不限）；
* ``traffic_reset``：``NO_RESET`` | ``DAY`` | ``WEEK`` | ``MONTH`` | ``MONTH_ROLLING``；
* ``device_limit``：设备数上限（HWID），不填则用面板默认值；
* ``squads``：内部分组 UUID（默认取面板设置）。

重试是安全的：面板用户名是固定的（``<前缀>_<订单 id>``），失败后再次开通会
找到已经创建的用户，不会建出第二个。
"""

from __future__ import annotations

import logging
import secrets
from datetime import datetime, timedelta, timezone
from typing import Any

from sqlalchemy import text

from enums import ServiceAction, UsvcStatus
from lifecycle.delivery.base import BaseIssuer
from utils.datetime_utils import utc_now

from . import runtime
from .client import USERNAME_EXISTS, PanelError
from .config import PanelConfig, load_config

KIND = "panel"
COMPONENT = "subscription.provision"
log = logging.getLogger("saviorbill.plugins.subscription")
# 给用户中心的标记：这类订单的卡片由订阅模块渲染。
PRODUCT_KIND = "subscription"
GB = 1024**3
RESET_STRATEGIES = {"NO_RESET", "DAY", "WEEK", "MONTH", "MONTH_ROLLING"}
# 永久有效的订单：面板要求必须有到期时间。
FAR_FUTURE = datetime(2099, 12, 31, tzinfo=timezone.utc)

ENABLE_ACTIONS = {
    ServiceAction.CREATE,
    ServiceAction.RENEW,
    ServiceAction.UPGRADE,
    ServiceAction.RECONFIGURE,
    ServiceAction.START,
    ServiceAction.UNFREEZE,
    ServiceAction.POLL,
}
DISABLE_ACTIONS = {ServiceAction.STOP, ServiceAction.FREEZE}


def effective_settings(usvc, service) -> dict[str, Any]:
    eff = getattr(usvc, "effective_settings", None)
    if eff is None:
        eff = (getattr(usvc, "order_config", None) or {}).get("settings")
    if eff is None:
        eff = getattr(service, "settings", None) or {}
    return dict(eff)


def panel_fields(settings: dict[str, Any], cfg: PanelConfig, expires_at: datetime | None) -> dict[str, Any]:
    traffic_gb = float(settings.get("traffic_gb") or 0)
    if traffic_gb < 0:
        raise ValueError("traffic_gb must be >= 0")
    reset = str(settings.get("traffic_reset") or "MONTH_ROLLING").upper()
    if reset not in RESET_STRATEGIES:
        raise ValueError(f"traffic_reset must be one of {sorted(RESET_STRATEGIES)}")
    fields: dict[str, Any] = {
        "trafficLimitBytes": int(traffic_gb * GB),
        "trafficLimitStrategy": reset,
        "expireAt": (expires_at or FAR_FUTURE).astimezone(timezone.utc).isoformat().replace("+00:00", "Z"),
        "activeInternalSquads": [str(s) for s in (settings.get("squads") or cfg.squads)],
    }
    if settings.get("device_limit") not in (None, ""):
        fields["hwidDeviceLimit"] = int(settings["device_limit"])
    return fields


def subscription_url(cfg: PanelConfig, token: str) -> str:
    return f"{cfg.sub_base_url}/api/v1/plugin/subscription/sub/{token}"


async def get_link(session, usvc_id: int) -> dict | None:
    row = (
        await session.execute(
            text("SELECT * FROM plugin_subscription.panel_links WHERE usvc_id = :id"), {"id": usvc_id}
        )
    ).mappings().first()
    return dict(row) if row else None


def _ts(value: Any) -> datetime | None:
    if not value:
        return None
    return datetime.fromisoformat(str(value).replace("Z", "+00:00"))


async def store_user(session, usvc_id: int, account_id: int, user: dict, token: str) -> None:
    traffic = user.get("userTraffic") or {}
    await session.execute(
        text(
            """
            INSERT INTO plugin_subscription.panel_links (
                usvc_id, account_id, panel_user_id, panel_username, short_uuid, sub_token,
                panel_status, used_bytes, limit_bytes, reset_strategy, last_reset_at,
                device_limit, online_at, expire_at, synced_at
            ) VALUES (
                :usvc, :acc, :uid, :uname, :short, :token, :status, :used, :limit, :reset,
                :last_reset, :devices, :online, :expire, NOW()
            )
            ON CONFLICT (usvc_id) DO UPDATE SET
                panel_user_id = EXCLUDED.panel_user_id,
                panel_username = EXCLUDED.panel_username,
                short_uuid = EXCLUDED.short_uuid,
                panel_status = EXCLUDED.panel_status,
                used_bytes = EXCLUDED.used_bytes,
                limit_bytes = EXCLUDED.limit_bytes,
                reset_strategy = EXCLUDED.reset_strategy,
                last_reset_at = EXCLUDED.last_reset_at,
                device_limit = EXCLUDED.device_limit,
                online_at = EXCLUDED.online_at,
                expire_at = EXCLUDED.expire_at,
                synced_at = NOW(),
                updated_at = NOW()
            """
        ),
        {
            "usvc": usvc_id,
            "acc": account_id,
            "uid": int(user["id"]),
            "uname": user["username"],
            "short": user.get("shortUuid"),
            "token": token,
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


async def notify_failure(usvc_id: int, action: str, exc: Exception) -> None:
    """开通失败告警：调度器会自动重试开通或续费，但管理员需要知道这个用户
    现在用不了。"""
    title = "Не удалось выдать подписку" if action == ServiceAction.CREATE else "Не удалось синхронизировать подписку"
    await runtime.plugin().alerts.raise_alert(
        f"subscription.{action}_failed", COMPONENT, title,
        f"Действие {action} для заказа #{usvc_id} не выполнено в панели: {exc}. "
        "Система повторит попытку автоматически; если ошибка повторяется, проверьте панель.",
        key=f"{usvc_id}:{action}",
        details={"usvc_id": usvc_id, "action": action},
    )


class SubscriptionIssuer(BaseIssuer):
    lifecycle = True
    title = "Панель подписок"

    async def issue(self, usvc, service, acc) -> None:
        if usvc.expires_at is None and usvc.duration:
            usvc.expires_at = utc_now() + timedelta(seconds=usvc.duration)
        await self.run_action(usvc, service, acc, ServiceAction.CREATE)

    async def run_action(self, usvc, service, acc, action) -> None:
        log.info("panel action=%s usvc=%s account=%s", action, usvc.id, acc.id)
        try:
            await self._run(usvc, service, acc, action)
        except NotImplementedError:
            raise
        except Exception as exc:
            log.warning("panel action=%s usvc=%s failed: %s", action, usvc.id, exc)
            await notify_failure(usvc.id, str(action), exc)
            raise

    async def _run(self, usvc, service, acc, action) -> None:
        if action == ServiceAction.DELETE:
            await self._delete(usvc)
            usvc.status = UsvcStatus.STOPPED
            return
        if action in DISABLE_ACTIONS:
            link = await get_link(self.s, usvc.id)
            if link and link["panel_user_id"]:
                client = await self._client()
                await client.disable_user(link["panel_user_id"])
                user = await client.get_user(link["panel_user_id"])
                if user:
                    await store_user(self.s, usvc.id, acc.id, user, link["sub_token"])
            usvc.status = UsvcStatus.FROZEN if action == ServiceAction.FREEZE else UsvcStatus.STOPPED
            return
        if action in ENABLE_ACTIONS:
            await self._sync(usvc, service, acc, enable=True, renew=action == ServiceAction.RENEW)
            if action in (ServiceAction.START, ServiceAction.UNFREEZE):
                usvc.status = UsvcStatus.ACTIVE
            return
        raise NotImplementedError(action)

    async def _config(self) -> PanelConfig:
        return await load_config(runtime.plugin(), self.s)

    async def _client(self):
        return (await self._config()).client()

    async def _sync(self, usvc, service, acc, *, enable: bool, renew: bool = False) -> None:
        cfg = await self._config()
        client = cfg.client()
        fields = panel_fields(effective_settings(usvc, service), cfg, usvc.expires_at)
        link = await get_link(self.s, usvc.id)
        username = link["panel_username"] if link else f"{cfg.username_prefix}_{usvc.id}"
        token = link["sub_token"] if link else secrets.token_urlsafe(24)

        user = None
        if link and link["panel_user_id"]:
            user = await client.get_user(link["panel_user_id"])
        if user is None:
            user = await client.get_user_by_username(username)
        if user is None:
            try:
                user = await client.create_user({"username": username, "status": "ACTIVE", **fields})
            except PanelError as exc:
                if exc.code != USERNAME_EXISTS:
                    raise
                user = await client.get_user_by_username(username)
                if user is None:
                    raise
        if user.get("username") != username:
            raise RuntimeError("panel returned a different user")

        lapsed = user.get("status") == "EXPIRED"
        body = {"id": int(user["id"]), **fields}
        if enable:
            body["status"] = "ACTIVE"
        user = await client.update_user(body)
        if renew and lapsed:
            # 订单已经过期：新付费周期从满额流量开始。
            await client.reset_traffic(int(user["id"]))
            user = await client.get_user(int(user["id"])) or user

        await store_user(self.s, usvc.id, acc.id, user, token)
        log.info(
            "panel user synced usvc=%s panel_user=%s status=%s expire=%s",
            usvc.id, user["id"], user.get("status"), user.get("expireAt"),
        )
        usvc.private_data = {
            **(usvc.private_data or {}),
            "panel_user_id": int(user["id"]),
            "panel_username": username,
        }
        usvc.public_data = {**(usvc.public_data or {}), "subscription_url": subscription_url(cfg, token)}
        usvc.product_kind = PRODUCT_KIND

    async def _delete(self, usvc) -> None:
        link = await get_link(self.s, usvc.id)
        if link and link["panel_user_id"]:
            client = await self._client()
            await client.delete_user(link["panel_user_id"])
        await self.s.execute(
            text("DELETE FROM plugin_subscription.panel_links WHERE usvc_id = :id"), {"id": usvc.id}
        )
        public = dict(usvc.public_data or {})
        public.pop("subscription_url", None)
        usvc.public_data = public


__all__ = ["KIND", "SubscriptionIssuer", "effective_settings", "get_link", "panel_fields", "store_user"]
