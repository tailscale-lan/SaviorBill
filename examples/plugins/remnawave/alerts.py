"""组件状态和告警，只给本插件用。

* ``set_status``：组件最近一次检查的结果（面板 API、节点、规则写入、geo 数据）；
* ``raise_alert``：需要人处理的问题，写入 ``plugin_remnawave.alerts`` 并发邮件
  给插件设置里的地址（留空则发给所有者），同一 kind + key 一小时内只记一次。

文本用中文书写，带 ``{0}`` 的模板同样能翻译；多行正文逐行翻译。
库里保存原文，显示和发信时再按语言翻译。
"""

from __future__ import annotations

import json
import logging
from typing import TYPE_CHECKING, Any

from sqlalchemy import select, text

from dependencies.mail import build_mail_svc
from enums import BaseRole
from i18n.catalog import default_locale, translate
from models.roles import Role
from models.user import UserModel

from .settings import load_settings, settings_mngr, setup_state

if TYPE_CHECKING:
    from .plugin import RemnawavePlugin

log = logging.getLogger("saviorbill.plugins.remnawave")

DEDUP_SECONDS = 3600
COMPONENTS = {
    "panel": "面板 API",
    "nodes": "节点",
    "routes": "规则写入",
    "geodata": "geosite 数据",
}


def translate_lines(value: str, locale: str) -> str:
    return "\n".join(translate(line, locale) for line in value.split("\n"))


async def set_status(
    plugin: RemnawavePlugin, component: str, ok: bool, message: str = "", details: dict[str, Any] | None = None
) -> None:
    async with plugin.get_db_session() as session:
        await session.execute(
            text(
                """
                INSERT INTO plugin_remnawave.component_status (component, ok, message, details, updated_at, last_ok_at)
                VALUES (:c, :ok, :msg, CAST(:details AS JSONB), NOW(), CASE WHEN :ok THEN NOW() END)
                ON CONFLICT (component) DO UPDATE SET
                    ok = EXCLUDED.ok, message = EXCLUDED.message, details = EXCLUDED.details,
                    updated_at = NOW(),
                    last_ok_at = COALESCE(EXCLUDED.last_ok_at, plugin_remnawave.component_status.last_ok_at)
                """
            ),
            {"c": component, "ok": ok, "msg": message[:2000], "details": json.dumps(details or {}, default=str)},
        )
        await session.commit()


async def clear_status(plugin: RemnawavePlugin, *components: str) -> None:
    """面板还没配置时清掉组件状态：这是待配置，不是故障。"""
    async with plugin.get_db_session() as session:
        await session.execute(
            text("DELETE FROM plugin_remnawave.component_status WHERE component = ANY(:c)"), {"c": list(components)}
        )
        await session.commit()


async def raise_alert(plugin: RemnawavePlugin, kind: str, message: str, *, key: str = "") -> None:
    """同一 kind + key 一小时内只记一条、发一封邮件，周期任务反复发现同一问题时不刷屏。"""
    log.warning("alert %s: %s", kind, message)
    dedup = f"plugin:remnawave:alert:{kind}:{key}"
    if not await plugin.ctx.valkey.set(dedup, "1", nx=True, ex=DEDUP_SECONDS):
        return
    async with plugin.get_db_session() as session:
        alert_id = await session.scalar(
            text(
                "INSERT INTO plugin_remnawave.alerts (kind, key, message) VALUES (:k, :key, :m) RETURNING id"
            ),
            {"k": kind, "key": key[:255], "m": message[:4000]},
        )
        await session.commit()
    if await _send(plugin, kind, message):
        async with plugin.get_db_session() as session:
            await session.execute(
                text("UPDATE plugin_remnawave.alerts SET notified = TRUE WHERE id = :id"), {"id": alert_id}
            )
            await session.commit()


async def _send(plugin: RemnawavePlugin, kind: str, message: str) -> bool:
    cfg = plugin.ctx.config
    async with plugin.get_db_session() as session:
        recipients = (await load_settings(plugin, session)).emails
        if not recipients:
            rows = await session.scalars(
                select(UserModel.email)
                .join(Role, UserModel.role_id == Role.id)
                .where(Role.key == BaseRole.OWNER, UserModel.email.is_not(None))
            )
            recipients = [e for e in rows if e]
        if not recipients:
            log.error("alert %s has no recipients", kind)
            return False
        mail = await build_mail_svc(settings_mngr(plugin, session), cfg, session=session)
        if not mail.configured:
            log.warning("alert %s not mailed, SMTP is not configured", kind)
            return False
        loc = default_locale()
        subject = "[Remnawave] " + translate(ALERT_TITLES.get(kind, kind), loc)
        for to in recipients:
            await mail.send(to, subject, translate_lines(message, loc))
    return True


ALERT_TITLES = {
    "panel": "面板不可用",
    "nodes": "节点离线",
    "routes": "规则写入失败",
    "geodata": "geosite 下载失败",
    "ban": "无法禁用被封禁用户的订阅",
}


async def overview(plugin: RemnawavePlugin, locale: str, limit: int = 50) -> dict[str, Any]:
    """后台页面：出问题的组件和最近的告警。

    正常的组件不返回，页面只在有问题时显示提示；规则写入有单独的卡片，不在这里。
    """

    def tr(text_: str) -> str:
        return translate_lines(text_, locale)

    async with plugin.get_db_session() as session:
        setup = await setup_state(session, await load_settings(plugin, session))
        comps = (
            await session.execute(
                text(
                    "SELECT * FROM plugin_remnawave.component_status "
                    "WHERE NOT ok AND component <> 'routes' ORDER BY component"
                )
            )
        ).mappings().all()
        alerts = (
            await session.execute(
                text("SELECT * FROM plugin_remnawave.alerts ORDER BY created_at DESC LIMIT :n"), {"n": limit}
            )
        ).mappings().all()
    return {
        # 面板还没配置：后台显示“待配置”和去填写的入口，不显示组件故障。
        "setup": setup,
        "problems": [] if setup else [
            {
                "component": c["component"],
                "title": tr(COMPONENTS.get(c["component"], c["component"])),
                "message": tr(c["message"]),
                "updated_at": c["updated_at"],
            }
            for c in comps
        ],
        "alerts": [
            {
                "kind": a["kind"],
                "title": tr(ALERT_TITLES.get(a["kind"], a["kind"])),
                "message": tr(a["message"]),
                "notified": a["notified"],
                "created_at": a["created_at"],
            }
            for a in alerts
        ],
    }


__all__ = ["ALERT_TITLES", "COMPONENTS", "overview", "raise_alert", "set_status", "translate_lines"]
