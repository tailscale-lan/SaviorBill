"""HTTP 接口（前缀 ``/api/v1/plugin/antiabuse``）。

公开（注册、登录前就要用）：

* ``GET /config``：哪些表单要显示人机验证、是否收集设备指纹；
* ``GET /challenge``：出一道人机验证题。

后台（``/admin/...``）：

* ``GET /admin/hits``：规则命中记录；
* ``GET /admin/accounts/{id}``：账号的信号和关联账号。
"""

from __future__ import annotations

from typing import TYPE_CHECKING, Any

from fastapi import APIRouter, Depends, Query
from sqlalchemy import text

from dependencies.ratelimit import LimitKind, rate_limit
from dependencies.rbac import require_perm

from .altcha import create_challenge
from .links import linked_accounts
from .settings import hmac_key, load_settings

if TYPE_CHECKING:
    from .plugin import AntiabusePlugin

VIEW = "plugins.antiabuse.view"


def _account_rows(rows) -> dict[int, dict[str, Any]]:
    return {r.id: {"id": r.id, "login": r.login, "email": r.email} for r in rows}


def build_routers(plugin: AntiabusePlugin) -> list[APIRouter]:
    public = APIRouter(include_in_schema=False)
    admin = APIRouter(prefix="/admin", include_in_schema=False)

    @public.get("/config", dependencies=[Depends(rate_limit("plugin.antiabuse.config"))])
    async def config() -> dict[str, Any]:
        return (await load_settings(plugin)).public()

    @public.get(
        "/challenge",
        dependencies=[Depends(rate_limit("plugin.antiabuse.challenge", LimitKind.AUTH))],
    )
    async def challenge() -> dict[str, Any]:
        cfg = await load_settings(plugin)
        return create_challenge(hmac_key(plugin), cfg.difficulty, cfg.captcha_ttl_minutes * 60)

    @admin.get("/hits", dependencies=[Depends(require_perm(VIEW))])
    async def hits(
        limit: int = Query(50, ge=1, le=200),
        offset: int = Query(0, ge=0),
        account_id: int | None = Query(None, ge=1),
    ) -> dict[str, Any]:
        async with plugin.get_db_session() as session:
            rows = (
                await session.execute(
                    text(
                        """
                        SELECT id, rule, point, action, account_id, related_ids, ip, detail, created_at
                        FROM plugin_antiabuse.hits
                        WHERE CAST(:account AS INTEGER) IS NULL
                           OR account_id = :account OR :account = ANY(related_ids)
                        ORDER BY id DESC LIMIT :limit OFFSET :offset
                        """
                    ),
                    {"account": account_id, "limit": limit, "offset": offset},
                )
            ).all()
            ids = {r.account_id for r in rows if r.account_id} | {i for r in rows for i in r.related_ids}
            accounts = _account_rows(
                (
                    await session.execute(
                        text("SELECT id, login, email FROM accounts WHERE id = ANY(:ids)"), {"ids": list(ids)}
                    )
                ).all()
            )
        return {
            "items": [
                {
                    "id": r.id,
                    "rule": r.rule,
                    "point": r.point,
                    "action": r.action,
                    "account": accounts.get(r.account_id) if r.account_id else None,
                    "related": [accounts.get(i) or {"id": i} for i in r.related_ids],
                    "ip": r.ip,
                    "detail": r.detail,
                    "created_at": r.created_at.isoformat(),
                }
                for r in rows
            ],
            "accounts": len(accounts),
        }

    @admin.get("/accounts/{account_id}", dependencies=[Depends(require_perm(VIEW))])
    async def account(account_id: int) -> dict[str, Any]:
        async with plugin.get_db_session() as session:
            signals = (
                await session.execute(
                    text(
                        """
                        SELECT s.kind, s.value, s.hits, s.last_seen_at,
                               (SELECT COUNT(*) - 1 FROM plugin_antiabuse.signals o
                                WHERE o.kind = s.kind AND o.value = s.value) AS shared
                        FROM plugin_antiabuse.signals s
                        WHERE s.account_id = :id
                        ORDER BY s.kind, s.last_seen_at DESC
                        """
                    ),
                    {"id": account_id},
                )
            ).all()
            linked = await linked_accounts(session, account_id, ("fp", "ip", "email"))
            accounts = _account_rows(
                (
                    await session.execute(
                        text("SELECT id, login, email FROM accounts WHERE id = ANY(:ids)"), {"ids": linked}
                    )
                ).all()
            )
            device = set(await linked_accounts(session, account_id, ("fp",)))
            inbox = set(await linked_accounts(session, account_id, ("email",)))
        return {
            "signals": [
                {
                    "kind": s.kind,
                    "value": s.value,
                    "hits": s.hits,
                    "shared": s.shared,
                    "last_seen_at": s.last_seen_at.isoformat(),
                }
                for s in signals
            ],
            "linked": [
                {
                    **(accounts.get(i) or {"id": i}),
                    "by": [k for k, ids in (("fp", device), ("email", inbox)) if i in ids] or ["ip"],
                }
                for i in linked
            ],
        }

    return [public, admin]


__all__ = ["build_routers"]
