"""管理接口：面板连接参数和自定义路由设置。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies.db import get_db_session
from dependencies.rbac import require_perm

from .. import runtime
from ..client import PanelAuthError, PanelError
from ..config import PanelNotConfigured, load_config, save_config
from ..routing.config import load_routing, save_routing

admin_router = APIRouter(prefix="/admin")


class PanelSettingsIn(BaseModel):
    url: str | None = Field(default=None, max_length=255)
    token: str | None = Field(default=None, max_length=4096)
    sub_base_url: str | None = Field(default=None, max_length=255)
    username_prefix: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9]{1,8}$")
    squads: list[str] | None = None
    sync_minutes: float | None = Field(default=None, ge=0, le=1440)


class RoutingSettingsIn(BaseModel):
    enabled: bool | None = None
    apply_minutes: float | None = Field(default=None, ge=0, le=1440)
    profiles: list[str] | None = None
    geosite: list[str] | None = None
    geoip: list[str] | None = None


@admin_router.get("/panel", dependencies=[Depends(require_perm("plugins.subscription.view"))])
async def get_panel(session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
    return (await load_config(runtime.plugin(), session)).public()


@admin_router.put("/panel", dependencies=[Depends(require_perm("plugins.subscription.manage"))])
async def put_panel(body: PanelSettingsIn, session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
    values = body.model_dump(exclude_none=True)
    if "url" in values and values["url"] and not values["url"].startswith(("http://", "https://")):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "panel url must start with http:// or https://")
    await save_config(runtime.plugin(), session, values)
    await session.commit()
    return (await load_config(runtime.plugin(), session)).public()


@admin_router.post("/panel/test", dependencies=[Depends(require_perm("plugins.subscription.manage"))])
async def test_panel(session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
    cfg = await load_config(runtime.plugin(), session)
    try:
        latency = await cfg.client().ping()
    except PanelNotConfigured as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "panel is not configured") from exc
    except PanelAuthError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "panel rejected the API token") from exc
    except PanelError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "panel request failed") from exc
    return {"ok": True, "latency_ms": round(latency * 1000)}


@admin_router.get("/routing", dependencies=[Depends(require_perm("plugins.subscription.view"))])
async def get_routing_settings(session: AsyncSession = Depends(get_db_session)) -> dict[str, Any]:
    return (await load_routing(runtime.plugin(), session)).public()


@admin_router.put("/routing", dependencies=[Depends(require_perm("plugins.subscription.manage"))])
async def put_routing_settings(
    body: RoutingSettingsIn, session: AsyncSession = Depends(get_db_session)
) -> dict[str, Any]:
    await save_routing(runtime.plugin(), session, body.model_dump(exclude_none=True))
    await session.commit()
    return (await load_routing(runtime.plugin(), session)).public()


@admin_router.get("/routing/profiles", dependencies=[Depends(require_perm("plugins.subscription.view"))])
async def list_profiles(session: AsyncSession = Depends(get_db_session)) -> list[dict[str, Any]]:
    try:
        profiles = await (await load_config(runtime.plugin(), session)).client().list_config_profiles()
    except PanelNotConfigured as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "panel is not configured") from exc
    except PanelError as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "panel request failed") from exc
    return [{"uuid": p.get("uuid"), "name": p.get("name")} for p in profiles]


__all__ = ["admin_router"]
