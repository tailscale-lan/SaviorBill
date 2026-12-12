import pytest
from types import SimpleNamespace

from fastapi import FastAPI
from fastapi.testclient import TestClient
from epay.routers import public as routes_mod

from dependencies.db import get_db_session
from enums import PayStatus

pytestmark = pytest.mark.unit


class FakeSession:
    def __init__(self, payments):
        self.payments = payments

    async def get(self, model, pid):
        return self.payments.get(pid)


def _app(payments=None):
    app = FastAPI()
    app.include_router(routes_mod.public_router)
    app.dependency_overrides[get_db_session] = lambda: FakeSession(payments or {})
    return TestClient(app)


def _pay(status=PayStatus.PENDING, token="a" * 32, action="https://pay.example.com/api/pay/submit"):
    return SimpleNamespace(
        status=status,
        private_data={
            "go_token": token,
            "submit": {"action": action, "fields": {"pid": "1001", "sign": "ab+/=", "name": '"><x>'}},
        },
    )


def test_go_page_posts_signed_fields():
    client = _app({42: _pay()})
    r = client.get("/go/42", params={"t": "a" * 32})
    assert r.status_code == 200
    assert 'action="https://pay.example.com/api/pay/submit"' in r.text
    assert 'name="sign" value="ab+/="' in r.text
    assert "&quot;&gt;&lt;x&gt;" in r.text and '"><x>' not in r.text
    csp = r.headers["content-security-policy"]
    assert "script-src 'nonce-" in csp and "default-src 'none'" in csp
    assert r.headers["cache-control"] == "no-store"


def test_go_page_rejects_bad_token_paid_and_http():
    client = _app(
        {42: _pay(), 43: _pay(status=PayStatus.PAID), 44: _pay(action="http://pay.example.com/submit.php")},
    )
    assert client.get("/go/42", params={"t": "b" * 32}).status_code == 404
    assert client.get("/go/42").status_code == 404
    assert client.get("/go/43", params={"t": "a" * 32}).status_code == 404
    assert client.get("/go/44", params={"t": "a" * 32}).status_code == 404
    assert client.get("/go/99", params={"t": "a" * 32}).status_code == 404

