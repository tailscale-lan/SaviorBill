"""保存用户路由，并把它们应用到面板的配置档。

用户每次修改都会得到新的 ``revision``；应用后写入 ``applied_revision``。
按 ``apply_minutes`` 批量应用（每次更新配置档都会重启节点上的 Xray），
间隔为 0 时立即应用。

隔离：只有通过解析和公网地址检查的条目才会写进配置。如果面板仍然拒绝配置，
就去掉自上次成功应用以来改动过的条目重试，并把它们标记为错误，
其他用户的路由照常生效。
"""

from __future__ import annotations

import json
import logging
import time
from datetime import datetime, timezone
from typing import TYPE_CHECKING, Any

from sqlalchemy import text

from dependencies.sec import make_secbox
from utils.datetime_utils import utc_now

from ..client import PanelError
from ..config import load_config
from .config import RoutingConfig, load_routing
from .parse import Outbound, RouteError, parse_outbound, parse_rules
from .xray import build_outbound, build_rules, merge, resolve_public, tag_for

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from ..plugin import SubscriptionPlugin

COMPONENT = "subscription.routing"
TITLE = "Применение маршрутов"
JOB = "routing"
log = logging.getLogger("saviorbill.plugins.subscription.routing")


def _box(plugin: SubscriptionPlugin):  # noqa: ANN202
    return make_secbox(plugin.ctx.config)


async def validate(raw_outbound: str, rules: list[str], cfg: RoutingConfig) -> tuple[Outbound, list[str], list[str]]:
    try:
        ob = parse_outbound(raw_outbound)
    except RouteError as exc:
        raise RouteError(exc.msg, ("outbound",)) from None
    domains, ips = parse_rules(rules, set(cfg.geosite), set(cfg.geoip))
    try:
        await resolve_public(ob.host)
    except RouteError as exc:
        raise RouteError(exc.msg, ("outbound",)) from None
    return ob, domains, ips


async def get_route(session: AsyncSession, usvc_id: int) -> dict | None:
    row = (
        await session.execute(text("SELECT * FROM plugin_subscription.routes WHERE usvc_id = :id"), {"id": usvc_id})
    ).mappings().first()
    return dict(row) if row else None


async def save_route(
    plugin: SubscriptionPlugin, session: AsyncSession, usvc_id: int, account_id: int, raw_outbound: str | None, rules: list[str]
) -> None:
    """保存路由。``raw_outbound=None`` 表示保留已保存的出口。"""
    cfg = await load_routing(plugin, session)
    current = await get_route(session, usvc_id)
    box = _box(plugin)
    if raw_outbound is None:
        if current is None:
            raise RouteError("outbound is required", ("outbound",))
        raw_outbound = box.open(current["outbound_enc"])
    ob, _, _ = await validate(raw_outbound, rules, cfg)
    clean_rules = [r.strip() for r in rules if r and r.strip()]
    await session.execute(
        text(
            """
            INSERT INTO plugin_subscription.routes (usvc_id, account_id, outbound_enc, outbound_summary, rules, status)
            VALUES (:id, :acc, :enc, CAST(:summary AS JSONB), CAST(:rules AS JSONB), 'pending')
            ON CONFLICT (usvc_id) DO UPDATE SET
                outbound_enc = EXCLUDED.outbound_enc,
                outbound_summary = EXCLUDED.outbound_summary,
                rules = EXCLUDED.rules,
                revision = plugin_subscription.routes.revision + 1,
                status = 'pending', error = NULL, updated_at = NOW()
            """
        ),
        {
            "id": usvc_id,
            "acc": account_id,
            "enc": box.seal(raw_outbound.strip()),
            "summary": json.dumps(ob.summary()),
            "rules": json.dumps(clean_rules),
        },
    )


async def delete_route(session: AsyncSession, usvc_id: int) -> None:
    # 应用之前这一行保留为空，用来把条目从节点上撤下。
    await session.execute(
        text(
            """
            UPDATE plugin_subscription.routes SET outbound_enc = '', outbound_summary = '{}'::jsonb,
                rules = '[]'::jsonb, revision = revision + 1, status = 'pending', error = NULL,
                updated_at = NOW()
            WHERE usvc_id = :id
            """
        ),
        {"id": usvc_id},
    )


