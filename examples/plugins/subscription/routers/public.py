"""用户侧接口：订阅卡片、重置订阅链接、订阅代理、自定义路由。

用户看到的订阅链接指向本站域名（``/api/v1/plugin/subscription/sub/<密钥>``），
面板地址和面板的订阅域名不会出现在链接或响应头里。
"""

from __future__ import annotations

import calendar
import secrets
from datetime import datetime, timedelta
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from fastapi.responses import Response
from pydantic import BaseModel, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies.auth import get_current_acc
from dependencies.db import get_db_session
from dependencies.login_guard import request_ip
from dependencies.ratelimit import LimitKind, rate_limit
from enums import UsvcStatus
from i18n.catalog import default_locale, translate
from models.service import ServiceModel
from models.user import UserModel
from models.user_services import UserServicesModel
from utils.datetime_utils import utc_now

from .. import runtime
from ..client import PanelError
from ..config import PanelNotConfigured, load_config
from ..issuer import KIND, get_link, store_user, subscription_url
from ..routing.config import load_routing
from ..routing.parse import MAX_RULES, RouteError
from ..routing.service import JOB, delete_route, get_route, next_apply_at, save_route, view
from ..sync import COMPONENT as SYNC_COMPONENT
from ..sync import TITLE as SYNC_TITLE

public_router = APIRouter()

REFRESH_AFTER = timedelta(seconds=60)
CLIENT_TYPE_CHARS = set("abcdefghijklmnopqrstuvwxyz0123456789-_")


def _add_month(dt: datetime) -> datetime:
    year, month = (dt.year + 1, 1) if dt.month == 12 else (dt.year, dt.month + 1)
    day = min(dt.day, calendar.monthrange(year, month)[1])
    return dt.replace(year=year, month=month, day=day)


def next_reset_at(
    strategy: str | None, last_reset: datetime | None, created: datetime, now: datetime
) -> datetime | None:
    """下一次流量重置时间（按面板规则，面板时间为 UTC）。"""
    day0 = now.replace(hour=0, minute=0, second=0, microsecond=0)
    if strategy == "DAY":
        return day0 + timedelta(days=1)
    if strategy == "WEEK":
        return day0 + timedelta(days=7 - now.weekday())
    if strategy == "MONTH":
        return _add_month(day0.replace(day=1))
    if strategy == "MONTH_ROLLING":
        nxt = last_reset or created
        while nxt <= now:
            nxt = _add_month(nxt)
        return nxt
    return None


def card(link: dict, usvc: UserServicesModel, service: ServiceModel, url: str, now: datetime) -> dict[str, Any]:
    return {
        "id": usvc.id,
        "name": service.name,
        "status": usvc.status,
        "panel_status": link["panel_status"],
        "expires_at": usvc.expires_at,
        "auto_renew": bool(getattr(usvc, "auto_renew", False)),
        "allow_auto_renew": bool((service.settings or {}).get("allow_auto_renew", False)),
        "subscription_url": url,
        "traffic": {"used_bytes": link["used_bytes"], "limit_bytes": link["limit_bytes"]},
        "reset_strategy": link["reset_strategy"] or "NO_RESET",
        "next_reset_at": next_reset_at(link["reset_strategy"], link["last_reset_at"], link["created_at"], now),
        "device_limit": link["device_limit"],
        "online_at": link["online_at"],
        "synced_at": link["synced_at"],
        "instructions_md": service.description or "",
    }


class RouteIn(BaseModel):
    # None 表示保留已保存的出口（用户只改规则）。
    outbound: str | None = Field(default=None, max_length=4096)
    rules: list[str] = Field(default_factory=list, max_length=MAX_RULES * 2)


def _invalid(exc: RouteError) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        [{"loc": ["body", *exc.loc], "msg": exc.msg, "type": "value_error"}],
    )


async def owned_subscription(session: AsyncSession, usvc_id: int, acc: UserModel):  # noqa: ANN201
    """用户的订阅（交付方式为面板的订单）及其面板关联；否则返回 404/409。"""
    usvc = await session.get(UserServicesModel, usvc_id)
    if usvc is None or usvc.account_id != acc.id:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "subscription not found")
    service = await session.get(ServiceModel, usvc.service_id)
    if service is None or service.delivery != KIND:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "subscription not found")
    link = await get_link(session, usvc.id)
    if link is None:
        raise HTTPException(status.HTTP_409_CONFLICT, "subscription is not provisioned yet")
    return usvc, service, link


