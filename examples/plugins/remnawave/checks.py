"""后台任务：面板健康检查、geo 数据刷新，以及封禁账户的订阅在面板上的禁用和恢复。"""

from __future__ import annotations

import logging
from typing import TYPE_CHECKING

from sqlalchemy import select, text

from enums import BaseRole, UsvcStatus
from models.roles import Role
from models.user import UserModel

from .alerts import raise_alert, set_status
from .geodata import GeoDataError, get_catalog
from .panel import PanelAuthError, PanelError, PanelNotConfigured
from .settings import load_settings, panel_client, script
from .subs import list_subs

if TYPE_CHECKING:
    from .panel import RemnawaveClient
    from .plugin import RemnawavePlugin
    from .settings import Settings

HEALTH_JOB = "health"
BAN_JOB = "ban"
GEODATA_JOB = "geodata"
log = logging.getLogger("saviorbill.plugins.remnawave.checks")


async def check_health(plugin: RemnawavePlugin) -> None:
    async with plugin.get_db_session() as session:
        cfg = await load_settings(plugin, session)
        try:
            client = await panel_client(session, cfg)
        except PanelNotConfigured as exc:
            await set_status(plugin, "panel", False, "Панель не настроена: {0}".format(exc))
            return
    try:
        latency = await client.ping()
    except PanelAuthError:
        msg = "Панель отклонила API-токен, обновите panel_token в настройках скрипта"
        await set_status(plugin, "panel", False, msg)
        await raise_alert(plugin, "panel", msg, key="token")
        return
    except PanelError as exc:
        msg = "Панель недоступна: {0}".format(exc)
        await set_status(plugin, "panel", False, msg)
        await raise_alert(plugin, "panel", msg, key="down")
        return
    await set_status(plugin, "panel", True, "Задержка {0} мс".format(round(latency * 1000)))

    try:
        nodes = await client.nodes()
    except PanelError as exc:
        await set_status(plugin, "nodes", False, "Не удалось получить список узлов: {0}".format(exc))
    else:
        down = [n for n in nodes if not n.get("isDisabled") and not n.get("isConnected")]
        if down:
            lines = ["{0}: {1}".format(n.get("name"), n.get("lastStatusMessage") or "—") for n in down]
            msg = "Узлы не в сети: {0}".format(len(down)) + "\n" + "\n".join(lines)
            await set_status(plugin, "nodes", False, msg, {"total": len(nodes), "down": len(down)})
            await raise_alert(
                plugin, "nodes", msg, key=",".join(sorted(str(n.get("uuid") or n.get("name")) for n in down))
            )
        else:
            await set_status(plugin, "nodes", True, "Узлов в сети: {0}".format(len(nodes)), {"total": len(nodes)})

    await _check_geodata(plugin, cfg, client, refresh=False)


async def refresh_geodata(plugin: RemnawavePlugin) -> None:
    """重新下载 geosite.dat 和外部文件，在插件设置的任务列表里可以立即运行。"""
    async with plugin.get_db_session() as session:
        cfg = await load_settings(plugin, session)
        client = await panel_client(session, cfg)
    error = await _check_geodata(plugin, cfg, client, refresh=True)
    if error:
        raise GeoDataError(error)


async def _check_geodata(
    plugin: RemnawavePlugin, cfg: Settings, client: RemnawaveClient, *, refresh: bool
) -> str | None:
    """更新 geodata 组件状态，返回失败原因。"""
    try:
        cat = await get_catalog(plugin.ctx.valkey, cfg, client, refresh=refresh)
    except (GeoDataError, PanelError) as exc:
        msg = "Не удалось загрузить geosite: {0}".format(exc)
        await set_status(plugin, "geodata", False, msg)
        await raise_alert(plugin, "geodata", msg, key="all")
        return msg
    if cat.errors:
        msg = "\n".join(cat.errors)
        await set_status(plugin, "geodata", False, msg)
        return msg
    await set_status(plugin, "geodata", True, "geosite: {0}".format(len(cat.geosite)))
    return None


async def sync_bans(plugin: RemnawavePlugin) -> None:
    """封禁账户的订阅在面板上禁用，解封后恢复。

    核心没有封禁事件，所以定期对比。只恢复由本任务禁用、且订单仍然有效的订阅，
    到期、停止、冻结由核心通过脚本处理，这里不碰。
    """
    async with plugin.get_db_session() as session:
        cfg = await load_settings(plugin, session)
        sc = await script(session, cfg.script_slug)
        if sc is None:
            return
        try:
            client = await panel_client(session, cfg)
        except PanelNotConfigured:
            return
        banned_accounts = set(
            await session.scalars(
                select(UserModel.id).join(Role, UserModel.role_id == Role.id).where(Role.key == BaseRole.BANNED)
            )
        )
        subs = await list_subs(session, sc.id, statuses=(UsvcStatus.ACTIVE,))
        banned = await session.execute(text("SELECT * FROM plugin_remnawave.banned"))
        done = {r.usvc_id: r.panel_user_id for r in banned}

    failed: list[str] = []
    to_disable = [s for s in subs if s.usvc.account_id in banned_accounts and s.panel_user_id and s.id not in done]
    for sub in to_disable:
        try:
            await client.disable_user(sub.panel_user_id)
        except PanelError as exc:
            failed.append("sb_{0}: {1}".format(sub.id, exc))
            continue
        async with plugin.get_db_session() as session:
            await session.execute(
                text(
                    "INSERT INTO plugin_remnawave.banned (usvc_id, panel_user_id) VALUES (:id, :p) "
                    "ON CONFLICT DO NOTHING"
                ),
                {"id": sub.id, "p": sub.panel_user_id},
            )
            await session.commit()
        log.info("disabled panel user of banned account: usvc=%s", sub.id)

    active = {s.id: s for s in subs}
    for usvc_id, panel_user_id in done.items():
        sub = active.get(usvc_id)
        if sub is not None and sub.usvc.account_id in banned_accounts:
            continue
        # 订单已不是有效状态时，面板状态由核心管理，只删记录。
        if sub is not None:
            try:
                await client.enable_user(panel_user_id)
            except PanelError as exc:
                failed.append("sb_{0}: {1}".format(usvc_id, exc))
                continue
            log.info("re-enabled panel user after unban: usvc=%s", usvc_id)
        async with plugin.get_db_session() as session:
            await session.execute(text("DELETE FROM plugin_remnawave.banned WHERE usvc_id = :id"), {"id": usvc_id})
            await session.commit()
    if failed:
        await raise_alert(plugin, "ban", "\n".join(failed[:20]), key=",".join(sorted(failed))[:255])


__all__ = ["BAN_JOB", "HEALTH_JOB", "check_health", "sync_bans"]
