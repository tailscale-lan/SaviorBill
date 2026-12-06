"""易支付插件：异步通知、跳转中转页和买家投诉检查。

支付本身由 Lua 脚本 ``examples/lua/payments/epay_payment.lua`` 完成（下单、
验签、查单、退款）；插件补上脚本做不到的部分：易支付要求通知返回纯文本
``success``，V2 签名需要 POST 表单提交，投诉需要定期查询。
"""

from __future__ import annotations

from typing import TYPE_CHECKING

from plugins.base import BasePlugin

from .complaints import JOB, check_complaints
from .routers import public_router

if TYPE_CHECKING:
    from telemetry.alerts import Alerts


class EpayPlugin(BasePlugin):
    async def on_load(self) -> None:
        self.add_job(JOB, self._complaint_interval, lambda: check_complaints(self))
        self.include_router(public_router)

    @property
    def alerts(self) -> Alerts:
        return self.ctx.app.state.alerts

    async def _complaint_interval(self) -> float:
        raw = await self.get_setting("complaint_check_hours", None)
        hours = float(raw) if raw not in (None, "") else 24.0
        return hours * 3600


__all__ = ["EpayPlugin"]
