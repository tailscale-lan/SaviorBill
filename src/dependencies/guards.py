"""插件前置检查（guard）：在核心处理函数真正干活之前，让插件否决一次操作。

插件在 ``on_load()`` 里用 ``BasePlugin.add_guard(point, handler)`` 注册，
``PluginMngr`` 加载时登记、卸载时移除。处理函数收到 ``GuardContext``，
放行时直接返回，拒绝时抛 ``GuardDenied``。

检查点：

- ``auth.register`` / ``auth.oauth_register``：创建账号之前；
- ``auth.login``：校验密码之前；
- ``order.create``：创建订单或付款之前（含免登录下单）；
- ``referral.credit``：给邀请人记返利之前，此时没有 HTTP 请求，拒绝只是不发返利。

插件自己抛出其他异常或超时，按设置 ``plugins.guards.fail_closed`` 决定拒绝还是放行，
两种情况都会写日志。
"""

from __future__ import annotations

import asyncio
import logging
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any

from fastapi import HTTPException, Request, status

from dependencies.login_guard import client_ip
from models.system_settings import SystemSettingsMngr
from services.security_monitor import log_security_event

log = logging.getLogger("saviorbill.plugins.guards")

GUARD_POINTS = frozenset(
    {
        "auth.register",
        "auth.oauth_register",
        "auth.login",
        "order.create",
        "referral.credit",
    }
)
FAIL_CLOSED_KEY = "plugins.guards.fail_closed"
GUARD_HEADER = "X-Guard-Plugin"
# 单个插件检查的时限：注册、登录都在等它，慢插件按出错处理。
GUARD_TIMEOUT_SEC = 5.0


@dataclass(frozen=True)
class GuardContext:
    """传给插件检查函数的上下文。

    ``plugin_fields`` 只包含请求体 ``plugin_fields`` 里属于该插件 slug 的那一份
    （例如人机验证的答案、设备指纹）；``data`` 是检查点相关的数据，
    比如下单时的 ``service_id``、``promocode``，返利时的 ``referrer_id``、``amount``。
    """

    point: str
    ip: str | None = None
    user_agent: str | None = None
    account_id: int | None = None
    email: str | None = None
    plugin_fields: dict[str, Any] = field(default_factory=dict)
    data: dict[str, Any] = field(default_factory=dict)


class GuardDenied(Exception):
    """插件拒绝本次操作。``code`` 是给客户端的英文错误码，插件在自己的 locales 里翻译。"""

    def __init__(self, code: str, status_code: int = status.HTTP_403_FORBIDDEN) -> None:
        super().__init__(code)
        self.code = code
        self.status_code = status_code
        # 由 check_guards 填上，客户端据此找到该插件的表单小组件。
        self.slug: str | None = None


GuardHandler = Callable[[GuardContext], Awaitable[None]]

_GUARDS: dict[str, list[tuple[str, GuardHandler]]] = {}


def register_guard(slug: str, point: str, handler: GuardHandler) -> None:
    """登记插件的检查函数；未知检查点直接报错，避免插件拼错名字后静默失效。"""
    if point not in GUARD_POINTS:
        raise ValueError(f"unknown guard point: {point}")
    _GUARDS.setdefault(point, []).append((slug, handler))


def unregister_guards(slug: str) -> None:
    """移除插件的全部检查函数（卸载、热重载时）。"""
    for point in list(_GUARDS):
        _GUARDS[point] = [g for g in _GUARDS[point] if g[0] != slug]


def has_guards(point: str) -> bool:
    return bool(_GUARDS.get(point))


async def check_guards(
    point: str,
    ctx_fields: dict[str, Any],
    *,
    fail_closed: bool,
) -> GuardDenied | None:
    """依次调用检查函数，返回第一个拒绝；全部放行时返回 ``None``。

    ``ctx_fields`` 是 ``GuardContext`` 除 ``point``、``plugin_fields`` 外的字段，
    ``plugin_fields`` 按 slug 放在 ``ctx_fields["plugin_fields"]`` 里，这里拆给各插件。
    """
    all_fields = ctx_fields.get("plugin_fields") or {}
    base = {k: v for k, v in ctx_fields.items() if k != "plugin_fields"}
    for slug, handler in list(_GUARDS.get(point, [])):
        own = all_fields.get(slug)
        ctx = GuardContext(
            point=point, plugin_fields=own if isinstance(own, dict) else {}, **base
        )
        try:
            await asyncio.wait_for(handler(ctx), GUARD_TIMEOUT_SEC)
        except GuardDenied as denied:
            denied.slug = slug
            return denied
        except Exception:  # noqa: BLE001 — 插件故障不能拖垮核心流程，按设置处理
            log.exception("guard %s of plugin %s failed", point, slug)
            if fail_closed:
                denied = GuardDenied("security check is temporarily unavailable", 503)
                denied.slug = slug
                return denied
    return None


async def run_guards(
    point: str,
    request: Request,
    settings: SystemSettingsMngr,
    *,
    account_id: int | None = None,
    email: str | None = None,
    plugin_fields: dict[str, Any] | None = None,
    data: dict[str, Any] | None = None,
) -> None:
    """HTTP 处理函数里调用：有插件拒绝时记安全事件并抛 ``HTTPException``。

    响应头 ``X-Guard-Plugin`` 是拒绝它的插件 slug：客户端据此显示该插件的
    表单小组件（例如登录失败几次后才出现的人机验证）。
    """
    if not has_guards(point):
        return
    ip = client_ip(request)
    denied = await check_guards(
        point,
        {
            "ip": ip,
            "user_agent": request.headers.get("user-agent"),
            "account_id": account_id,
            "email": email,
            "plugin_fields": plugin_fields,
            "data": data or {},
        },
        fail_closed=await settings.get_bool(FAIL_CLOSED_KEY, default=False),
    )
    if denied is None:
        return
    await log_security_event(
        request.app.state.valkey,
        ip=ip,
        action="plugin_guard_denied",
        reason=denied.code,
        scope=point,
        user_id=account_id,
    )
    raise HTTPException(
        denied.status_code,
        denied.code,
        headers={GUARD_HEADER: denied.slug or ""},
    )


__all__ = [
    "FAIL_CLOSED_KEY",
    "GUARD_HEADER",
    "GUARD_POINTS",
    "GuardContext",
    "GuardDenied",
    "GuardHandler",
    "check_guards",
    "has_guards",
    "register_guard",
    "run_guards",
    "unregister_guards",
]
