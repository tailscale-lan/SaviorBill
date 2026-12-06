"""组件状态与告警记录（见 ``telemetry.alerts``）。

标题和说明按源语言（俄语）保存，读取时按请求语言翻译。
"""

from __future__ import annotations

from datetime import datetime

from sqlalchemy import BigInteger, Boolean, DateTime, JSON, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from models import Base
from utils.datetime_utils import utc_now


class ComponentStatusModel(Base):
    """每个组件（支付回调、面板同步等）最近一次执行的结果。"""

    __tablename__ = "component_status"

    component: Mapped[str] = mapped_column(String(64), primary_key=True)
    title: Mapped[str] = mapped_column(String(255), default="", server_default="", nullable=False)
    ok: Mapped[bool] = mapped_column(Boolean, nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    details: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}", nullable=False)
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, server_default=func.now(), nullable=False
    )
    last_ok_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class SystemAlertModel(Base):
    """发给管理员的告警。"""

    __tablename__ = "system_alerts"

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(64), nullable=False)
    component: Mapped[str] = mapped_column(String(64), nullable=False)
    title: Mapped[str] = mapped_column(Text, nullable=False)
    message: Mapped[str] = mapped_column(Text, default="", server_default="", nullable=False)
    details: Mapped[dict] = mapped_column(JSON, default=dict, server_default="{}", nullable=False)
    trace_id: Mapped[str | None] = mapped_column(String(64), nullable=True)
    notified: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false", nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=utc_now, server_default=func.now(), nullable=False, index=True
    )


__all__ = ["ComponentStatusModel", "SystemAlertModel"]
