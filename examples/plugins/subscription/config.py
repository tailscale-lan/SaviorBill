"""面板连接参数（system_settings ``plugin.subscription.panel.*``）。

令牌作为密文保存（用主密钥加密），不会通过接口返回。
"""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

from dependencies.sec import make_secbox
from models.system_settings import SystemSettingsMngr

from .client import RemnawaveClient

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from .plugin import SubscriptionPlugin

PREFIX = "plugin.subscription.panel."
SECRET_KEYS = {"token"}


class PanelNotConfigured(RuntimeError):
    pass


@dataclass
class PanelConfig:
    url: str = ""
    token: str = ""
    sub_base_url: str = ""
    username_prefix: str = "sb"
    squads: list[str] = field(default_factory=list)
    sync_minutes: float = 5

    @property
    def configured(self) -> bool:
        return bool(self.url and self.token)

    def client(self) -> RemnawaveClient:
        if not self.configured:
            raise PanelNotConfigured("панель не настроена")
        return RemnawaveClient(self.url, self.token)

    def public(self) -> dict[str, Any]:
        return {
            "url": self.url,
            "token_set": bool(self.token),
            "sub_base_url": self.sub_base_url,
            "username_prefix": self.username_prefix,
            "squads": self.squads,
            "sync_minutes": self.sync_minutes,
        }


def _settings(plugin: SubscriptionPlugin, session: AsyncSession) -> SystemSettingsMngr:
    cfg = plugin.ctx.config
    return SystemSettingsMngr(session, plugin.ctx.valkey, make_secbox(cfg), cfg.SETTINGS_CACHE_TTL)


async def load_config(plugin: SubscriptionPlugin, session: AsyncSession) -> PanelConfig:
    raw = await _settings(plugin, session).get_group(PREFIX)
    vals = {k[len(PREFIX):]: v for k, v in raw.items() if k.startswith(PREFIX)}
    squads = json.loads(vals["squads"]) if vals.get("squads") else []
    return PanelConfig(
        url=(vals.get("url") or "").rstrip("/"),
        token=vals.get("token") or "",
        sub_base_url=(vals.get("sub_base_url") or plugin.ctx.config.PUBLIC_URL).rstrip("/"),
        username_prefix=vals.get("username_prefix") or "sb",
        squads=[str(s) for s in squads],
        sync_minutes=float(vals.get("sync_minutes") or 5),
    )


async def save_config(plugin: SubscriptionPlugin, session: AsyncSession, values: dict[str, Any]) -> None:
    mngr = _settings(plugin, session)
    for key, value in values.items():
        if value is None:
            continue
        stored = json.dumps(value) if isinstance(value, (list, dict)) else str(value)
        await mngr.set(PREFIX + key, stored, is_secret=key in SECRET_KEYS)


__all__ = ["PanelConfig", "PanelNotConfigured", "load_config", "save_config"]
