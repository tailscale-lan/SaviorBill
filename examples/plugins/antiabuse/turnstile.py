"""Cloudflare Turnstile 人机验证（https://developers.cloudflare.com/turnstile/）。

浏览器里的 Turnstile 小组件给出一次性令牌，服务端用 Secret Key 调 siteverify 校验。
令牌 5 分钟内有效、只能校验一次；小组件渲染时带上表单名（``action``），
这里核对它，防止注册页拿到的令牌被拿去下单。
"""

from __future__ import annotations

from typing import Any

import httpx

SITEVERIFY_URL = "https://challenges.cloudflare.com/turnstile/v0/siteverify"
# 令牌最长 2048 字符，更长的直接拒绝，不发给 Cloudflare。
MAX_TOKEN_LEN = 2048
# 留出余量：整个前置检查限时 5 秒（dependencies.guards.GUARD_TIMEOUT_SEC）。
TIMEOUT_SEC = 4.0


class TurnstileError(Exception):
    """令牌无效、过期、已用过或不是给这个表单的。"""


async def verify(secret: str, token: str, *, action: str, remote_ip: str | None) -> None:
    """校验令牌，不通过时抛 :class:`TurnstileError`。

    网络错误和 Cloudflare 的 5xx 照常抛出，由核心按 ``plugins.guards.fail_closed`` 处理。
    """
    if not token or len(token) > MAX_TOKEN_LEN:
        raise TurnstileError("malformed token")
    form: dict[str, Any] = {"secret": secret, "response": token}
    if remote_ip:
        form["remoteip"] = remote_ip
    async with httpx.AsyncClient(timeout=TIMEOUT_SEC) as client:
        resp = await client.post(SITEVERIFY_URL, data=form)
    resp.raise_for_status()
    result = resp.json()
    if not result.get("success"):
        raise TurnstileError(",".join(result.get("error-codes") or []) or "rejected")
    if result.get("action") != action:
        raise TurnstileError(f"action mismatch: {result.get('action')!r}")


__all__ = ["SITEVERIFY_URL", "TurnstileError", "verify"]
