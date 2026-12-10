"""本地化 JSON 响应的 ASGI 中间件。

错误响应（4xx/5xx）：翻译 ``detail``（字符串或 pydantic 错误列表）。
含西里尔字母的成功响应：只替换与目录键完全一致的字符串（设置说明等），
用户数据对不上目录键，不会被改动。语言：cookie ``sb_locale`` → 请求头
``X-SB-Locale`` → ``DEFAULT_LOCALE``。
"""

from __future__ import annotations

import json
from http.cookies import CookieError, SimpleCookie

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from i18n.catalog import SOURCE_LOCALE, get_catalog, normalize_locale, translate_detail, translate_tree

_CYRILLIC_LEAD_BYTES = (b"\xd0", b"\xd1", b"\xd2", b"\xd3")


def request_locale(scope: Scope, default: str) -> str:
    headers = dict(scope.get("headers") or [])
    raw_cookie = headers.get(b"cookie")
    if raw_cookie:
        jar = SimpleCookie()
        try:
            jar.load(raw_cookie.decode("latin-1"))
        except CookieError:
            jar = SimpleCookie()
        morsel = jar.get("sb_locale")
        if morsel is not None:
            loc = normalize_locale(morsel.value)
            if loc:
                return loc
    loc = normalize_locale(headers.get(b"x-sb-locale", b"").decode("latin-1"))
    return loc or default


class LocalizeMiddleware:
    def __init__(self, app: ASGIApp, default_locale: str) -> None:
        self.app = app
        self.default_locale = normalize_locale(default_locale) or SOURCE_LOCALE

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return
        locale = request_locale(scope, self.default_locale)
        scope.setdefault("state", {})["locale"] = locale
        catalog = get_catalog(locale)
        if catalog is None:
            await self.app(scope, receive, send)
            return

        start: Message | None = None
        chunks: list[bytes] = []
        passthrough = False

        async def wrapped(message: Message) -> None:
            nonlocal start, passthrough
            if passthrough:
                await send(message)
                return
            if message["type"] == "http.response.start":
                headers = dict(message.get("headers") or [])
                ctype = headers.get(b"content-type", b"")
                if not ctype.startswith(b"application/json") or b"content-encoding" in headers:
                    passthrough = True
                    await send(message)
                    return
                start = message
                return
            if message["type"] == "http.response.body":
                chunks.append(message.get("body", b""))
                if message.get("more_body"):
                    return
                body = _localize(b"".join(chunks), start["status"], locale, catalog)
                headers = [(k, v) for k, v in start.get("headers", []) if k != b"content-length"]
                headers.append((b"content-length", str(len(body)).encode()))
                await send({**start, "headers": headers})
                await send({"type": "http.response.body", "body": body})
                return
            await send(message)

        await self.app(scope, receive, wrapped)


def _localize(body: bytes, status: int, locale: str, catalog) -> bytes:
    is_error = status >= 400
    if not is_error and not any(b in body for b in _CYRILLIC_LEAD_BYTES):
        return body
    try:
        data = json.loads(body)
    except ValueError:
        return body
    if is_error:
        if isinstance(data, dict) and "detail" in data:
            data = {**data, "detail": translate_detail(data["detail"], locale)}
        else:
            return body
    else:
        data = translate_tree(data, catalog)
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
