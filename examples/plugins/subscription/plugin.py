"""代理订阅插件：在订阅面板（Remnawave 3.4.3+）上为每个订单开通用户。

* 交付方式 ``panel``：开通、续费、升级、冻结、删除都同步到面板；
* 订阅链接走本站域名代理，面板地址不对用户暴露；
* 后台任务把面板里的流量和状态同步回来，并检查 API 令牌的有效期；
* 用户可以为自己的订阅设置出口和分流规则，合并进面板的配置档。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from lifecycle.delivery import register_issuer, unregister_issuer
from plugins.base import BasePlugin

from . import runtime
from .config import load_config
from .issuer import KIND, SubscriptionIssuer
from .routers import admin_router, public_router
from .routing.config import load_routing
from .routing.service import JOB as ROUTING_JOB
from .routing.service import apply_routes
from .sync import SYNC_JOB, sync_panel

if TYPE_CHECKING:
    from telemetry.alerts import Alerts


class SubscriptionPlugin(BasePlugin):
    async def on_load(self) -> None:
        runtime.set_plugin(self)
        register_issuer(KIND, SubscriptionIssuer)
        self.add_job(SYNC_JOB, self._sync_interval, lambda: sync_panel(self))
        self.add_job(ROUTING_JOB, self._routing_interval, lambda: apply_routes(self))
        self.include_router(public_router)
        self.include_router(admin_router)

    async def on_unload(self) -> None:
        unregister_issuer(KIND)
        runtime.set_plugin(None)

    @property
    def alerts(self) -> Alerts:
        return self.ctx.app.state.alerts

    async def run_job(self, name: str) -> bool:
        return await self.ctx.app.state.plugin_mngr.jobs.run_now(f"{self.slug}.{name}")

    async def last_job_run(self, name: str) -> float | None:
        return await self.ctx.app.state.plugin_mngr.jobs.last_run(f"{self.slug}.{name}")

    async def _sync_interval(self) -> float:
        async with self.get_db_session() as session:
            cfg = await load_config(self, session)
        return max(cfg.sync_minutes, 1.0) * 60

    async def _routing_interval(self) -> float:
        # “立即生效”时保存后马上合并，另外每分钟再检查一次。
        async with self.get_db_session() as session:
            cfg = await load_routing(self, session)
        return 60.0 if cfg.immediate else cfg.apply_minutes * 60


__all__ = ["SubscriptionPlugin"]
