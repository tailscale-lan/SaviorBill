"""本插件管理的订阅：服务绑定了 ``remnawave_vpn`` 脚本的订单。

面板用户 id 由脚本写在订单的 ``private_data.id`` 里。
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING

from sqlalchemy import select

from enums import UsvcStatus
from models.service import ServiceModel
from models.user_services import UserServicesModel

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

# 面板上还存在用户的状态（STOP 只是在面板上禁用）。
LIVE = (UsvcStatus.ACTIVE, UsvcStatus.FROZEN, UsvcStatus.STOPPED)


@dataclass
class Sub:
    usvc: UserServicesModel
    panel_user_id: int | None

    @property
    def id(self) -> int:
        return self.usvc.id

    @property
    def active(self) -> bool:
        return self.usvc.status == UsvcStatus.ACTIVE


def panel_user_id(usvc: UserServicesModel) -> int | None:
    raw = (usvc.private_data or {}).get("id")
    try:
        return int(raw) if raw is not None else None
    except (TypeError, ValueError):
        return None


def _query(script_id: int):
    return (
        select(UserServicesModel)
        .join(ServiceModel, ServiceModel.id == UserServicesModel.service_id)
        .where(ServiceModel.lua_script_id == script_id)
    )


async def get_sub(session: AsyncSession, script_id: int, usvc_id: int, account_id: int | None = None) -> Sub | None:
    q = _query(script_id).where(UserServicesModel.id == usvc_id)
    if account_id is not None:
        q = q.where(UserServicesModel.account_id == account_id)
    usvc = await session.scalar(q)
    return Sub(usvc, panel_user_id(usvc)) if usvc else None


async def list_subs(
    session: AsyncSession, script_id: int, *, account_id: int | None = None, statuses: tuple[str, ...] = LIVE
) -> list[Sub]:
    q = _query(script_id).where(UserServicesModel.status.in_(statuses))
    if account_id is not None:
        q = q.where(UserServicesModel.account_id == account_id)
    rows = await session.scalars(q.order_by(UserServicesModel.created_at, UserServicesModel.id))
    return [Sub(u, panel_user_id(u)) for u in rows]


__all__ = ["LIVE", "Sub", "get_sub", "list_subs", "panel_user_id"]
