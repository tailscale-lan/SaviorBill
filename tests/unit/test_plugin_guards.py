"""插件前置检查（dependencies.guards）的单元测试。"""

import asyncio
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from pydantic import ValidationError

from dependencies import guards
from dependencies.guards import (
    GuardDenied,
    check_guards,
    register_guard,
    run_guards,
    unregister_guards,
)
from plugins.base import BasePlugin
from schemas.auth import Reg

pytestmark = pytest.mark.unit


@pytest.fixture(autouse=True)
def _clean_registry():
    guards._GUARDS.clear()
    yield
    guards._GUARDS.clear()


async def test_no_guards_allows():
    assert await check_guards("auth.register", {}, fail_closed=True) is None


async def test_first_denial_wins_and_carries_slug():
    seen = []

    async def allow(ctx):
        seen.append(("a", ctx.plugin_fields))

    async def deny(ctx):
        seen.append(("b", ctx.plugin_fields))
        raise GuardDenied("captcha required")

    async def never(ctx):
        seen.append(("c", ctx.plugin_fields))

    register_guard("a", "auth.register", allow)
    register_guard("b", "auth.register", deny)
    register_guard("c", "auth.register", never)
    denied = await check_guards(
        "auth.register",
        {"ip": "1.2.3.4", "plugin_fields": {"b": {"x": 1}, "a": "not a dict"}},
        fail_closed=False,
    )
    assert denied.code == "captcha required" and denied.slug == "b"
    # 每个插件只拿到属于自己的那份字段，格式不对的当作空
    assert seen == [("a", {}), ("b", {"x": 1})]


async def test_plugin_error_follows_fail_closed():
    async def broken(ctx):
        raise RuntimeError("boom")

    register_guard("p", "order.create", broken)
    assert await check_guards("order.create", {}, fail_closed=False) is None
    denied = await check_guards("order.create", {}, fail_closed=True)
    assert denied.status_code == 503 and denied.slug == "p"


async def test_timeout_is_an_error(monkeypatch):
    monkeypatch.setattr(guards, "GUARD_TIMEOUT_SEC", 0.01)

    async def slow(ctx):
        await asyncio.sleep(1)

    register_guard("p", "auth.login", slow)
    assert (await check_guards("auth.login", {}, fail_closed=True)).status_code == 503


async def test_unregister_removes_only_that_plugin():
    async def h(ctx):
        raise GuardDenied("no")

    register_guard("a", "auth.login", h)
    register_guard("b", "auth.login", h)
    unregister_guards("a")
    assert (await check_guards("auth.login", {}, fail_closed=False)).slug == "b"


def test_unknown_point_rejected():
    with pytest.raises(ValueError):
        register_guard("a", "auth.typo", lambda ctx: None)
    plugin = BasePlugin(SimpleNamespace(slug="a", manifest={}))
    with pytest.raises(ValueError):
        plugin.add_guard("auth.typo", lambda ctx: None)
    plugin.add_guard("auth.login", lambda ctx: None)
    assert [p for p, _ in plugin._guards] == ["auth.login"]


class _Settings:
    def __init__(self, fail_closed=False):
        self.fail_closed = fail_closed

    async def get_bool(self, key, default=False):
        assert key == guards.FAIL_CLOSED_KEY
        return self.fail_closed


def _request():
    return SimpleNamespace(
        client=SimpleNamespace(host="9.9.9.9"),
        headers={"user-agent": "UA"},
        app=SimpleNamespace(state=SimpleNamespace(valkey=None)),
    )


async def test_run_guards_raises_with_header(monkeypatch):
    events = []

    async def fake_log(vk, **kw):
        events.append(kw)

    monkeypatch.setattr(guards, "log_security_event", fake_log)
    got = {}

    async def deny(ctx):
        got.update(ip=ctx.ip, ua=ctx.user_agent, email=ctx.email, data=ctx.data)
        raise GuardDenied("too many", 429)

    register_guard("antiabuse", "auth.register", deny)
    with pytest.raises(HTTPException) as exc:
        await run_guards(
            "auth.register", _request(), _Settings(), email="a@qq.com", data={"login": None}
        )
    assert exc.value.status_code == 429 and exc.value.detail == "too many"
    assert exc.value.headers == {guards.GUARD_HEADER: "antiabuse"}
    assert got == {"ip": "9.9.9.9", "ua": "UA", "email": "a@qq.com", "data": {"login": None}}
    assert events[0]["action"] == "plugin_guard_denied" and events[0]["scope"] == "auth.register"


def test_plugin_fields_size_limit():
    Reg(email="a@qq.com", password="12345678", plugin_fields={"p": {"v": "x" * 100}})
    with pytest.raises(ValidationError):
        Reg(email="a@qq.com", password="12345678", plugin_fields={"p": {"v": "x" * 5000}})
    with pytest.raises(ValidationError):
        Reg(email="a@qq.com", password="12345678", plugin_fields={"p": "not a dict"})