async def next_apply_at(plugin: SubscriptionPlugin, cfg: RoutingConfig) -> datetime | None:
    if cfg.immediate:
        return None
    last = await plugin.last_job_run(JOB)
    base = last or time.time()
    return datetime.fromtimestamp(base + cfg.apply_minutes * 60, tz=timezone.utc)


def view(route: dict | None, cfg: RoutingConfig, next_at: datetime | None) -> dict[str, Any]:
    empty = route is None or not route["outbound_enc"]
    return {
        "enabled": cfg.enabled,
        "outbound": None if empty else route["outbound_summary"],
        "rules": [] if empty else route["rules"],
        "status": "none" if route is None or (empty and route["status"] == "applied") else route["status"],
        "error": None if route is None else route["error"],
        "applied_at": None if route is None else route["applied_at"],
        "updated_at": None if route is None else route["updated_at"],
        "next_apply_at": next_at if route is not None and route["status"] == "pending" else None,
        "immediate": cfg.immediate,
        "limits": {"max_rules": 30, "geosite": cfg.geosite, "geoip": cfg.geoip},
    }


# --- 应用 --------------------------------------------------------------------


async def _entries(plugin: SubscriptionPlugin, session: AsyncSession, cfg: RoutingConfig) -> list[dict[str, Any]]:
    """有效订阅的路由，已整理成可以写入配置的形式。"""
    rows = (
        await session.execute(
            text(
                """
                SELECT r.usvc_id, r.outbound_enc, r.rules, r.revision, r.applied_revision,
                       l.panel_user_id
                FROM plugin_subscription.routes r
                JOIN plugin_subscription.panel_links l ON l.usvc_id = r.usvc_id
                JOIN user_services u ON u.id = r.usvc_id
                WHERE u.status = 'active' AND r.outbound_enc <> '' AND l.panel_user_id IS NOT NULL
                  AND r.rejected_revision <> r.revision
                """
            )
        )
    ).mappings().all()
    box = _box(plugin)
    out = []
    for row in rows:
        tag = tag_for(row["usvc_id"])
        entry = {"usvc_id": row["usvc_id"], "revision": row["revision"], "changed": row["revision"] != row["applied_revision"]}
        try:
            ob = parse_outbound(box.open(row["outbound_enc"]))
            domains, ips = parse_rules(list(row["rules"] or []), set(cfg.geosite), set(cfg.geoip))
            ip = await resolve_public(ob.host)
        except RouteError:
            # 详细原因（主机名等）用户重新保存时会看到。
            entry["error"] = "route is no longer valid, check it and save again"
            out.append(entry)
            continue
        entry["outbound"] = build_outbound(tag, ob, ip)
        entry["rules"] = build_rules(tag, str(row["panel_user_id"]), domains, ips)
        out.append(entry)
    return out


async def _mark(
    session: AsyncSession, usvc_ids: list[int], status: str, error: str | None, *, applied: bool = False,
    rejected: bool = False,
) -> None:
    if not usvc_ids:
        return
    await session.execute(
        text(
            """
            UPDATE plugin_subscription.routes SET status = :status, error = :error,
                applied_revision = CASE WHEN :applied THEN revision ELSE applied_revision END,
                applied_at = CASE WHEN :applied THEN NOW() ELSE applied_at END,
                rejected_revision = CASE WHEN :rejected THEN revision ELSE rejected_revision END
            WHERE usvc_id = ANY(:ids)
            """
        ),
        {"status": status, "error": error, "applied": applied, "rejected": rejected, "ids": usvc_ids},
    )


async def _patch_profiles(client, uuids: list[str], entries: list[dict]) -> int:  # noqa: ANN001
    outbounds = [e["outbound"] for e in entries]
    rules = [r for e in entries for r in e["rules"]]
    changed = 0
    for uuid in uuids:
        profile = await client.get_config_profile(uuid)
        config = profile.get("config") or {}
        new = merge(config, outbounds, rules)
        if new != config:
            await client.update_config_profile(uuid, new)
            changed += 1
    return changed


