"""账号关联：记录 IP、设备指纹、归一化邮箱，按共同信号找出关联账号；规则命中记录。"""

from __future__ import annotations

import json
from typing import Any

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

KINDS = ("ip", "fp", "email")


async def record_signals(session: AsyncSession, account_id: int, signals: dict[str, str | None]) -> None:
    """记录（或刷新）账号的信号，空值跳过。"""
    for kind, value in signals.items():
        if kind not in KINDS or not value:
            continue
        await session.execute(
            text(
                """
                INSERT INTO plugin_antiabuse.signals (account_id, kind, value)
                VALUES (:account_id, :kind, :value)
                ON CONFLICT (account_id, kind, value)
                DO UPDATE SET hits = signals.hits + 1, last_seen_at = NOW()
                """
            ),
            {"account_id": account_id, "kind": kind, "value": value[:128]},
        )


async def linked_accounts(session: AsyncSession, account_id: int, kinds: tuple[str, ...]) -> list[int]:
    """与 ``account_id`` 有共同信号（限定 ``kinds``）的其他账号。"""
    rows = await session.execute(
        text(
            """
            SELECT DISTINCT b.account_id
            FROM plugin_antiabuse.signals a
            JOIN plugin_antiabuse.signals b
              ON b.kind = a.kind AND b.value = a.value AND b.account_id <> a.account_id
            WHERE a.account_id = :id AND a.kind = ANY(:kinds)
            ORDER BY b.account_id
            LIMIT 200
            """
        ),
        {"id": account_id, "kinds": list(kinds)},
    )
    return [r[0] for r in rows]


async def accounts_with_signal(session: AsyncSession, kind: str, value: str) -> list[int]:
    rows = await session.execute(
        text(
            "SELECT account_id FROM plugin_antiabuse.signals "
            "WHERE kind = :kind AND value = :value ORDER BY account_id LIMIT 200"
        ),
        {"kind": kind, "value": value},
    )
    return [r[0] for r in rows]


async def record_hit(
    session: AsyncSession,
    *,
    rule: str,
    point: str,
    action: str,
    account_id: int | None,
    related_ids: list[int],
    ip: str | None,
    detail: dict[str, Any],
) -> None:
    await session.execute(
        text(
            """
            INSERT INTO plugin_antiabuse.hits (rule, point, action, account_id, related_ids, ip, detail)
            VALUES (:rule, :point, :action, :account_id, :related_ids, :ip, CAST(:detail AS JSONB))
            """
        ),
        {
            "rule": rule,
            "point": point,
            "action": action,
            "account_id": account_id,
            "related_ids": related_ids,
            "ip": ip,
            "detail": json.dumps(detail, ensure_ascii=False),
        },
    )


async def prune(session: AsyncSession, signal_days: int, hit_days: int) -> None:
    """清理过期的信号和命中记录（定时任务）。"""
    await session.execute(
        text("DELETE FROM plugin_antiabuse.signals WHERE last_seen_at < NOW() - make_interval(days => :d)"),
        {"d": signal_days},
    )
    await session.execute(
        text("DELETE FROM plugin_antiabuse.hits WHERE created_at < NOW() - make_interval(days => :d)"),
        {"d": hit_days},
    )


__all__ = ["KINDS", "accounts_with_signal", "linked_accounts", "prune", "record_hit", "record_signals"]
