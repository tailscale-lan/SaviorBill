"""Remnawave 插件：配合 ``remnawave_vpn.lua`` 服务脚本使用。

开通、续费、升级、停止、删除和“重置订阅”由脚本完成，本插件补充：

* 用户的“规则”：自己的节点 + 分流规则，写进面板的片段；
* “设备”：登记过的 HWID 设备和当前连接；
* 面板、节点、geo 数据的状态检查和告警；
* 封禁账户的订阅在面板上禁用，解封后恢复。
"""

from __future__ import annotations

from plugins.base import BasePlugin

from .checks import (
    BAN_JOB,
    GEODATA_JOB,
    HEALTH_JOB,
    check_health,
    refresh_geodata,
    sync_bans,
)
from .geodata import CACHE_TTL
from .routers import build_routers
from .routes import JOB as ROUTES_JOB
from .routes import apply_until_clean
from .settings import load_settings

BAN_INTERVAL = 120.0


class RemnawavePlugin(BasePlugin):
    async def on_load(self) -> None:
        self.add_job(ROUTES_JOB, self._routes_interval, lambda: apply_until_clean(self))
        self.add_job(HEALTH_JOB, self._health_interval, lambda: check_health(self))
        self.add_job(BAN_JOB, self._ban_interval, lambda: sync_bans(self))
        self.add_job(GEODATA_JOB, self._geodata_interval, lambda: refresh_geodata(self))
        public, admin = build_routers(self)
        self.include_router(public)
        self.include_router(admin)

    async def run_job(self, name: str) -> bool:
        return await self.ctx.app.state.plugin_mngr.jobs.run_now(f"{self.slug}.{name}")

    async def last_job_run(self, name: str) -> float | None:
        return await self.ctx.app.state.plugin_mngr.jobs.last_run(f"{self.slug}.{name}")

    async def _routes_interval(self) -> float:
        # 立即生效时保存后马上写入，另外每分钟检查一次，补上被跳过的那次。
        async with self.get_db_session() as session:
            cfg = await load_settings(self, session)
        return 60.0 if cfg.immediate else cfg.apply_minutes * 60

    async def _health_interval(self) -> float:
        async with self.get_db_session() as session:
            cfg = await load_settings(self, session)
        return cfg.health_minutes * 60

    async def _ban_interval(self) -> float:
        return BAN_INTERVAL

    async def _geodata_interval(self) -> float:
        return float(CACHE_TTL)


__all__ = ["RemnawavePlugin"]
