import pytest
from types import SimpleNamespace

from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from epay.routers import public as routes_mod

from dependencies.db import get_db_session
from dependencies.payment import get_pay_mngr
from dependencies.triggers import get_dispatcher
from dependencies.valkey import get_valkey_client
from enums import PayStatus

pytestmark = pytest.mark.unit


class FakeSession:
    def __init__(self, payments):
        self.payments = payments

    async def get(self, model, pid):
        return self.payments.get(pid)


def _app(monkeypatch, payments=None, callback=None):
    if callback:
        monkeypatch.setattr(routes_mod, "payment_callback", callback)
    app = FastAPI()
    app.include_router(routes_mod.public_router)
    # rate_limit 依赖 Valkey 和应用设置，这些测试不检查限流。
    for route in routes_mod.public_router.routes:
        for dep in route.dependant.dependencies:
            if hasattr(dep.call, "_rate_limit_scope"):
                app.dependency_overrides[dep.call] = lambda: None
    app.dependency_overrides[get_db_session] = lambda: FakeSession(payments or {})
    app.dependency_overrides[get_pay_mngr] = lambda: None
    app.dependency_overrides[get_dispatcher] = lambda: None
    app.dependency_overrides[get_valkey_client] = lambda: None
    return TestClient(app)


def _pay(status=PayStatus.PENDING, token="a" * 32, action="https://pay.example.com/api/pay/submit"):
    return SimpleNamespace(
        status=status,
        private_data={
            "go_token": token,
            "submit": {"action": action, "fields": {"pid": "1001", "sign": "ab+/=", "name": '"><x>'}},
        },
    )


def test_go_page_posts_signed_fields(monkeypatch):
    client = _app(monkeypatch, {42: _pay()})
    r = client.get("/go/42", params={"t": "a" * 32})
    assert r.status_code == 200
    assert 'action="https://pay.example.com/api/pay/submit"' in r.text
    assert 'name="sign" value="ab+/="' in r.text
    assert "&quot;&gt;&lt;x&gt;" in r.text and '"><x>' not in r.text
    csp = r.headers["content-security-policy"]
    assert "script-src 'nonce-" in csp and "default-src 'none'" in csp
    assert r.headers["cache-control"] == "no-store"


def test_go_page_rejects_bad_token_paid_and_http(monkeypatch):
    client = _app(
        monkeypatch,
        {42: _pay(), 43: _pay(status=PayStatus.PAID), 44: _pay(action="http://pay.example.com/submit.php")},
    )
    assert client.get("/go/42", params={"t": "b" * 32}).status_code == 404
    assert client.get("/go/42").status_code == 404
    assert client.get("/go/43", params={"t": "a" * 32}).status_code == 404
    assert client.get("/go/44", params={"t": "a" * 32}).status_code == 404
    assert client.get("/go/99", params={"t": "a" * 32}).status_code == 404


def test_notify_answers_success_text(monkeypatch):
    seen = {}

    async def ok_callback(provider, request, svc, triggers, vk):
        seen["provider"] = provider
        seen["query"] = dict(request.query_params)
        return SimpleNamespace(id=42, status=PayStatus.PAID)

    client = _app(monkeypatch, callback=ok_callback)
    r = client.get("/notify/alipay", params={"out_trade_no": "P42R1", "sign": "x"})
    assert r.status_code == 200 and r.text == "success"
    assert seen == {"provider": "alipay", "query": {"out_trade_no": "P42R1", "sign": "x"}}


def test_notify_signature_failure_logs_error(monkeypatch, caplog):
    async def bad_callback(provider, request, svc, triggers, vk):
        raise HTTPException(401, "callback verification failed")

    client = _app(monkeypatch, callback=bad_callback)
    with caplog.at_level("ERROR", logger="saviorbill.plugins.epay"):
        r = client.get("/notify/alipay", params={"sign": "forged"})
    assert r.status_code == 401 and r.text == "fail"
    assert any("failed signature" in rec.getMessage() for rec in caplog.records)
