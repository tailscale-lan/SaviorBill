"""HTTP 接口（前缀 ``/api/v1/plugin/remnawave``）。

用户侧（``/me/...``，只能操作自己的订阅）：用量、规则、设备和连接。
管理侧（``/admin/...``）：状态和告警、预置规则，以及订单详情里的订阅信息和代为操作。
用户侧和管理侧共用同一套处理函数，区别只在于订阅归属的检查。
"""

from __future__ import annotations

import json
from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies.auth import get_current_acc
from dependencies.db import get_db_session
from dependencies.ratelimit import LimitKind, rate_limit
from dependencies.rbac import require_perm
from i18n.catalog import default_locale, translate
from models.service import ServiceModel
from models.user import UserModel

from .alerts import overview
from .geodata import Catalog, GeoDataError, get_catalog
from .panel import PanelAuthError, PanelError, PanelNotConfigured, RemnawaveClient
from .routes import (
    delete_route,
    get_route,
    next_apply_at,
    panel_entries,
    plan_snippets,
    save_route,
    saved_outbound,
    schedule_apply,
    view,
)
from .routes import summary as routes_summary
from .rules import (
    MAX_CONDITION_LEN,
    MAX_CONDITIONS,
    MAX_NAME_LEN,
    MAX_OUTBOUND_LEN,
    RouteError,
    parse_conditions,
)
from .settings import Settings, load_settings, panel_client, script
from .subs import Sub, get_sub, list_subs
from .xray import tag_for

if TYPE_CHECKING:
    from .plugin import RemnawavePlugin

USAGE_TTL = 30
VIEW = "plugins.remnawave.view"
MANAGE = "plugins.remnawave.manage"


class RoutesIn(BaseModel):
    # None 表示沿用已保存的“我的节点”（用户只改匹配条件）。
    outbound: str | None = Field(default=None, max_length=MAX_OUTBOUND_LEN)
    conditions: list[str] = Field(default_factory=list, max_length=MAX_CONDITIONS)


class PresetIn(BaseModel):
    name: str = Field(min_length=1, max_length=MAX_NAME_LEN)
    conditions: list[str] = Field(min_length=1, max_length=MAX_CONDITIONS)
    sort: int = 0
    enabled: bool = True


def _invalid(exc: RouteError) -> HTTPException:
    return HTTPException(
        status.HTTP_422_UNPROCESSABLE_ENTITY,
        [{"loc": ["body", *exc.loc], "msg": exc.msg, "type": "value_error"}],
    )


def _panel_failed(exc: Exception) -> HTTPException:
    if isinstance(exc, PanelNotConfigured):
        return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "panel is not configured")
    if isinstance(exc, PanelAuthError):
        return HTTPException(status.HTTP_502_BAD_GATEWAY, "panel rejected the API token")
    return HTTPException(status.HTTP_502_BAD_GATEWAY, "panel request failed")


def _locale(request: Request) -> str:
    return getattr(request.state, "locale", None) or default_locale()


