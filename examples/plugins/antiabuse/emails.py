"""邮箱归一化：同一个邮箱的不同写法算一个，用来发现一人多号。

* 不区分大小写；
* 去掉 ``+`` 后面的标签（``name+1@outlook.com`` 和 ``name@outlook.com`` 是同一个收件箱）；
* Gmail 忽略本地部分的点，``googlemail.com`` 等同 ``gmail.com``。
"""

from __future__ import annotations

from sqlalchemy import case, func, select
from sqlalchemy.ext.asyncio import AsyncSession

from models.user import UserModel

GMAIL_DOMAINS = ("gmail.com", "googlemail.com")


def normalize_email(email: str) -> str:
    local, _, domain = email.strip().lower().rpartition("@")
    local = local.split("+", 1)[0]
    if domain in GMAIL_DOMAINS:
        local, domain = local.replace(".", ""), "gmail.com"
    return f"{local}@{domain}"


def _normalized_sql(column):
    """与 normalize_email 相同的规则，在数据库里对现有账号计算。"""
    email = func.lower(column)
    local = func.split_part(func.split_part(email, "@", 1), "+", 1)
    domain = func.split_part(email, "@", 2)
    return case(
        (domain.in_(GMAIL_DOMAINS), func.replace(local, ".", "") + "@gmail.com"),
        else_=local + "@" + domain,
    )


async def same_inbox_accounts(
    session: AsyncSession, email: str, exclude_id: int | None = None
) -> list[int]:
    """归一化后与 ``email`` 相同的现有账号。先按域名缩小范围，再比较归一化结果。"""
    norm = normalize_email(email)
    domain = norm.rpartition("@")[2]
    domains = list(GMAIL_DOMAINS) if domain == "gmail.com" else [domain]
    stmt = (
        select(UserModel.id)
        .where(
            UserModel.email.is_not(None),
            func.split_part(func.lower(UserModel.email), "@", 2).in_(domains),
            _normalized_sql(UserModel.email) == norm,
        )
        .order_by(UserModel.id)
        .limit(20)
    )
    if exclude_id is not None:
        stmt = stmt.where(UserModel.id != exclude_id)
    return list(await session.scalars(stmt))


__all__ = ["normalize_email", "same_inbox_accounts"]
