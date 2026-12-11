import json
from types import SimpleNamespace

import httpx
import pytest
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from epay import complaints as complaints_mod
from epay.protocol import (
    EpayError,
    EpayV2Client,
    php_str,
    rsa_sign,
    rsa_verify,
    sign_content,
)

pytestmark = pytest.mark.unit


def _pair():
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    pub = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode()
    return priv, pub


MERCHANT = _pair()
PLATFORM = _pair()


def _bare(pem: str) -> str:
    return "".join(l for l in pem.splitlines() if not l.startswith("-----"))


def test_sign_content_matches_php_rules():
    assert sign_content({"b": "2", "a": 1.0, "c": "", "sign": "x", "sign_type": "RSA", "d": [1], "e": " "}) == "a=1&b=2"
    assert php_str(True) == "1" and php_str(False) == "" and php_str(1.5) == "1.5"


def test_rsa_roundtrip_with_bare_and_escaped_keys():
    signed = rsa_sign(_bare(MERCHANT[0]), {"pid": "1001", "name": "在线服务"})
    assert rsa_verify(MERCHANT[1].replace("\n", "\\n"), signed)
    assert not rsa_verify(PLATFORM[1], signed)
    assert not rsa_verify(MERCHANT[1], {**signed, "name": "x"})
    assert not rsa_verify(MERCHANT[1], {**signed, "sign_type": "MD5"})


def _gateway(rows, *, tamper=False, status=200):
    calls = []

    def handler(request: httpx.Request) -> httpx.Response:
        form = dict(httpx.QueryParams(request.content.decode()))
        calls.append(form)
        assert rsa_verify(MERCHANT[1], form), "merchant signature"
        page = int(form["page_num"])
        size = int(form["page_size"])
        chunk = rows[(page - 1) * size : page * size]
        body = rsa_sign(PLATFORM[0], {"code": 0, "msg": "", "timestamp": form["timestamp"]})
        body["data"] = {"total": len(rows), "rows": chunk}
        if tamper:
            body["msg"] = "changed"
        return httpx.Response(status, text=json.dumps(body))

    return httpx.MockTransport(handler), calls


async def test_client_pages_and_verifies():
    rows = [{"id": i, "out_trade_no": f"P{i}R0"} for i in range(1, 6)]
    transport, calls = _gateway(rows)
    client = EpayV2Client("https://pay.example.com/", "1001", MERCHANT[0], PLATFORM[1], transport=transport)
    got = await client.complaints(begin_date="2026-11-05", page_size=2)
    assert [r["id"] for r in got] == [1, 2, 3, 4, 5]
    assert len(calls) == 3 and all(c["pid"] == "1001" for c in calls)


async def test_client_rejects_tampered_response_and_http_gateway():
    transport, _ = _gateway([{"id": 1}], tamper=True)
    client = EpayV2Client("https://pay.example.com", "1001", MERCHANT[0], PLATFORM[1], transport=transport)
    with pytest.raises(EpayError):
        await client.complaints(begin_date="2026-11-05")
    with pytest.raises(EpayError):
        EpayV2Client("http://pay.example.com", "1001", MERCHANT[0], PLATFORM[1])


async def test_check_complaints_logs_once_per_merchant(monkeypatch, caplog):
    rows = [{"id": 7, "out_trade_no": "P42Rab", "money": "39.90", "status": 0, "problem_type": "申请退款"}]
    transport, calls = _gateway(rows)
    extra = {"version": "v2", "gateway": "https://pay.example.com", "pid": "1001"}
    secrets = {"private_key": MERCHANT[0], "platform_public_key": PLATFORM[1]}
    providers = [
        (SimpleNamespace(slug="alipay", title="支付宝", extra=extra), secrets),
        (SimpleNamespace(slug="wxpay", title="微信支付", extra=extra), secrets),
        (SimpleNamespace(slug="old", title="V1", extra={**extra, "version": "v1", "pid": "9"}), {}),
    ]
    stored: set[tuple[str, str]] = set()

    async def fake_providers(plugin):
        return providers

    async def fake_store(plugin, merchant, provider, row):
        key = (merchant, str(row["id"]))
        new = key not in stored
        stored.add(key)
        return new, 42

    monkeypatch.setattr(complaints_mod, "_epay_providers", fake_providers)
    monkeypatch.setattr(complaints_mod, "_store", fake_store)
    plugin = SimpleNamespace()

    def complaint_logs():
        return [r.getMessage() for r in caplog.records if "new complaint" in r.getMessage()]

    with caplog.at_level("WARNING", logger="saviorbill.plugins.epay"):
        stats = await complaints_mod.check_complaints(plugin, transport=transport)
        assert stats["merchants"] == 1 and stats["new"] == 1 and stats["skipped_v1"] == 1
        assert len(calls) == 1
        assert len(complaint_logs()) == 1
        assert "payment=42" in complaint_logs()[0] and "amount=39.90" in complaint_logs()[0]

        stats = await complaints_mod.check_complaints(plugin, transport=transport)
        assert stats["new"] == 0 and len(complaint_logs()) == 1


async def test_check_complaints_reports_gateway_errors(monkeypatch, caplog):
    transport, _ = _gateway([], status=502)
    extra = {"version": "v2", "gateway": "https://pay.example.com", "pid": "1001"}
    secrets = {"private_key": MERCHANT[0], "platform_public_key": PLATFORM[1]}

    async def fake_providers(plugin):
        return [(SimpleNamespace(slug="alipay", title="支付宝", extra=extra), secrets)]

    monkeypatch.setattr(complaints_mod, "_epay_providers", fake_providers)
    with caplog.at_level("ERROR", logger="saviorbill.plugins.epay"):
        stats = await complaints_mod.check_complaints(plugin=SimpleNamespace(), transport=transport)
    assert stats["errors"] == 1
    assert any("complaint check failed" in r.getMessage() for r in caplog.records)


@pytest.mark.parametrize(
    "response",
    [
        httpx.Response(404, text="Not Found"),
        httpx.Response(200, json={"code": -1, "msg": "接口不支持"}),
    ],
)
async def test_check_complaints_skips_gateways_without_complaint_api(monkeypatch, caplog, response):
    # CowPay 等兼容站的 V2 没有投诉接口：跳过并只记一条说明，不算故障。
    transport = httpx.MockTransport(lambda request: response)
    extra = {"version": "v2", "gateway": "https://pay.example.com", "pid": "1001"}
    secrets = {"private_key": MERCHANT[0], "platform_public_key": PLATFORM[1]}

    async def fake_providers(plugin):
        return [(SimpleNamespace(slug="alipay", title="支付宝", extra=extra), secrets)]

    monkeypatch.setattr(complaints_mod, "_epay_providers", fake_providers)
    with caplog.at_level("INFO", logger="saviorbill.plugins.epay"):
        stats = await complaints_mod.check_complaints(plugin=SimpleNamespace(), transport=transport)
    assert stats["unsupported"] == 1 and stats["errors"] == 0
    assert not any(r.levelname == "ERROR" for r in caplog.records)
