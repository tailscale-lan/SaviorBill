"""插件设置（后台“插件 → remnawave → 设置”，存在 ``plugin.remnawave.*``）和面板连接。

面板地址和令牌不在这里，而是读 ``remnawave_vpn.lua`` 的脚本设置
（``panel_url``、``panel_token``），开通和插件用同一份。
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from sqlalchemy import select

from dependencies.sec import make_secbox
from enums import ScriptKind
from models.system_scripts import SystemScriptsModel
from models.system_settings import SystemSettingsMngr
from schemas.manifest import script_missing_settings

from .panel import PanelNotConfigured, RemnawaveClient

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from .plugin import RemnawavePlugin

PREFIX = "plugin.remnawave."
# 与 Xray 发行包（Remnawave 节点镜像用的就是它）里的 geosite.dat 同源，见 Xray-core 的
# .github/workflows/scheduled-assets-update.yml；节点上没有的代码会让 Xray 启动失败。
DEFAULT_GEOSITE_URL = "https://raw.githubusercontent.com/XTLS/Xray-rules-dat/release/geosite/geosite.dat"


@dataclass
class Settings:
    script_slug: str = "remnawave_vpn"
    apply_minutes: float = 0.0
    geosite_url: str = DEFAULT_GEOSITE_URL
    health_minutes: float = 5.0
    alert_emails: str = ""

    @property
    def immediate(self) -> bool:
        return self.apply_minutes <= 0

    @property
    def emails(self) -> list[str]:
        return [e.strip() for e in self.alert_emails.replace(";", ",").split(",") if e.strip()]


def _value(raw: str | None) -> Any:
    if raw in (None, ""):
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return raw


def settings_mngr(plugin: RemnawavePlugin, session: AsyncSession) -> SystemSettingsMngr:
    cfg = plugin.ctx.config
    return SystemSettingsMngr(session, plugin.ctx.valkey, make_secbox(cfg), cfg.SETTINGS_CACHE_TTL)


async def load_settings(plugin: RemnawavePlugin, session: AsyncSession) -> Settings:
    raw = await settings_mngr(plugin, session).get_group(PREFIX)
    vals = {k[len(PREFIX):]: _value(v) for k, v in raw.items() if k.startswith(PREFIX)}
    out = Settings()
    for key, default in vars(Settings()).items():
        val = vals.get(key)
        if val is None or val == "":
            continue
        setattr(out, key, type(default)(val))
    return out


async def script(session: AsyncSession, slug: str) -> SystemScriptsModel | None:
    return await session.scalar(
        select(SystemScriptsModel).where(
            SystemScriptsModel.slug == slug, SystemScriptsModel.kind == ScriptKind.SERVICE
        )
    )


PANEL_KEYS = ("panel_url", "panel_token")


def _missing(sc: SystemScriptsModel) -> list[str]:
    s = sc.settings if isinstance(sc.settings, dict) else {}
    # 清单的 required_settings 由核心统一判断；清单被改掉时仍按面板地址和令牌判断。
    return script_missing_settings(s) or [k for k in PANEL_KEYS if not str(s.get(k) or "").strip()]


async def setup_state(session: AsyncSession, cfg: Settings) -> dict[str, Any] | None:
    """面板还没配置时返回脚本 id 和缺的设置项（后台显示“待配置”），配置好了返回 ``None``。"""
    sc = await script(session, cfg.script_slug)
    if sc is None:
        return {"script_id": None, "missing": list(PANEL_KEYS)}
    missing = _missing(sc)
    return {"script_id": sc.id, "missing": missing} if missing else None


async def panel_client(session: AsyncSession, cfg: Settings) -> RemnawaveClient:
    sc = await script(session, cfg.script_slug)
    if sc is None:
        raise PanelNotConfigured(f"script {cfg.script_slug} not found")
    missing = _missing(sc)
    if missing:
        raise PanelNotConfigured(f"{', '.join(missing)} not set in the script settings")
    return RemnawaveClient(str(sc.settings["panel_url"]).strip(), str(sc.settings["panel_token"]).strip())


__all__ = ["DEFAULT_GEOSITE_URL", "PANEL_KEYS", "Settings", "load_settings", "panel_client", "script", "setup_state"]
