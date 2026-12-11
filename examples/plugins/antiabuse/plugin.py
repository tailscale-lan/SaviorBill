"""防机器人与防薅羊毛插件。

* 注册、登录、下单时的人机验证（ALTCHA 兼容的工作量证明，不依赖第三方服务，国内可用）；
* 同一 IP 一段时间内的注册数上限；
* 记录账号的 IP、设备指纹和归一化邮箱，按共同信号关联账号，
  用于拒绝同一收件箱重复注册、同一个人自邀返利和同设备反复用优惠码。

检查挂在核心的前置检查点上（``BasePlugin.add_guard``），表单里的小组件见
``client/client.js``，字段通过请求体的 ``plugin_fields.antiabuse`` 交回。
"""

from __future__ import annotations

from plugins.base import BasePlugin

from .guards import build_guards, on_user_registered
from .links import prune
from .routers import build_routers
from .settings import load_settings

PRUNE_JOB = "prune"
PRUNE_INTERVAL = 24 * 3600.0
HIT_RETENTION_DAYS = 90


class AntiabusePlugin(BasePlugin):
    async def on_load(self) -> None:
        for point, handler in build_guards(self).items():
            self.add_guard(point, handler)
        self.subscribe("user.registered", lambda payload: on_user_registered(self, payload))
        self.add_job(PRUNE_JOB, self._prune_interval, self._prune)
        for router in build_routers(self):
            self.include_router(router)

    async def _prune_interval(self) -> float:
        return PRUNE_INTERVAL

    async def _prune(self) -> None:
        cfg = await load_settings(self)
        async with self.get_db_session() as session:
            await prune(session, cfg.retention_days, HIT_RETENTION_DAYS)
            await session.commit()


__all__ = ["AntiabusePlugin"]
