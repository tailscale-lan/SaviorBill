"""Localize HTTP errors without rewriting arbitrary response values."""

from __future__ import annotations

import json
from http.cookies import CookieError, SimpleCookie

from starlette.types import ASGIApp, Message, Receive, Scope, Send

from i18n.catalog import (
    SOURCE_LOCALE,
    get_catalog,
    normalize_locale,
    request_language,
    translate_detail,
)
from i18n.codes import error_code


def request_locale(scope: Scope, default: str) -> str:
    headers = dict(scope.get("headers") or [])
    explicit = normalize_locale(headers.get(b"x-sb-locale", b"").decode("latin-1"))
    if explicit:
        return explicit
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
    return default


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
                if message["status"] < 400 or not ctype.startswith(b"application/json") or b"content-encoding" in headers:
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

        token = request_language.set(locale)
        try:
            await self.app(scope, receive, wrapped)
        finally:
            request_language.reset(token)


def _localize(body: bytes, status: int, locale: str, catalog) -> bytes:
    if status < 400:
        return body
    try:
        data = json.loads(body)
    except ValueError:
        return body
    if not isinstance(data, dict) or "detail" not in data:
        return body
    detail = data["detail"]
    hit = error_code(detail) if isinstance(detail, str) and "code" not in data else None
    if hit is not None:
        data["code"], params = hit
        if params:
            data["params"] = params
    if catalog is not None:
        data["detail"] = translate_detail(detail, locale)
    return json.dumps(data, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
