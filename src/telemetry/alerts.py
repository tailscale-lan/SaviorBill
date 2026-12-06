"""组件状态与管理员告警。

各组件（支付回调、面板同步、自定义路由等）把每次执行的结果写进
``component_status``；需要人处理的失败另外发一条告警：写入
``system_alerts``，并发邮件给设置 ``alerts.emails`` 里的地址（留空则发给
所有者）。同一条告警（kind + key）一小时内只发一次邮件。

文本用源语言（俄语）书写，带 ``{0}`` 占位的模板同样可以翻译；多行正文
逐行翻译。数据库里保存原文，显示和发信时再按语言翻译。
"""

from __future__ import annotations

import logging
from functools import partial
from typing import TYPE_CHECKING, Any

from sqlalchemy import select, update
from sqlalchemy.dialects.postgresql import insert

from dependencies.mail import build_mail_svc
from dependencies.sec import make_secbox
from enums import BaseRole
from i18n.catalog import default_locale, translate
from models.roles import Role
from models.system_alerts import ComponentStatusModel, SystemAlertModel
from models.system_settings import SystemSettingsMngr
from models.user import UserModel
from utils.datetime_utils import utc_now
from utils.request_context import get_current_trace_id

if TYPE_CHECKING:
    import valkey.asyncio as valkey
    from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

    from core.config import AppConfig

log = logging.getLogger("saviorbill.alerts")

DEDUP_SECONDS = 3600
_DEDUP_KEY = "alerts:dedup:{}:{}"


def translate_lines(text: str, locale: str) -> str:
    """逐行翻译：多行的告警正文每一行都是一个独立的目录键。"""
    return "\n".join(translate(line, locale) for line in text.split("\n"))


class Alerts:
    def __init__(
        self,
        sm: async_sessionmaker[AsyncSession],
        vk: valkey.Valkey,
        cfg: AppConfig,
    ) -> None:
        self.sm = sm
        self.vk = vk
        self.cfg = cfg

    async def set_status(
        self,
        component: str,
        title: str,
        ok: bool,
        message: str = "",
        details: dict[str, Any] | None = None,
    ) -> None:
        """记录组件最近一次执行的结果。``title`` 是组件的显示名称。"""
        now = utc_now()
        values = {
            "component": component,
            "title": title[:255],
            "ok": ok,
            "message": message[:2000],
            "details": details or {},
            "trace_id": get_current_trace_id(),
            "updated_at": now,
            "last_ok_at": now if ok else None,
        }
        stmt = insert(ComponentStatusModel).values(**values)
        stmt = stmt.on_conflict_do_update(
            index_elements=[ComponentStatusModel.component],
            set_={
                "title": stmt.excluded.title,
                "ok": stmt.excluded.ok,
                "message": stmt.excluded.message,
                "details": stmt.excluded.details,
                "trace_id": stmt.excluded.trace_id,
                "updated_at": stmt.excluded.updated_at,
                # 失败时保留上一次成功的时间。
                "last_ok_at": stmt.excluded.last_ok_at
                if ok
                else ComponentStatusModel.last_ok_at,
            },
        )
        async with self.sm() as session:
            await session.execute(stmt)
            await session.commit()

    async def raise_alert(
        self,
        kind: str,
        component: str,
        title: str,
        message: str,
        *,
        key: str = "",
        details: dict[str, Any] | None = None,
    ) -> int:
        """记录告警并通知管理员（同一 kind + key 一小时内只发一次邮件）。

        :return: 告警记录 id。
        """
        trace_id = get_current_trace_id()
        alert = SystemAlertModel(
            kind=kind,
            component=component,
            title=title[:500],
            message=message[:4000],
            details=details or {},
            trace_id=trace_id,
        )
        async with self.sm() as session:
            session.add(alert)
            await session.commit()
            alert_id = alert.id

        dedup = _DEDUP_KEY.format(kind, key)
        if not await self.vk.set(dedup, "1", nx=True, ex=DEDUP_SECONDS):
            return alert_id
        try:
            sent = await self._send(title, message, trace_id)
        except Exception:
            # 发信失败不能影响调用方（回调、后台任务）：告警已经入库，
            # 这里只记日志，并允许下一次重新发送。
            log.exception("alert mail failed: %s", title)
            await self.vk.delete(dedup)
            sent = False
        if sent:
            async with self.sm() as session:
                await session.execute(
                    update(SystemAlertModel).where(SystemAlertModel.id == alert_id).values(notified=True)
                )
                await session.commit()
        return alert_id

    async def overview(self, locale: str, limit: int = 50) -> dict[str, Any]:
        """组件状态和最近的告警，供后台“系统 → 状态”页使用，文本按 ``locale`` 翻译。"""
        tr = partial(translate_lines, locale=locale)
        async with self.sm() as session:
            comps = (
                await session.scalars(select(ComponentStatusModel).order_by(ComponentStatusModel.component))
            ).all()
            alerts = (
                await session.scalars(
                    select(SystemAlertModel).order_by(SystemAlertModel.created_at.desc()).limit(limit)
                )
            ).all()
        return {
            "components": [
                {
                    "component": c.component,
                    "title": tr(c.title or c.component),
                    "ok": c.ok,
                    "message": tr(c.message),
                    "details": c.details,
                    "trace_id": c.trace_id,
                    "updated_at": c.updated_at,
                    "last_ok_at": c.last_ok_at,
                }
                for c in comps
            ],
            "alerts": [
                {
                    "id": a.id,
                    "kind": a.kind,
                    "component": a.component,
                    "title": tr(a.title),
                    "message": tr(a.message),
                    "trace_id": a.trace_id,
                    "notified": a.notified,
                    "created_at": a.created_at,
                }
                for a in alerts
            ],
        }

    async def _recipients(self, session: AsyncSession, settings: SystemSettingsMngr) -> list[str]:
        raw = await settings.get("alerts.emails") or ""
        emails = [e.strip() for e in str(raw).replace(";", ",").split(",") if e.strip()]
        if emails:
            return emails
        rows = await session.scalars(
            select(UserModel.email)
            .join(Role, UserModel.role_id == Role.id)
            .where(Role.key == BaseRole.OWNER, UserModel.email.is_not(None))
        )
        return [e for e in rows if e]

    async def _send(self, title: str, message: str, trace_id: str) -> bool:
        cfg = self.cfg
        async with self.sm() as session:
            settings = SystemSettingsMngr(session, self.vk, make_secbox(cfg), cfg.SETTINGS_CACHE_TTL)
            recipients = await self._recipients(session, settings)
            if not recipients:
                log.error("alert has no recipients: %s", title)
                return False
            mail = await build_mail_svc(settings, cfg, session=session)
            if not mail.configured:
                log.warning("alert not mailed, SMTP is not configured: %s", title)
                return False
            # LocalizedMail 按默认语言翻译主题和正文，这里先把标题和说明各自译好。
            loc = default_locale()
            body = f"{translate_lines(message, loc)}\n\nTrace ID: {trace_id}"
            for to in recipients:
                await mail.send(to, translate(f"[Тревога] {translate(title, loc)}", loc), body)
        return True


__all__ = ["Alerts"]
