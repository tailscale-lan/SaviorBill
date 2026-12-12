"""注册与修改邮箱时的域名策略：允许的后缀（白名单）和封禁域名。

白名单只在环境变量 ``AUTH_EMAIL_DOMAINS_ALLOWED`` 里配置（逗号分隔，顺序就是
个人中心下拉框的顺序），为空表示不限制；封禁域名见 :class:`BannedEmailDomainsMngr`。
"""

from __future__ import annotations

from fastapi import HTTPException, status

from core.config import AppConfig
from models.banned_email_domains import BannedEmailDomainsMngr


def parse_domains(raw: str | None) -> list[str]:
    """把逗号、空白或换行分隔的域名整理成去重后的小写列表，保持原顺序。"""
    out: list[str] = []
    for part in (raw or "").replace("\n", ",").replace(" ", ",").split(","):
        domain = part.strip().lower().lstrip("@")
        if domain and domain not in out:
            out.append(domain)
    return out


def allowed_domains(cfg: AppConfig) -> list[str]:
    """允许的邮箱后缀；空列表表示不限制。"""
    return parse_domains(cfg.AUTH_EMAIL_DOMAINS_ALLOWED)


def is_domain_allowed(email: str, cfg: AppConfig) -> bool:
    """邮箱后缀是否在白名单里（白名单为空时总是允许）。"""
    allowed = allowed_domains(cfg)
    return not allowed or email.rsplit("@", 1)[-1] in allowed


async def check_email_domain(
    email: str,
    cfg: AppConfig,
    banned: BannedEmailDomainsMngr,
) -> None:
    """邮箱域名被封禁或不在白名单里时抛 400。

    :arg email: 已经过 ``normalize_email`` 的地址。
    """
    if await banned.is_banned(email):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "registration from this email domain is not allowed"
        )
    if not is_domain_allowed(email, cfg):
        raise HTTPException(
            status.HTTP_400_BAD_REQUEST, "email domain is not in the allowed list"
        )


__all__ = [
    "allowed_domains",
    "check_email_domain",
    "is_domain_allowed",
    "parse_domains",
]
