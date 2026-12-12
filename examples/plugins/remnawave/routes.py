"""保存用户的“我的节点”和规则，并写进面板片段。

片段名在套餐设置里（``out_snippet``、``routing_snippet``，默认 ``Out Users``、
``Routing Users``），用不同配置模板的套餐可以各用一组片段：

* 出站片段：每个订阅一个 ``sb_<订单号>`` 出站；
* 规则片段：按面板用户（节点上的 email）匹配，命中条件的流量走该订阅自己的出站。

用户每次保存 ``revision`` 加一，写入面板后记到 ``applied_revision``。
``apply_minutes`` 为 0 时保存后立即写入，否则按间隔批量写入（每次下发都会
重启节点上的 Xray）。

面板不校验片段内容，所以写入前对每条记录重新校验一遍（geo 数据、出口地址
可能已经变了），校验不过的记录标为错误，不写进片段，其他用户照常生效。
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import select, text

from enums import UsvcStatus
from models.service import ServiceModel
from models.user_services import UserServicesModel
from services.account_events import publish_account_event

from .alerts import clear_status, raise_alert, set_status, translate_lines
from .geodata import Catalog, GeoDataError, get_catalog
from .panel import PanelError, PanelNotConfigured
from .rules import Outbound, RouteError, parse_conditions, parse_outbound
from .settings import Settings, load_settings, panel_client, script
from .subs import Sub
from .xray import (
    PLACEHOLDER_OUTBOUND,
    PLACEHOLDER_RULE,
    PLACEHOLDER_TAG,
    PREFIX,
    build_outbound,
    build_rules,
    has_ours,
    merge,
    resolve_public,
    tag_for,
)

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from .plugin import RemnawavePlugin

JOB = "routes"
DEFAULT_OUT_SNIPPET = "Out Users"
DEFAULT_ROUTING_SNIPPET = "Routing Users"
COMPONENT = "routes"
log = logging.getLogger("saviorbill.plugins.remnawave.routes")


async def validate(raw_outbound: str, conditions: list[str], catalog: Catalog) -> tuple[Outbound, list[str]]:
    """校验节点和匹配条件，返回 (节点, 去重后的条件)。"""
    try:
        ob = parse_outbound(raw_outbound)
        await resolve_public(ob.host)
    except RouteError as exc:
        raise RouteError(exc.msg, ("outbound",)) from None
    conds, _, _ = parse_conditions(conditions, catalog)
    return ob, conds


async def validate_drafts(drafts: dict[str, str], active: str | None) -> dict[str, str]:
    """校验其它协议的代理原文，返回 {协议: 原文}；空的和与生效协议相同的丢掉。"""
    out = {}
    for kind, raw in drafts.items():
        raw = raw.strip()
        if not raw or kind == active:
            continue
        try:
            ob = parse_outbound(raw)
            await resolve_public(ob.host)
        except RouteError as exc:
            raise RouteError(exc.msg, ("drafts", kind)) from None
        if ob.kind != kind:
            raise RouteError("outbound does not match the selected protocol", ("drafts", kind))
        out[kind] = raw
    return out


async def get_route(session: AsyncSession, usvc_id: int) -> dict | None:
    row = (
        await session.execute(text("SELECT * FROM plugin_remnawave.routes WHERE usvc_id = :id"), {"id": usvc_id})
    ).mappings().first()
    return dict(row) if row else None


async def save_route(
    plugin: RemnawavePlugin,
    session: AsyncSession,
    sub: Sub,
    raw_outbound: str | None,
    conditions: list[str],
    catalog: Catalog,
    drafts: dict[str, str] | None = None,
) -> None:
    """保存。

    ``raw_outbound=None`` 表示沿用已保存的节点；空字符串表示停用（不能再带匹配条件），
    其它协议的代理仍然保存。``drafts=None`` 表示沿用已保存的其它协议代理。
    """
    current = await get_route(session, sub.id)
    if raw_outbound is None:
        if current is None or not current["outbound"]:
            raise RouteError("outbound is required", ("outbound",))
        raw_outbound = current["outbound"]
    raw_outbound = raw_outbound.strip()
    if raw_outbound:
        ob, conds = await validate(raw_outbound, conditions, catalog)
        active, summary = ob.kind, ob.summary()
    elif conditions:
        raise RouteError("outbound is required", ("outbound",))
    else:
        active, summary, conds = None, {}, []
    if drafts is None:
        drafts = dict(current["outbound_drafts"]) if current else {}
    drafts = await validate_drafts(drafts, active)
    if current is None and not raw_outbound and not drafts:
        return
    # 只改了其它协议的代理时不用重新写入面板。
    rewrite = current is None or current["outbound"] != raw_outbound or current["conditions"] != conds
    await session.execute(
        text(
            """
            INSERT INTO plugin_remnawave.routes
                (usvc_id, account_id, outbound, outbound_summary, outbound_drafts, conditions, status)
            VALUES (:id, :acc, :outbound, CAST(:summary AS JSONB), CAST(:drafts AS JSONB),
                    CAST(:conditions AS JSONB), :status)
            ON CONFLICT (usvc_id) DO UPDATE SET
                outbound = EXCLUDED.outbound,
                outbound_summary = EXCLUDED.outbound_summary,
                outbound_drafts = EXCLUDED.outbound_drafts,
                conditions = EXCLUDED.conditions,
                revision = plugin_remnawave.routes.revision + CASE WHEN :rewrite THEN 1 ELSE 0 END,
                status = CASE WHEN :rewrite THEN 'pending' ELSE plugin_remnawave.routes.status END,
                error = CASE WHEN :rewrite THEN NULL ELSE plugin_remnawave.routes.error END,
                updated_at = NOW()
            """
        ),
        {
            "id": sub.id,
            "acc": sub.usvc.account_id,
            "outbound": raw_outbound,
            "summary": json.dumps(summary),
            "drafts": json.dumps(drafts),
            "conditions": json.dumps(conds),
            # 新建时没有生效的代理就没有要写入面板的内容。
            "status": "pending" if raw_outbound else "applied",
            "rewrite": rewrite,
        },
    )


async def delete_route(session: AsyncSession, usvc_id: int) -> None:
    # 写入面板之前这一行保留为空，用来把条目从片段里撤下。
    await session.execute(
        text(
            """
            UPDATE plugin_remnawave.routes SET outbound = '', outbound_summary = '{}'::jsonb,
                outbound_drafts = '{}'::jsonb, conditions = '[]'::jsonb, revision = revision + 1, status = 'pending', error = NULL,
                updated_at = NOW()
            WHERE usvc_id = :id
            """
        ),
        {"id": usvc_id},
    )


DIRTY_KEY = "plugin:remnawave:routes:dirty"


async def schedule_apply(plugin: RemnawavePlugin, cfg: Settings) -> None:
    """立即生效时在后台写入。

    先打上“有改动”标记：任务正在执行时这次启动会被跳过，正在执行的那次
    结束后看到标记会再写一遍，所以改动不会等到下一个检查周期。
    """
    if cfg.immediate:
        await plugin.ctx.valkey.set(DIRTY_KEY, "1")
        task = asyncio.create_task(plugin.run_job(JOB))
        task.add_done_callback(_log_task_error)


async def apply_until_clean(plugin: RemnawavePlugin) -> None:
    while True:
        await plugin.ctx.valkey.delete(DIRTY_KEY)
        await apply_routes(plugin)
        if not await plugin.ctx.valkey.get(DIRTY_KEY):
            return


def _log_task_error(task: asyncio.Task) -> None:
    if not task.cancelled() and task.exception():
        log.error("routes apply failed", exc_info=task.exception())


async def next_apply_at(plugin: RemnawavePlugin, cfg: Settings) -> datetime | None:
    if cfg.immediate:
        return None
    last = await plugin.last_job_run(JOB)
    return datetime.fromtimestamp((last or time.time()) + cfg.apply_minutes * 60, tz=timezone.utc)


def saved_outbound(plugin: RemnawavePlugin, route: dict | None) -> str | None:
    """已保存的“我的节点”原文，只返回给订单的主人，让他在原配置上修改。"""
    if route is None or not route["outbound"]:
        return None
    return route["outbound"]


def saved_drafts(route: dict | None) -> dict[str, str]:
    """已保存的其它协议代理原文，同样只返回给订单的主人。"""
    return {} if route is None else dict(route["outbound_drafts"])


def view(route: dict | None, cfg: Settings, next_at: datetime | None) -> dict[str, Any]:
    empty = route is None or not route["outbound"]
    status = "none" if route is None or (empty and route["status"] == "applied") else route["status"]
    return {
        "outbound": None if empty else route["outbound_summary"],
        "conditions": [] if empty else route["conditions"],
        "status": status,
        "error": None if route is None else route["error"],
        "updated_at": None if route is None else route["updated_at"],
        "applied_at": None if route is None else route["applied_at"],
        "next_apply_at": next_at if status == "pending" else None,
        "immediate": cfg.immediate,
    }


async def summary(plugin: RemnawavePlugin, locale: str) -> dict[str, Any]:
    """后台“规则写入”卡片：上次写入的结果和出口、路由条数，等待写入的数量、下次写入时间和校验不过的订阅。"""
    async with plugin.get_db_session() as session:
        cfg = await load_settings(plugin, session)
        last = (
            await session.execute(
                text(
                    "SELECT ok, message, details, updated_at FROM plugin_remnawave.component_status "
                    "WHERE component = :c"
                ),
                {"c": COMPONENT},
            )
        ).mappings().first() or {}
        pending = await session.scalar(text("SELECT COUNT(*) FROM plugin_remnawave.routes WHERE status = 'pending'"))
        failed = (
            await session.execute(
                text(
                    "SELECT usvc_id, error, updated_at FROM plugin_remnawave.routes "
                    "WHERE status = 'error' ORDER BY updated_at DESC LIMIT 100"
                )
            )
        ).mappings().all()
    return {
        "last_at": last.get("updated_at"),
        "ok": last.get("ok"),
        "message": translate_lines(last["message"], locale) if last else None,
        "outbounds": (last.get("details") or {}).get("routes"),
        "rules": (last.get("details") or {}).get("rules"),
        "pending": pending,
        "next_at": await next_apply_at(plugin, cfg) if pending else None,
        "immediate": cfg.immediate,
        "failed": [
            {"usvc_id": r["usvc_id"], "error": translate_lines(r["error"] or "", locale), "updated_at": r["updated_at"]}
            for r in failed
        ],
    }


async def panel_entries(plugin: RemnawavePlugin, session: AsyncSession, snippets: dict[str, list]) -> dict[str, Any]:
    """各套餐片段里插件写入的条目（不含占位），按片段名分组。"""
    cfg = await load_settings(plugin, session)
    plans = await _plan_snippets(session, (await script(session, cfg.script_slug)).id)

    def ours(name: str, key: str) -> list[dict]:
        return [
            i
            for i in snippets.get(name, [])
            if isinstance(i, dict) and str(i.get(key) or "").startswith(PREFIX) and i.get(key) != PLACEHOLDER_TAG
        ]

    return {
        "outbounds": {o: ours(o, "tag") for o in sorted({o for o, _ in plans})},
        "rules": {r: ours(r, "outboundTag") for r in sorted({r for _, r in plans})},
    }


# --- 写入面板 ----------------------------------------------------------------


def plan_snippets(plan_settings: dict | None) -> tuple[str, str]:
    """套餐设置里的（出站片段名, 规则片段名）。"""
    ps = plan_settings or {}
    out = str(ps.get("out_snippet") or "").strip() or DEFAULT_OUT_SNIPPET
    rules = str(ps.get("routing_snippet") or "").strip() or DEFAULT_ROUTING_SNIPPET
    return out, rules


async def _plan_snippets(session: AsyncSession, script_id: int) -> set[tuple[str, str]]:
    rows = await session.scalars(select(ServiceModel.settings).where(ServiceModel.lua_script_id == script_id))
    return {plan_snippets(settings) for settings in rows}


def snippet_targets(
    good: list[dict[str, Any]], plans: set[tuple[str, str]], current: dict[str, list]
) -> tuple[dict[str, list], dict[str, list]]:
    """每个片段该有的插件条目：{名称: 条目}，出站和规则分开。

    所有套餐用到的片段都要写（没有用户时清空插件条目）；面板上还留着插件条目、
    但已经没有套餐使用的片段也要写一遍，把条目撤下来。
    """
    outs: dict[str, list] = {o: [] for o, _ in plans}
    rules: dict[str, list] = {r: [] for _, r in plans}
    for e in good:
        outs.setdefault(e["out_snippet"], []).append(e["outbound"])
        rules.setdefault(e["routing_snippet"], []).extend(e["rules"])
    for name, items in current.items():
        if name in outs or name in rules or not has_ours(items):
            continue
        target = rules if any(isinstance(i, dict) and "outboundTag" in i for i in items) else outs
        target[name] = []
    return outs, rules


async def _entries(
    plugin: RemnawavePlugin, session: AsyncSession, script_id: int, catalog: Catalog
) -> list[dict[str, Any]]:
    """有效订阅的记录，整理成片段条目；校验不过的带 ``error``。"""
    routes = (
        await session.execute(
            text(
                "SELECT usvc_id, revision, outbound, conditions FROM plugin_remnawave.routes "
                "WHERE outbound <> ''"
            )
        )
    ).mappings().all()
    usvcs = {
        r.id: r
        for r in await session.execute(
            select(UserServicesModel.id, UserServicesModel.private_data, ServiceModel.settings)
            .join(ServiceModel, ServiceModel.id == UserServicesModel.service_id)
            .where(
                UserServicesModel.id.in_([r["usvc_id"] for r in routes]),
                UserServicesModel.status == UsvcStatus.ACTIVE,
                ServiceModel.lua_script_id == script_id,
            )
        )
    }
    rows = [
        {**r, "private_data": usvcs[r["usvc_id"]].private_data, "plan": usvcs[r["usvc_id"]].settings}
        for r in routes
        if r["usvc_id"] in usvcs
    ]
    out = []
    for row in rows:
        entry: dict[str, Any] = {"usvc_id": row["usvc_id"], "revision": row["revision"]}
        user_id = (row["private_data"] or {}).get("id")
        if user_id is None:
            entry["error"] = "subscription is not provisioned on the panel"
            out.append(entry)
            continue
        tag = tag_for(row["usvc_id"])
        try:
            ob = parse_outbound(row["outbound"])
            _, domains, ips = parse_conditions(list(row["conditions"] or []), catalog)
            ip = await resolve_public(ob.host)
        except RouteError as exc:
            entry["error"] = exc.msg
            out.append(entry)
            continue
        entry["out_snippet"], entry["routing_snippet"] = plan_snippets(row["plan"])
        entry["outbound"] = build_outbound(tag, ob, ip)
        entry["rules"] = build_rules(tag, str(user_id), domains, ips)
        out.append(entry)
    return out


async def _mark(session: AsyncSession, items: list[tuple[int, int]], status: str, error: str | None) -> set[int]:
    """按读取时的 revision 更新；写入期间用户又保存过的记录保持 pending，下一次再写。

    返回状态真正变了的订单（新写入、变成错误或错误内容变了），只通知这些订单的用户。
    """
    applied = status == "applied"
    changed: set[int] = set()
    for usvc_id, revision in items:
        result = await session.execute(
            text(
                """
                WITH old AS (
                    SELECT usvc_id, status, error, applied_revision FROM plugin_remnawave.routes
                    WHERE usvc_id = :id AND revision = :rev
                    FOR UPDATE
                )
                UPDATE plugin_remnawave.routes r SET status = :status, error = :error,
                    applied_revision = CASE WHEN :applied THEN r.revision ELSE r.applied_revision END,
                    applied_at = CASE WHEN :applied THEN NOW() ELSE r.applied_at END
                FROM old WHERE r.usvc_id = old.usvc_id
                RETURNING (old.status, old.error, old.applied_revision)
                    IS DISTINCT FROM (r.status, r.error, r.applied_revision)
                """
            ),
            {"status": status, "error": error, "applied": applied, "id": usvc_id, "rev": revision},
        )
        if result.scalar():
            changed.add(usvc_id)
    return changed


async def notify_owners(plugin: RemnawavePlugin, session: AsyncSession, usvc_ids: set[int]) -> None:
    """规则状态变了就推送给订单所属账户，前台打开的规则对话框立即刷新，不用轮询。"""
    if not usvc_ids:
        return
    rows = await session.execute(
        select(UserServicesModel.id, UserServicesModel.account_id).where(UserServicesModel.id.in_(usvc_ids))
    )
    for usvc_id, account_id in rows:
        await publish_account_event(
            plugin.ctx.valkey,
            account_id,
            "plugin.event",
            {"plugin": "remnawave", "type": "routes", "order_id": usvc_id},
        )


async def apply_routes(plugin: RemnawavePlugin) -> dict[str, int]:
    async with plugin.get_db_session() as session:
        cfg = await load_settings(plugin, session)
        sc = await script(session, cfg.script_slug)
        try:
            client = await panel_client(session, cfg)
        except PanelNotConfigured:
            await clear_status(plugin, COMPONENT)
            return {}
        pending = [
            (r.usvc_id, r.revision)
            for r in await session.execute(
                text("SELECT usvc_id, revision FROM plugin_remnawave.routes WHERE revision <> applied_revision")
            )
        ]
    try:
        catalog = await get_catalog(plugin.ctx.valkey, cfg, client)
    except (GeoDataError, PanelError) as exc:
        # 没有 geo 数据时无法校验，不动片段，等下一次。
        await set_status(plugin, COMPONENT, False, "没有 geosite 数据：{0}".format(exc))
        return {}
    async with plugin.get_db_session() as session:
        entries = await _entries(plugin, session, sc.id, catalog)
        plans = await _plan_snippets(session, sc.id)
    good = [e for e in entries if "outbound" in e]
    bad = [e for e in entries if "error" in e]
    stats = {
        "routes": len(good),
        "rules": sum(len(e["rules"]) for e in good),
        "invalid": len(bad),
        "snippets_updated": 0,
    }

    try:
        current = await client.snippets()
        outs, rules = snippet_targets(good, plans, current)
        changed = []
        # 先写出站再写规则：规则引用的出站必须已经存在。
        for name, ours, placeholder in (
            *((n, items, PLACEHOLDER_OUTBOUND) for n, items in sorted(outs.items())),
            *((n, items, PLACEHOLDER_RULE) for n, items in sorted(rules.items())),
        ):
            old = current.get(name)
            new = merge(old or [], ours, placeholder)
            if new != old:
                await client.save_snippet(name, new, exists=old is not None)
                changed.append(name)
        for name in changed:
            await client.sync_snippet(name)
        stats["snippets_updated"] = len(changed)
    except PanelError as exc:
        await set_status(plugin, COMPONENT, False, "规则写入失败：{0}".format(exc), stats)
        await raise_alert(plugin, "routes", "规则写入失败：{0}".format(exc), key="apply")
        return stats

    async with plugin.get_db_session() as session:
        changed = await _mark(session, [(e["usvc_id"], e["revision"]) for e in good], "applied", None)
        for e in bad:
            changed |= await _mark(session, [(e["usvc_id"], e["revision"])], "error", e["error"])
        handled = {e["usvc_id"] for e in entries}
        # 删除的记录和非有效订阅的记录已从片段里撤下。
        changed |= await _mark(session, [p for p in pending if p[0] not in handled], "applied", None)
        await session.execute(
            text(
                "DELETE FROM plugin_remnawave.routes "
                "WHERE outbound = '' AND outbound_drafts = '{}'::jsonb AND status = 'applied'"
            )
        )
        await session.commit()
        await notify_owners(plugin, session, changed)
    log.info("routes applied: %s, invalid=%s", stats, [e["usvc_id"] for e in bad])
    if bad:
        await raise_alert(
            plugin,
            "routes",
            "以下订阅的规则未通过校验，没有写入：{0}".format(", ".join(tag_for(e["usvc_id"]) for e in bad[:20])),
            key=",".join(str(e["usvc_id"]) for e in bad[:20]),
        )
    msg = (
        "已写入用户规则 {0} 个".format(len(good))
        if not bad
        else "已写入用户规则 {0} 个，校验失败 {1} 个".format(len(good), len(bad))
    )
    await set_status(plugin, COMPONENT, not bad, msg, stats)
    return stats


__all__ = [
    "DEFAULT_OUT_SNIPPET",
    "DEFAULT_ROUTING_SNIPPET",
    "JOB",
    "apply_routes",
    "apply_until_clean",
    "delete_route",
    "get_route",
    "next_apply_at",
    "panel_entries",
    "plan_snippets",
    "save_route",
    "saved_drafts",
    "saved_outbound",
    "schedule_apply",
    "snippet_targets",
    "summary",
    "validate",
    "view",
]