def build_routers(plugin: RemnawavePlugin) -> tuple[APIRouter, APIRouter]:
    public = APIRouter(prefix="/me")
    admin = APIRouter(prefix="/admin")

    # --- 共用 -------------------------------------------------------------

    async def ctx(session: AsyncSession) -> tuple[Settings, int]:
        cfg = await load_settings(plugin, session)
        sc = await script(session, cfg.script_slug)
        if sc is None:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "panel is not configured")
        return cfg, sc.id

    async def client(session: AsyncSession, cfg: Settings) -> RemnawaveClient:
        try:
            return await panel_client(session, cfg)
        except PanelNotConfigured as exc:
            raise _panel_failed(exc) from exc

    async def catalog(session: AsyncSession, cfg: Settings) -> Catalog:
        try:
            return await get_catalog(plugin.ctx.valkey, cfg, await client(session, cfg))
        except (GeoDataError, PanelError) as exc:
            raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "geosite data is unavailable") from exc

    async def load_sub(session: AsyncSession, usvc_id: int, account_id: int | None) -> tuple[Settings, Sub]:
        cfg, script_id = await ctx(session)
        sub = await get_sub(session, script_id, usvc_id, account_id)
        if sub is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "subscription not found")
        return cfg, sub

    def panel_user(sub: Sub) -> int:
        if sub.panel_user_id is None:
            raise HTTPException(status.HTTP_409_CONFLICT, "subscription is not provisioned yet")
        return sub.panel_user_id

    async def usage(session: AsyncSession, cfg: Settings, sub: Sub) -> dict[str, Any]:
        """面板上的实时用量，缓存 30 秒；面板不可用时返回 502，不显示旧数据。"""
        key = f"plugin:remnawave:usage:{sub.id}"
        cached = await plugin.ctx.valkey.get(key)
        if cached:
            return json.loads(cached)
        try:
            user = await (await client(session, cfg)).get_user(panel_user(sub))
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        traffic = user.get("userTraffic") or {}
        data = {
            "status": user.get("status"),
            "used_bytes": traffic.get("usedTrafficBytes") or 0,
            "limit_bytes": user.get("trafficLimitBytes") or 0,
            "reset_strategy": user.get("trafficLimitStrategy") or "NO_RESET",
            "last_reset_at": user.get("lastTrafficResetAt"),
            "online_at": traffic.get("onlineAt"),
            "device_limit": user.get("hwidDeviceLimit"),
            "subscription_url": user.get("subscriptionUrl"),
        }
        await plugin.ctx.valkey.set(key, json.dumps(data), ex=USAGE_TTL)
        return data

    async def rules_state(
        request: Request, session: AsyncSession, cfg: Settings, sub: Sub, owner: bool = False
    ) -> dict[str, Any]:
        route = await get_route(session, sub.id)
        data = view(route, cfg, await next_apply_at(plugin, cfg))
        if owner:
            data["outbound_raw"] = saved_outbound(plugin, route)
        data["tag"] = tag_for(sub.id)
        if data["error"]:
            # 成功响应不经过中间件的翻译，这里自己翻译。
            data["error"] = translate(data["error"], _locale(request))
        return data

    async def put_rules(request: Request, session: AsyncSession, cfg: Settings, sub: Sub, body: RoutesIn) -> dict:
        if not sub.active:
            raise HTTPException(status.HTTP_409_CONFLICT, "subscription is not active")
        try:
            await save_route(plugin, session, sub, body.outbound, body.conditions, await catalog(session, cfg))
        except RouteError as exc:
            raise _invalid(exc) from None
        await session.commit()
        await schedule_apply(plugin, cfg)
        return await rules_state(request, session, cfg, sub, owner=True)

    async def drop_rules(request: Request, session: AsyncSession, cfg: Settings, sub: Sub) -> dict:
        await delete_route(session, sub.id)
        await session.commit()
        await schedule_apply(plugin, cfg)
        return await rules_state(request, session, cfg, sub)

    async def devices(session: AsyncSession, cfg: Settings, sub: Sub) -> dict[str, Any]:
        try:
            items = await (await client(session, cfg)).user_devices(panel_user(sub))
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        return {
            "devices": [
                {
                    "hwid": d.get("hwid"),
                    "platform": d.get("platform"),
                    "os_version": d.get("osVersion"),
                    "model": d.get("deviceModel"),
                    "created_at": d.get("createdAt"),
                }
                for d in items
            ],
        }

    async def remove_devices(session: AsyncSession, cfg: Settings, sub: Sub, hwid: str | None) -> dict[str, Any]:
        panel = await client(session, cfg)
        try:
            if hwid is None:
                await panel.delete_all_devices(panel_user(sub))
            else:
                await panel.delete_device(panel_user(sub), hwid)
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        return await devices(session, cfg, sub)

    async def connections(session: AsyncSession, cfg: Settings, sub: Sub) -> dict[str, Any]:
        try:
            nodes = await (await client(session, cfg)).user_connections(panel_user(sub))
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        return {
            "nodes": [
                {
                    "name": n.get("nodeName"),
                    "ips": [{"ip": i.get("ip"), "last_seen": i.get("lastSeen")} for i in n.get("ips") or []],
                }
                for n in nodes
                if n.get("ips")
            ]
        }

    async def drop_connections(session: AsyncSession, cfg: Settings, sub: Sub) -> dict[str, bool]:
        try:
            await (await client(session, cfg)).drop_user_connections(panel_user(sub))
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        return {"ok": True}

    # --- 用户侧 -----------------------------------------------------------

    sensitive = [Depends(rate_limit("remnawave.write", LimitKind.SENSITIVE))]

    @public.get("/subscriptions")
    async def my_subscriptions(
        acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> list[int]:
        """本插件管理的订单号，客户端据此决定在哪些订阅上显示“规则”和“设备”。"""
        _, script_id = await ctx(session)
        return [s.id for s in await list_subs(session, script_id, account_id=acc.id)]

    @public.get("/subscriptions/{usvc_id}/usage")
    async def my_usage(
        usvc_id: int, acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await usage(session, cfg, sub)

    @public.get("/subscriptions/{usvc_id}/rules")
    async def my_rules(
        request: Request,
        usvc_id: int,
        acc: UserModel = Depends(get_current_acc),
        session: AsyncSession = Depends(get_db_session),
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await rules_state(request, session, cfg, sub, owner=True)

    @public.put("/subscriptions/{usvc_id}/rules", dependencies=sensitive)
    async def my_put_rules(
        request: Request,
        usvc_id: int,
        body: RoutesIn,
        acc: UserModel = Depends(get_current_acc),
        session: AsyncSession = Depends(get_db_session),
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await put_rules(request, session, cfg, sub, body)

    @public.delete("/subscriptions/{usvc_id}/rules", dependencies=sensitive)
    async def my_delete_rules(
        request: Request,
        usvc_id: int,
        acc: UserModel = Depends(get_current_acc),
        session: AsyncSession = Depends(get_db_session),
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await drop_rules(request, session, cfg, sub)

    @public.get("/subscriptions/{usvc_id}/devices")
    async def my_devices(
        usvc_id: int, acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await devices(session, cfg, sub)

    @public.delete("/subscriptions/{usvc_id}/devices", dependencies=sensitive)
    async def my_delete_all_devices(
        usvc_id: int, acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await remove_devices(session, cfg, sub, None)

    @public.delete("/subscriptions/{usvc_id}/devices/{hwid:path}", dependencies=sensitive)
    async def my_delete_device(
        usvc_id: int,
        hwid: str,
        acc: UserModel = Depends(get_current_acc),
        session: AsyncSession = Depends(get_db_session),
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await remove_devices(session, cfg, sub, hwid)

    @public.get("/subscriptions/{usvc_id}/connections", dependencies=sensitive)
    async def my_connections(
        usvc_id: int, acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await connections(session, cfg, sub)

    @public.post("/subscriptions/{usvc_id}/connections/drop", dependencies=sensitive)
    async def my_drop_connections(
        usvc_id: int, acc: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, bool]:
        cfg, sub = await load_sub(session, usvc_id, acc.id)
        return await drop_connections(session, cfg, sub)

    @public.get("/rules/options")
    async def rule_options(
        _: UserModel = Depends(get_current_acc), session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        """匹配条件的候选（geosite / ext 代码）、预置规则和上限。"""
        cfg, _ = await ctx(session)
        cat = await catalog(session, cfg)
        rows = await session.execute(
            text("SELECT id, name, conditions FROM plugin_remnawave.presets WHERE enabled ORDER BY sort, id")
        )
        return {
            **cat.suggestions(),
            "presets": [dict(r._mapping) for r in rows],
            "max_conditions": MAX_CONDITIONS,
            "max_condition_len": MAX_CONDITION_LEN,
        }

    # --- 管理侧 -----------------------------------------------------------

    async def admin_overview(request: Request) -> dict[str, Any]:
        loc = _locale(request)
        return {**await overview(plugin, loc), "routes": await routes_summary(plugin, loc)}

    @admin.get("/status", dependencies=[Depends(require_perm(VIEW))])
    async def admin_status(request: Request) -> dict[str, Any]:
        return await admin_overview(request)

    @admin.post("/status/check", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_check(request: Request) -> dict[str, Any]:
        await plugin.run_job("health")
        return await admin_overview(request)

    @admin.post("/routes/apply", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_apply(request: Request) -> dict[str, Any]:
        await plugin.run_job("routes")
        return await admin_overview(request)

    @admin.get("/snippets", dependencies=[Depends(require_perm(VIEW))])
    async def admin_snippets(session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
        """面板片段里插件写入的全部出口和路由规则，后台点开 JSON 时才读取。"""
        cfg, _ = await ctx(session)
        try:
            snippets = await (await client(session, cfg)).snippets()
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        return await panel_entries(plugin, session, snippets)

    @admin.post("/geodata/refresh", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_refresh_geodata(session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
        cfg, _ = await ctx(session)
        try:
            cat = await get_catalog(plugin.ctx.valkey, cfg, await client(session, cfg), refresh=True)
        except (GeoDataError, PanelError) as exc:
            raise HTTPException(status.HTTP_502_BAD_GATEWAY, str(exc)) from exc
        return {
            "geosite": len(cat.geosite),
            "ext": {k: len(v["codes"]) for k, v in cat.ext.items()},
            "errors": cat.errors,
        }

    @admin.get("/presets", dependencies=[Depends(require_perm(VIEW))])
    async def admin_presets(session: AsyncSession = Depends(get_db_session)) -> list[dict[str, Any]]:
        rows = await session.execute(text("SELECT * FROM plugin_remnawave.presets ORDER BY sort, id"))
        return [dict(r._mapping) for r in rows]

    async def check_preset(session: AsyncSession, body: PresetIn) -> None:
        cfg, _ = await ctx(session)
        try:
            parse_conditions(body.conditions, await catalog(session, cfg))
        except RouteError as exc:
            raise _invalid(exc) from None

    @admin.post("/presets", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_create_preset(body: PresetIn, session: AsyncSession = Depends(get_db_session)) -> dict:
        await check_preset(session, body)
        row = (
            await session.execute(
                text(
                    "INSERT INTO plugin_remnawave.presets (name, conditions, sort, enabled) "
                    "VALUES (:n, CAST(:c AS JSONB), :s, :e) RETURNING *"
                ),
                {"n": body.name, "c": json.dumps(body.conditions), "s": body.sort, "e": body.enabled},
            )
        ).mappings().one()
        await session.commit()
        return dict(row)

    @admin.put("/presets/{preset_id}", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_update_preset(
        preset_id: int, body: PresetIn, session: AsyncSession = Depends(get_db_session)
    ) -> dict:
        await check_preset(session, body)
        row = (
            await session.execute(
                text(
                    "UPDATE plugin_remnawave.presets SET name = :n, conditions = CAST(:c AS JSONB), sort = :s, "
                    "enabled = :e, updated_at = NOW() WHERE id = :id RETURNING *"
                ),
                {"id": preset_id, "n": body.name, "c": json.dumps(body.conditions), "s": body.sort, "e": body.enabled},
            )
        ).mappings().first()
        if row is None:
            raise HTTPException(status.HTTP_404_NOT_FOUND, "preset not found")
        await session.commit()
        return dict(row)

    @admin.delete("/presets/{preset_id}", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_delete_preset(preset_id: int, session: AsyncSession = Depends(get_db_session)) -> dict:
        await session.execute(text("DELETE FROM plugin_remnawave.presets WHERE id = :id"), {"id": preset_id})
        await session.commit()
        return {"ok": True}

    @admin.get("/subscriptions/{usvc_id}", dependencies=[Depends(require_perm(VIEW))])
    async def admin_subscription(
        request: Request, usvc_id: int, session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        """订单详情里的订阅信息：用量、规则和面板片段里实际写入的条目。

        面板取不到时对应部分只返回错误，不影响其他部分。

        面板用户名、订阅链接等在订单的交付数据里，这里不重复。
        """
        cfg, sub = await load_sub(session, usvc_id, None)
        try:
            live: dict[str, Any] | None = await usage(session, cfg, sub)
            live_error = None
        except HTTPException as exc:
            live, live_error = None, translate(str(exc.detail), _locale(request))
        rules = await rules_state(request, session, cfg, sub)
        panel_entries, panel_error = None, None
        if rules["status"] != "none":
            try:
                panel_entries = await written(session, cfg, sub)
            except HTTPException as exc:
                panel_error = translate(str(exc.detail), _locale(request))
        return {
            "id": sub.id,
            "usage": live,
            "usage_error": live_error,
            "rules": rules,
            "written": panel_entries,
            "written_error": panel_error,
        }

    async def written(session: AsyncSession, cfg: Settings, sub: Sub) -> dict[str, Any]:
        """面板片段里这个订阅的条目：出站片段里的出站、规则片段里指向它的规则。"""
        settings = await session.scalar(select(ServiceModel.settings).where(ServiceModel.id == sub.usvc.service_id))
        out_name, routing_name = plan_snippets(settings)
        try:
            snippets = await (await client(session, cfg)).snippets()
        except PanelError as exc:
            raise _panel_failed(exc) from exc
        tag = tag_for(sub.id)
        return {
            "out_snippet": out_name,
            "routing_snippet": routing_name,
            "outbound": next(
                (o for o in snippets.get(out_name, []) if isinstance(o, dict) and o.get("tag") == tag), None
            ),
            "rules": [
                r for r in snippets.get(routing_name, []) if isinstance(r, dict) and r.get("outboundTag") == tag
            ],
        }

    @admin.delete("/subscriptions/{usvc_id}/rules", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_delete_rules(
        request: Request, usvc_id: int, session: AsyncSession = Depends(get_db_session)
    ) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await drop_rules(request, session, cfg, sub)

    @admin.get("/subscriptions/{usvc_id}/devices", dependencies=[Depends(require_perm(VIEW))])
    async def admin_devices(usvc_id: int, session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await devices(session, cfg, sub)

    @admin.delete("/subscriptions/{usvc_id}/devices", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_delete_all_devices(usvc_id: int, session: AsyncSession = Depends(get_db_session)) -> dict:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await remove_devices(session, cfg, sub, None)

    @admin.delete("/subscriptions/{usvc_id}/devices/{hwid:path}", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_delete_device(usvc_id: int, hwid: str, session: AsyncSession = Depends(get_db_session)) -> dict:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await remove_devices(session, cfg, sub, hwid)

    @admin.get("/subscriptions/{usvc_id}/connections", dependencies=[Depends(require_perm(VIEW))])
    async def admin_connections(usvc_id: int, session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await connections(session, cfg, sub)

    @admin.post("/subscriptions/{usvc_id}/connections/drop", dependencies=[Depends(require_perm(MANAGE))])
    async def admin_drop_connections(usvc_id: int, session: AsyncSession = Depends(get_db_session)) -> dict:
        cfg, sub = await load_sub(session, usvc_id, None)
        return await drop_connections(session, cfg, sub)

    return public, admin


__all__ = ["build_routers"]
