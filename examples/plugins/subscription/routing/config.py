"""路由设置（``plugin.subscription.routing.*``）。"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from ..config import _settings

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from ..plugin import SubscriptionPlugin

PREFIX = "plugin.subscription.routing."

# 同时存在于 Xray 自带（v2fly）和 Loyalsoldier 版 geosite/geoip 中的列表。
# 节点上没有的名称会让配置档下所有节点的 Xray 启动失败，所以只能加入
# 确定在节点文件里存在的名称。
DEFAULT_GEOSITE = [
    "cn", "geolocation-cn", "geolocation-!cn", "category-ads-all", "google", "youtube",
    "netflix", "openai", "telegram", "twitter", "facebook", "instagram", "github",
    "microsoft", "apple", "amazon", "cloudflare", "spotify", "disney", "tiktok", "bilibili",
]
DEFAULT_GEOIP = ["cn", "hk", "tw", "jp", "sg", "us", "kr", "gb", "de"]


@dataclass
class RoutingConfig:
    enabled: bool = True
    apply_minutes: float = 60
    profiles: list[str] = field(default_factory=list)
    geosite: list[str] = field(default_factory=lambda: list(DEFAULT_GEOSITE))
    geoip: list[str] = field(default_factory=lambda: list(DEFAULT_GEOIP))

    @property
    def immediate(self) -> bool:
        return self.apply_minutes <= 0

    def public(self) -> dict[str, Any]:
        return {
            "enabled": self.enabled,
            "apply_minutes": self.apply_minutes,
            "profiles": self.profiles,
            "geosite": self.geosite,
            "geoip": self.geoip,
        }


def _list(raw: str | None, default: list[str]) -> list[str]:
    if not raw:
        return list(default)
    return [str(x).strip().lower() for x in json.loads(raw) if str(x).strip()]


async def load_routing(plugin: SubscriptionPlugin, session: AsyncSession) -> RoutingConfig:
    raw = await _settings(plugin, session).get_group(PREFIX)
    vals = {k[len(PREFIX):]: v for k, v in raw.items() if k.startswith(PREFIX)}
    minutes = vals.get("apply_minutes")
    return RoutingConfig(
        enabled=(vals.get("enabled") or "true").lower() != "false",
        apply_minutes=float(minutes) if minutes not in (None, "") else 60.0,
        profiles=_list(vals.get("profiles"), []),
        geosite=_list(vals.get("geosite"), DEFAULT_GEOSITE),
        geoip=_list(vals.get("geoip"), DEFAULT_GEOIP),
    )


async def save_routing(plugin: SubscriptionPlugin, session: AsyncSession, values: dict[str, Any]) -> None:
    mngr = _settings(plugin, session)
    for key, value in values.items():
        if value is None:
            continue
        if isinstance(value, bool):
            stored = "true" if value else "false"
        elif isinstance(value, list):
            stored = json.dumps(value)
        else:
            stored = str(value)
        await mngr.set(PREFIX + key, stored)


__all__ = ["DEFAULT_GEOIP", "DEFAULT_GEOSITE", "RoutingConfig", "load_routing", "save_routing"]
