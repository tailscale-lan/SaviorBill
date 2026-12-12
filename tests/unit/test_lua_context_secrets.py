"""Юнит-тесты защиты секретов при сборке Lua-контекста."""

from __future__ import annotations

import pytest

from lua.context import LuaRunner

pytestmark = pytest.mark.unit


def test_build_ctx_safely_hides_original_exception_text():
    """Сообщение исходного исключения (может содержать секреты) не должно
    попасть в текст пробрасываемой ошибки."""

    secret_value = "sk_live_super_secret_provider_key"

    def _boom(**kwargs):
        raise ValueError(f"validation failed for secret={secret_value}")

    with pytest.raises(RuntimeError) as exc_info:
        LuaRunner._build_ctx_safely("payment", _boom, api_key=secret_value)

    assert secret_value not in str(exc_info.value)
    assert "payment" in str(exc_info.value)


def test_build_ctx_safely_returns_builder_result_on_success():
    def _builder(x):
        return {"ok": x}

    result = LuaRunner._build_ctx_safely("auth", _builder, 42)
    assert result == {"ok": 42}


@pytest.mark.asyncio
async def test_run_includes_resolved_script_version_in_worker_payload():
    class FakeBus:
        def __init__(self) -> None:
            self.calls = []

        async def call(self, kind, payload, metric_label=None):
            self.calls.append((kind, payload, metric_label))
            return {"ok": True}

    bus = FakeBus()
    result = await LuaRunner(bus).run(
        "services/demo/v3.lua",
        "service",
        {"action": "create"},
        slug="demo",
        version=3,
    )

    assert result == {"ok": True}
    assert bus.calls == [
        (
            "run_script",
            {
                "script": "services/demo/v3.lua",
                "kind": "service",
                "ctx": {"action": "create"},
                "script_version": 3,
            },
            "run_script:demo",
        )
    ]



def test_payment_ctx_has_site_public_url():
    from types import SimpleNamespace

    from lua.context import build_payment_ctx

    acc = SimpleNamespace(id=1, login="u", email=None, is_active=True, is_verified=False, role=None, role_id=None,
                          balance=0, bonus_balance=0, created_at=None, last_login=None)
    pay = SimpleNamespace(id=7, account_id=1, provider="alipay", amount="1.00", currency="CNY", base_amount=None,
                          base_currency=None, fx_rate=None, status="pending", target="balance", user_svc_id=None,
                          external_id=None, public_data={}, private_data={}, created_at=None, paid_at=None)
    prov = SimpleNamespace(slug="alipay", title=None, currency="CNY", currencies=[], enabled=True, extra={})
    ctx = build_payment_ctx("create", acc, pay, prov, {}, public_url="https://pay.example.com", device="mobile")
    assert ctx["site"] == {"public_url": "https://pay.example.com"}
    assert ctx["payment"]["provider_data"]["slug"] == "alipay"
    assert ctx["payment"]["device"] == "mobile"
    assert LuaRunner(object(), public_url="https://pay.example.com/").public_url == "https://pay.example.com"