def _rejected_by_panel(exc: PanelError) -> bool:
    return 400 <= exc.status < 500


async def _apply_isolated(client, uuids: list[str], good: list[dict]) -> tuple[list[dict], list[dict], int]:  # noqa: ANN001
    """面板拒绝了整份配置：把改动过的条目逐条加入。"""
    accepted = [e for e in good if not e["changed"]]
    rejected: list[dict] = []
    updated = await _patch_profiles(client, uuids, accepted)
    for entry in (e for e in good if e["changed"]):
        try:
            updated += await _patch_profiles(client, uuids, [*accepted, entry])
        except PanelError as exc:
            if not _rejected_by_panel(exc):
                raise
            rejected.append(entry)
            await _patch_profiles(client, uuids, accepted)
            continue
        accepted.append(entry)
    return accepted, rejected, updated


async def apply_routes(plugin: SubscriptionPlugin) -> dict[str, int]:
    async with plugin.get_db_session() as session:
        cfg = await load_routing(plugin, session)
        panel = await load_config(plugin, session)
        if not panel.configured:
            await plugin.alerts.set_status(COMPONENT, TITLE, False, "Панель не настроена")
            return {}
        entries = await _entries(plugin, session, cfg) if cfg.enabled else []
        pending_ids = [
            r.usvc_id
            for r in (
                await session.execute(text("SELECT usvc_id FROM plugin_subscription.routes WHERE status = 'pending'"))
            ).all()
        ]
    client = panel.client()
    good = [e for e in entries if "outbound" in e]
    bad = [e for e in entries if "error" in e]
    stats = {"routes": len(good), "invalid": len(bad), "profiles_updated": 0}
    rejected: list[dict] = []
    try:
        uuids = cfg.profiles or [p["uuid"] for p in await client.list_config_profiles()]
        try:
            stats["profiles_updated"] = await _patch_profiles(client, uuids, good)
        except PanelError as exc:
            if not _rejected_by_panel(exc):
                raise
            good, rejected, stats["profiles_updated"] = await _apply_isolated(client, uuids, good)
            await plugin.alerts.raise_alert(
                "subscription.routing_rejected", COMPONENT, "Не удалось применить маршруты",
                f"Панель отклонила новую конфигурацию маршрутов ({exc}); пропущено пользовательских "
                f"маршрутов: {len(rejected)}, остальные продолжают работать.",
                key=",".join(str(e["usvc_id"]) for e in rejected[:20]),
            )
    except PanelError as exc:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, f"Не удалось применить маршруты: {exc}", stats)
        await plugin.alerts.raise_alert(
            "subscription.routing_failed", COMPONENT, "Не удалось применить маршруты", str(exc), key="apply"
        )
        return stats

    async with plugin.get_db_session() as session:
        await _mark(session, [e["usvc_id"] for e in good], "applied", None, applied=True)
        for e in bad:
            await _mark(session, [e["usvc_id"]], "error", e["error"])
        await _mark(session, [e["usvc_id"] for e in rejected], "error", "panel rejected the route", rejected=True)
        handled = {e["usvc_id"] for e in entries}
        # 已删除的路由和非有效订阅的路由已从节点上撤下。
        await _mark(session, [i for i in pending_ids if i not in handled], "applied", None, applied=True)
        await session.execute(text("DELETE FROM plugin_subscription.routes WHERE outbound_enc = '' AND status = 'applied'"))
        await session.commit()
    ok = not bad and not rejected
    log.info(
        "routing applied: %s, invalid=%s, rejected=%s",
        stats, [e["usvc_id"] for e in bad], [e["usvc_id"] for e in rejected],
    )
    msg = (
        f"Применено пользовательских маршрутов: {len(good)}"
        if ok
        else f"Применено пользовательских маршрутов: {len(good)}, с ошибкой: {len(bad) + len(rejected)}"
    )
    await plugin.alerts.set_status(COMPONENT, TITLE, ok, msg, {**stats, "at": utc_now().isoformat()})
    return stats


__all__ = [
    "apply_routes",
    "delete_route",
    "get_route",
    "next_apply_at",
    "save_route",
    "validate",
    "view",
]
