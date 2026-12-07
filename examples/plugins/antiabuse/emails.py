"""邮箱归一化：同一个邮箱的不同写法算一个，用来发现一人多号。

* 不区分大小写；
* 去掉 ``+`` 后面的标签（``name+1@outlook.com`` 和 ``name@outlook.com`` 是同一个收件箱）；
* Gmail 忽略本地部分的点，``googlemail.com`` 等同 ``gmail.com``。
"""

from __future__ import annotations

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

GMAIL_DOMAINS = ("gmail.com", "googlemail.com")


def normalize_email(email: str) -> str:
    local, _, domain = email.strip().lower().rpartition("@")
    local = local.split("+", 1)[0]
    if domain in GMAIL_DOMAINS:
        local, domain = local.replace(".", ""), "gmail.com"
    return f"{local}@{domain}"


# 与 normalize_email 相同的规则，在数据库里对现有账号计算。
_NORM_SQL = """
CASE WHEN split_part(lower(email), '@', 2) IN ('gmail.com', 'googlemail.com')
     THEN replace(split_part(split_part(lower(email), '@', 1), '+', 1), '.', '') || '@gmail.com'
     ELSE split_part(split_part(lower(email), '@', 1), '+', 1) || '@' || split_part(lower(email), '@', 2)
END
"""


async def same_inbox_accounts(
    session: AsyncSession, email: str, exclude_id: int | None = None
) -> list[int]:
    """归一化后与 ``email`` 相同的现有账号。先按域名缩小范围，再比较归一化结果。"""
    norm = normalize_email(email)
    domain = norm.rpartition("@")[2]
    domains = list(GMAIL_DOMAINS) if domain == "gmail.com" else [domain]
    rows = await session.execute(
        text(
            f"""
            SELECT id FROM accounts
            WHERE email IS NOT NULL
              AND split_part(lower(email), '@', 2) = ANY(:domains)
              AND ({_NORM_SQL}) = :norm
              AND (CAST(:exclude AS INTEGER) IS NULL OR id <> :exclude)
            ORDER BY id
            LIMIT 20
            """
        ),
        {"domains": domains, "norm": norm, "exclude": exclude_id},
    )
    return [r[0] for r in rows]


__all__ = ["normalize_email", "same_inbox_accounts"]