@public_router.get("/me/subscriptions")
async def my_subscriptions(
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> list[int]:
    rows = await session.execute(
        text("SELECT usvc_id FROM plugin_subscription.panel_links WHERE account_id = :a ORDER BY usvc_id"),
        {"a": acc.id},
    )
    return [r.usvc_id for r in rows]


@public_router.get("/me/subscriptions/{usvc_id}")
async def my_subscription(
    usvc_id: int,
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    usvc, service, link = await owned_subscription(session, usvc_id, acc)
    cfg = await load_config(runtime.plugin(), session)
    now = utc_now()
    synced = link["synced_at"]
    if cfg.configured and link["panel_user_id"] and (synced is None or now - synced > REFRESH_AFTER):
        try:
            user = await cfg.client().get_user(link["panel_user_id"])
        except PanelError:
            user = None  # 卡片显示最近一次快照和同步时间
        if user:
            await store_user(session, usvc.id, acc.id, user, link["sub_token"])
            await session.commit()
            link = await get_link(session, usvc.id) or link
    return card(link, usvc, service, subscription_url(cfg, link["sub_token"]), now)


@public_router.post(
    "/me/subscriptions/{usvc_id}/reset-link",
    dependencies=[Depends(rate_limit("subscription.reset_link", LimitKind.SENSITIVE))],
)
async def reset_link(
    usvc_id: int,
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    usvc, service, link = await owned_subscription(session, usvc_id, acc)
    cfg = await load_config(runtime.plugin(), session)
    try:
        user = await cfg.client().revoke_subscription(link["panel_user_id"])
    except (PanelError, PanelNotConfigured) as exc:
        await runtime.plugin().alerts.set_status(
            SYNC_COMPONENT, SYNC_TITLE, False, f"Не удалось сбросить ссылку подписки: {exc}"
        )
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "subscription reset failed") from exc
    token = secrets.token_urlsafe(24)
    await session.execute(
        text("UPDATE plugin_subscription.panel_links SET sub_token = :t, updated_at = NOW() WHERE usvc_id = :id"),
        {"t": token, "id": usvc.id},
    )
    if user:
        await store_user(session, usvc.id, acc.id, user, token)
    url = subscription_url(cfg, token)
    usvc.public_data = {**(usvc.public_data or {}), "subscription_url": url}
    await session.commit()
    link = await get_link(session, usvc.id) or link
    return card(link, usvc, service, url, utc_now())


async def _proxy(token: str, client_type: str | None, request: Request, session: AsyncSession) -> Response:
    if len(token) > 64 or (client_type and not set(client_type) <= CLIENT_TYPE_CHARS):
        return Response(status_code=404)
    row = (
        await session.execute(
            text("SELECT short_uuid FROM plugin_subscription.panel_links WHERE sub_token = :t"), {"t": token}
        )
    ).first()
    if row is None or not row.short_uuid:
        return Response(status_code=404)
    cfg = await load_config(runtime.plugin(), session)
    try:
        sub = await cfg.client().fetch_subscription(
            row.short_uuid, client_type, dict(request.headers), request_ip(request)
        )
    except (PanelError, PanelNotConfigured) as exc:
        await runtime.plugin().alerts.raise_alert(
            "subscription.fetch_failed",
            SYNC_COMPONENT,
            "Не удалось отдать подписку",
            f"При запросе подписки пользователем панель недоступна: {exc}",
            key="sub",
        )
        return Response("service unavailable", status_code=503, media_type="text/plain")
    if sub.status >= 400:
        return Response(status_code=404 if sub.status == 404 else 502)
    headers = dict(sub.headers)
    headers.pop("content-type", None)
    headers["Cache-Control"] = "no-store"
    return Response(sub.body, status_code=200, headers=headers, media_type=sub.headers.get("content-type"))


limit = [Depends(rate_limit("subscription.subscription", LimitKind.DEFAULT))]


@public_router.get("/sub/{token}", dependencies=limit, include_in_schema=False)
async def subscription(token: str, request: Request, session: AsyncSession = Depends(get_db_session)) -> Response:
    return await _proxy(token, None, request, session)


@public_router.get("/sub/{token}/{client_type}", dependencies=limit, include_in_schema=False)
async def subscription_for_client(
    token: str, client_type: str, request: Request, session: AsyncSession = Depends(get_db_session)
) -> Response:
    return await _proxy(token, client_type, request, session)


async def _state(request: Request, session: AsyncSession, usvc_id: int) -> dict[str, Any]:
    cfg = await load_routing(runtime.plugin(), session)
    data = view(await get_route(session, usvc_id), cfg, await next_apply_at(runtime.plugin(), cfg))
    if data["error"]:
        # 这是成功响应，而中间件只翻译错误，所以这里自己翻译。
        data["error"] = translate(data["error"], getattr(request.state, "locale", None) or default_locale())
    return data


@public_router.get("/me/subscriptions/{usvc_id}/routing")
async def my_routing(
    request: Request,
    usvc_id: int,
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    await owned_subscription(session, usvc_id, acc)
    return await _state(request, session, usvc_id)


@public_router.put(
    "/me/subscriptions/{usvc_id}/routing",
    dependencies=[Depends(rate_limit("subscription.routing", LimitKind.SENSITIVE))],
)
async def put_routing(
    request: Request,
    usvc_id: int,
    body: RouteIn,
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    usvc, _, _ = await owned_subscription(session, usvc_id, acc)
    cfg = await load_routing(runtime.plugin(), session)
    if not cfg.enabled:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "custom routing is disabled")
    if usvc.status != UsvcStatus.ACTIVE:
        raise HTTPException(status.HTTP_409_CONFLICT, "subscription is not active")
    try:
        await save_route(runtime.plugin(), session, usvc.id, acc.id, body.outbound, body.rules)
    except RouteError as exc:
        raise _invalid(exc) from None
    await session.commit()
    if cfg.immediate:
        await runtime.plugin().run_job(JOB)
    return await _state(request, session, usvc.id)


@public_router.delete(
    "/me/subscriptions/{usvc_id}/routing",
    dependencies=[Depends(rate_limit("subscription.routing", LimitKind.SENSITIVE))],
)
async def delete_routing(
    request: Request,
    usvc_id: int,
    acc: UserModel = Depends(get_current_acc),
    session: AsyncSession = Depends(get_db_session),
) -> dict[str, Any]:
    usvc, _, _ = await owned_subscription(session, usvc_id, acc)
    await delete_route(session, usvc.id)
    await session.commit()
    cfg = await load_routing(runtime.plugin(), session)
    if cfg.immediate:
        await runtime.plugin().run_job(JOB)
    return await _state(request, session, usvc.id)


__all__ = ["card", "next_reset_at", "owned_subscription", "public_router"]
