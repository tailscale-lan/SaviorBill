"""易支付 + 订阅插件的端到端流程：billing、luaworker、模拟网关与模拟面板一起运行。

需要 examples/plugins 里的 epay 与 subscription 装进 data/plugins，模拟服务见
deploy/test/docker-compose.yml。没有设置 ``E2E_EPAY_URL`` 时跳过。

所需数据（Lua 脚本、两个支付渠道、面板设置、100G 套餐）由本模块的 ``stack`` 夹具
自己创建，和生产环境的手动步骤一致（见 docs/payments.md 与 docs/services.md）。
"""

from __future__ import annotations

import asyncio
import html
import json
import os
import re
import secrets
import ssl
import time
from decimal import Decimal
from typing import Any

import asyncpg
import httpx
import pytest
import valkey

BILLING = os.getenv("BASE_URL", "http://localhost:8000")
EPAY = os.getenv("E2E_EPAY_URL", "")
PANEL = os.getenv("E2E_PANEL_URL", "")
PANEL_TOKEN = os.getenv("E2E_PANEL_TOKEN", "x.eyJleHAiOiA0MTAyNDQ0ODAwfQ.sig")
EPAY_SCRIPT = os.getenv("E2E_EPAY_SCRIPT", "examples/payments/epay_payment.lua")
CA = ssl.create_default_context(cafile=os.getenv("E2E_CA_FILE") or None)
DB_DSN = "postgresql://{}:{}@{}:{}/{}".format(
    os.getenv("DB_USER", "saviorbill"),
    os.getenv("DB_PASS", "test123"),
    os.getenv("DB_HOST", "localhost"),
    os.getenv("DB_PORT", "5432"),
    os.getenv("DB_NAME", "saviorbill"),
)

pytestmark = [
    pytest.mark.integration,
    pytest.mark.skipif(not EPAY, reason="E2E_EPAY_URL is not set"),
]

ZH = {"X-SB-Locale": "zh-CN"}
SERVICE_SLUG = "e2e-100g-monthly"
PROVIDERS = (("alipay", "支付宝"), ("wxpay", "微信支付"))


def wait_for(fn, timeout: float = 60.0, step: float = 1.0) -> Any:
    deadline = time.monotonic() + timeout
    last: Any = None
    while time.monotonic() < deadline:
        last = fn()
        if last:
            return last
        time.sleep(step)
    raise AssertionError(f"timeout, last={last!r}")


def sql(query: str, *args: Any) -> list[Any]:
    """直接访问测试库：准备数据，以及“快进时间”让订阅到期。"""

    async def run() -> list[Any]:
        conn = await asyncpg.connect(DB_DSN)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


def drop_cache(*patterns: str) -> None:
    vk = valkey.Valkey(
        host=os.getenv("VALKEY_HOST", "localhost"), port=int(os.getenv("VALKEY_PORT", "6379")), db=0
    )
    try:
        keys = [k for pattern in patterns for k in vk.scan_iter(match=pattern)]
        if keys:
            vk.delete(*keys)
    finally:
        vk.close()


@pytest.fixture(scope="module", autouse=True)
def cny_instance() -> None:
    """本模块按人民币实例运行（套餐和渠道都是 CNY），结束后恢复原来的结算货币。"""
    rows = sql("SELECT value FROM settings WHERE key = 'billing.currency'")
    sql(
        "INSERT INTO settings (key, value, is_secret) VALUES ('billing.currency', 'CNY', false) "
        "ON CONFLICT (key) DO UPDATE SET value = 'CNY'"
    )
    drop_cache("settings:billing.currency")
    yield
    if rows:
        sql("UPDATE settings SET value = $1 WHERE key = 'billing.currency'", rows[0]["value"])
    else:
        sql("DELETE FROM settings WHERE key = 'billing.currency'")
    drop_cache("settings:billing.currency")


@pytest.fixture(scope="module")
def billing() -> httpx.Client:
    with httpx.Client(base_url=BILLING, timeout=60, headers=ZH) as c:
        yield c


@pytest.fixture(scope="module")
def epay() -> httpx.Client:
    with httpx.Client(base_url=EPAY, timeout=60, verify=CA) as c:
        yield c


@pytest.fixture(scope="module")
def panel() -> httpx.Client:
    with httpx.Client(base_url=PANEL, timeout=30) as c:
        yield c


def login(billing: httpx.Client, user: str, password: str) -> dict[str, str]:
    r = billing.post("/api/v1/auth/login", json={"login": user, "password": password})
    assert r.status_code == 200, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


@pytest.fixture(scope="module")
def owner(billing: httpx.Client) -> dict[str, str]:
    return login(billing, os.getenv("OWNER_LOGIN", "owner"), os.getenv("OWNER_PASS", "ownerpass"))


def new_user(billing: httpx.Client) -> dict[str, str]:
    name = "e2e" + secrets.token_hex(4)
    r = billing.post("/api/v1/auth/register", json={"login": name, "password": "E2e-pass-" + name})
    assert r.status_code == 201, r.text
    return {"Authorization": f"Bearer {r.json()['access_token']}"}


def provider_by_slug(billing, owner, slug: str) -> dict[str, Any] | None:
    r = billing.get("/api/v1/admin/purchases/providers", headers=owner)
    assert r.status_code == 200, r.text
    return next((p for p in r.json() if p["slug"] == slug), None)


@pytest.fixture(scope="module", autouse=True)
def stack(cny_instance, billing, owner) -> None:
    """按生产环境的手动步骤准备数据；重复运行时复用已有记录。"""
    [script] = sql(
        "INSERT INTO lua_scripts (slug, name, kind, filename, is_active, actions) "
        "VALUES ('epay', '易支付', 'payment', $1, true, $2::jsonb) "
        "ON CONFLICT (slug) DO UPDATE SET filename = EXCLUDED.filename RETURNING id",
        EPAY_SCRIPT,
        json.dumps(["create", "callback", "check", "refund"]),
    )
    for slug, title in PROVIDERS:
        extra = {
            "gateway": EPAY,
            "version": "v1",
            "pid": "1001",
            "type": slug,
            "mode": "jump",
            "notify_url": f"{BILLING}/api/v1/plugin/epay/notify/{slug}",
        }
        body = {
            "extra": extra,
            "secrets": {"merchant_key": "mock-merchant-key"},
            "script_id": script["id"],
            "enabled": True,
        }
        prov = provider_by_slug(billing, owner, slug)
        if prov is None:
            body |= {"slug": slug, "title": title, "currency": "CNY", "currencies": ["CNY"]}
            r = billing.post("/api/v1/admin/purchases/providers", headers=owner, json=body)
        else:
            r = billing.patch(f"/api/v1/admin/purchases/providers/{prov['id']}", headers=owner, json=body)
        assert r.status_code in (200, 201), r.text

    r = billing.put(
        "/api/v1/plugin/subscription/admin/panel",
        headers=owner,
        json={"url": PANEL, "token": PANEL_TOKEN, "sub_base_url": BILLING},
    )
    assert r.status_code == 200, r.text

    sql(
        "INSERT INTO services (slug, name, price, currency, delivery, params, settings, duration, actions, is_active) "
        "VALUES ($1, '100G 月付', 39.90, 'CNY', 'panel', '{}', $2::jsonb, $3, $4::jsonb, true) "
        "ON CONFLICT (slug) DO NOTHING",
        SERVICE_SLUG,
        json.dumps(
            {
                "traffic_gb": 100,
                "traffic_reset": "MONTH_ROLLING",
                "device_limit": 3,
                "allow_auto_renew": True,
                "allow_early_renew": True,
            }
        ),
        30 * 24 * 3600,
        json.dumps(["create", "renew"]),
    )
    drop_cache("cache:catalog:*")


def service_id(billing: httpx.Client) -> int:
    items = billing.get("/api/v1/catalog/services").json()["items"]
    svc = next(s for s in items if s["slug"] == SERVICE_SLUG)
    assert svc["name"] == "100G 月付" and Decimal(str(svc["price"])) == Decimal("39.90") and svc["currency"] == "CNY"
    return svc["id"]


def go_form(billing: httpx.Client, pay_url: str) -> tuple[str, dict[str, str]]:
    """打开中转页，取出提交到网关的 POST 表单。"""
    r = billing.get(pay_url)
    assert r.status_code == 200, r.text
    action = html.unescape(re.search(r'<form[^>]+action="([^"]+)"', r.text).group(1))
    fields = {
        html.unescape(m.group(1)): html.unescape(m.group(2))
        for m in re.finditer(r'<input[^>]+name="([^"]+)"[^>]+value="([^"]*)"', r.text)
    }
    return action, fields


def buy(billing, epay, user, provider: str, **extra) -> dict[str, Any]:
    body = {"provider": provider, "target": "service", "service_id": service_id(billing), **extra}
    r = billing.post("/api/v1/user/purchases/create", headers=user, json=body)
    assert r.status_code == 201, r.text
    pay = r.json()
    assert pay["amount"] == "39.90" and pay["currency"] == "CNY"
    action, fields = go_form(billing, pay["payment_url"])
    assert action.startswith(EPAY)
    path = action[len(EPAY):]
    r = epay.post(path, data=fields)
    assert r.status_code == 200, r.text
    pay["out_trade_no"] = fields["out_trade_no"]
    return pay


def payment(billing, user, pay_id: int) -> dict[str, Any]:
    r = billing.get("/api/v1/user/purchases", headers=user, params={"limit": 100})
    assert r.status_code == 200, r.text
    return next(p for p in r.json()["items"] if p["id"] == pay_id)


def card(billing, user, usvc_id: int) -> dict[str, Any]:
    r = billing.get(f"/api/v1/plugin/subscription/me/subscriptions/{usvc_id}", headers=user)
    assert r.status_code == 200, r.text
    return r.json()


def panel_users(panel, usvc_id: int) -> list[dict[str, Any]]:
    users = panel.get("/mock/state").json()["users"]
    return [u for u in users if u["username"] == f"sb_{usvc_id}"]


def test_v1_jump_pay_provisions_subscription(billing, epay, panel):
    user = new_user(billing)
    pay = buy(billing, epay, user, "alipay", return_url="/profile")

    notify = epay.post(f"/mock/pay/{pay['out_trade_no']}").json()
    assert notify["status"] == 200 and notify["body"] == "success", notify

    wait_for(lambda: payment(billing, user, pay["id"])["status"] == "paid")
    sub = wait_for(lambda: (c := card(billing, user, pay["user_svc_id"]))["status"] == "active" and c)
    assert sub["traffic"]["limit_bytes"] == 100 * 1024**3
    assert sub["subscription_url"].startswith(BILLING) and "/sub/" in sub["subscription_url"]

    # 重复通知不会在面板上再建一个用户。
    again = epay.post(f"/mock/pay/{pay['out_trade_no']}").json()
    assert again["body"] == "success"
    assert len(panel_users(panel, pay["user_svc_id"])) == 1


@pytest.fixture(scope="module")
def wxpay_v2(billing, epay, owner) -> None:
    """把微信支付渠道切到 V2（RSA）统一下单，密钥取自模拟网关。"""
    keys = epay.get("/mock/keys").json()
    prov = provider_by_slug(billing, owner, "wxpay")
    extra = {**prov["extra"], "version": "v2", "mode": "api"}
    secrets_v2 = {
        "private_key": keys["merchant_private_key"],
        "platform_public_key": keys["platform_public_key"],
    }
    r = billing.patch(
        f"/api/v1/admin/purchases/providers/{prov['id']}",
        headers=owner,
        json={"extra": extra, "secrets": secrets_v2},
    )
    assert r.status_code == 200, r.text


def test_v2_api_pay_and_refund_disables_panel_user(billing, epay, panel, owner, wxpay_v2):
    user = new_user(billing)
    body = {"provider": "wxpay", "target": "service", "service_id": service_id(billing)}
    r = billing.post("/api/v1/user/purchases/create", headers=user, json=body)
    assert r.status_code == 201, r.text
    pay = r.json()
    trade_no = pay["payment_url"].rsplit("/", 1)[-1]
    order = next(o for o in epay.get("/mock/orders").json() if o["trade_no"] == trade_no)
    assert order["version"] == "v2" and order["money"] == "39.90" and order["type"] == "wxpay"

    notify = epay.post(f"/mock/pay/{order['out_trade_no']}").json()
    assert notify["body"] == "success", notify
    wait_for(lambda: card(billing, user, pay["user_svc_id"])["status"] == "active")
    assert panel_users(panel, pay["user_svc_id"])[0]["status"] == "ACTIVE"

    r = billing.post(f"/api/v1/admin/purchases/{pay['id']}/refund", headers=owner)
    assert r.status_code == 200, r.text
    assert r.json()["status"] == "refunded"
    assert epay.get(f"/mock/orders/{order['out_trade_no']}").json()["status"] == 2
    assert panel_users(panel, pay["user_svc_id"])[0]["status"] == "DISABLED"


def test_forged_notify_rejected_alerted_and_traceable(billing, epay, owner):
    user = new_user(billing)
    pay = buy(billing, epay, user, "alipay")

    forged = epay.post(f"/mock/pay/{pay['out_trade_no']}", params={"forge": 1}).json()
    assert forged["status"] == 401 and forged["body"] == "fail", forged
    assert payment(billing, user, pay["id"])["status"] == "pending"

    status = billing.get("/api/v1/system/alerts", headers=owner).json()
    alert = next(a for a in status["alerts"] if a["kind"] == "epay.signature")
    assert alert["title"] == "支付通知验证失败"

    trace_id = forged["trace"]
    assert trace_id
    lines = billing.get(f"/api/v1/system/traces/{trace_id}", headers=owner).json()["lines"]
    text = "\n".join(lines)
    assert "epay notify provider=alipay" in text and "rejected: 401" in text
    assert "sign=" not in text or "sign=***" in text


def test_tampered_amount_with_valid_signature_rejected(billing, epay):
    """签名正确但金额小于订单的通知不能让订单入账。"""
    user = new_user(billing)
    pay = buy(billing, epay, user, "alipay")
    res = epay.post(f"/mock/pay/{pay['out_trade_no']}", params={"money": "0.01"}).json()
    assert res["body"] != "success", res
    assert payment(billing, user, pay["id"])["status"] != "paid"


def run_job(billing, owner, name: str) -> None:
    r = billing.post(f"/api/v1/system/jobs/{name}/run", headers=owner)
    assert r.status_code == 200, r.text


def paid_subscription(billing, epay, user) -> dict[str, Any]:
    pay = buy(billing, epay, user, "alipay")
    assert epay.post(f"/mock/pay/{pay['out_trade_no']}").json()["body"] == "success"
    wait_for(lambda: card(billing, user, pay["user_svc_id"])["status"] == "active")
    return pay


def renew(billing, epay, user, usvc_id: int) -> None:
    body = {"provider": "alipay", "target": "renew", "user_svc_id": usvc_id}
    r = billing.post("/api/v1/user/purchases/create", headers=user, json=body)
    assert r.status_code == 201, r.text
    pay = r.json()
    assert pay["amount"] == "39.90"
    action, fields = go_form(billing, pay["payment_url"])
    assert epay.post(action[len(EPAY):], data=fields).status_code == 200
    assert epay.post(f"/mock/pay/{fields['out_trade_no']}").json()["body"] == "success"
    wait_for(lambda: payment(billing, user, pay["id"])["status"] == "paid")


def test_renew_expire_renew_keeps_single_panel_user(billing, epay, panel):
    user = new_user(billing)
    pay = paid_subscription(billing, epay, user)
    usvc_id = pay["user_svc_id"]
    first = card(billing, user, usvc_id)["expires_at"]

    renew(billing, epay, user, usvc_id)
    after = wait_for(lambda: (c := card(billing, user, usvc_id))["expires_at"] != first and c)
    [pu] = panel_users(panel, usvc_id)
    assert pu["expireAt"][:16] == after["expires_at"][:16]

    sql("UPDATE user_services SET expires_at = NOW() - interval '1 minute' WHERE id = $1", usvc_id)
    sql("UPDATE scheduled_tasks SET run_at = NOW() WHERE dedup_key = $1", f"svc:{usvc_id}")
    wait_for(lambda: card(billing, user, usvc_id)["status"] == "expired", timeout=120)
    assert panel_users(panel, usvc_id)[0]["status"] == "DISABLED"

    renew(billing, epay, user, usvc_id)
    wait_for(lambda: card(billing, user, usvc_id)["status"] == "active")
    [pu] = panel_users(panel, usvc_id)
    assert pu["status"] == "ACTIVE"


def test_panel_changes_flow_back_to_card(billing, epay, panel, owner):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    [pu] = panel_users(panel, usvc_id)
    panel.patch(f"/mock/users/{pu['id']}", json={"usedTrafficBytes": 5 * 1024**3, "hwidDeviceLimit": 5})
    run_job(billing, owner, "subscription.sync")
    sub = card(billing, user, usvc_id)
    assert sub["traffic"]["used_bytes"] == 5 * 1024**3
    assert sub["device_limit"] == 5


def test_subscription_proxy_and_link_reset(billing, epay, panel):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    url = card(billing, user, usvc_id)["subscription_url"]
    path = url[len(BILLING):]

    r = billing.get(path, headers={"x-hwid": "dev-1"})
    assert r.status_code == 200 and r.text
    lowered = {k.lower() for k in r.headers}
    assert "subscription-userinfo" in lowered
    assert "support-url" not in lowered and "x-powered-by" not in lowered
    assert "remnawave" not in r.text.lower() and "panel" not in str(r.headers).lower()
    assert r.headers["cache-control"] == "no-store"

    r = billing.post(f"/api/v1/plugin/subscription/me/subscriptions/{usvc_id}/reset-link", headers=user)
    assert r.status_code == 200, r.text
    new_url = card(billing, user, usvc_id)["subscription_url"]
    assert new_url != url
    assert billing.get(path).status_code == 404
    assert billing.get(new_url[len(BILLING):]).status_code == 200
    assert len(panel_users(panel, usvc_id)) == 1


def test_other_user_cannot_see_subscription(billing, epay):
    owner_of = new_user(billing)
    usvc_id = paid_subscription(billing, epay, owner_of)["user_svc_id"]
    stranger = new_user(billing)
    r = billing.get(f"/api/v1/plugin/subscription/me/subscriptions/{usvc_id}", headers=stranger)
    assert r.status_code == 404
    assert r.json()["detail"] == "订阅不存在"


def me_id(billing, user) -> int:
    return billing.get("/api/v1/user/me", headers=user).json()["id"]


def test_blocked_and_deleted_accounts_lose_access(billing, epay, panel, owner):
    blocked = new_user(billing)
    blocked_svc = paid_subscription(billing, epay, blocked)["user_svc_id"]
    blocked_id = me_id(billing, blocked)
    r = billing.patch(f"/api/v1/admin/users/{blocked_id}", headers=owner, json={"is_active": False})
    assert r.status_code == 200, r.text

    gone = new_user(billing)
    gone_svc = paid_subscription(billing, epay, gone)["user_svc_id"]
    [pu] = panel_users(panel, gone_svc)
    # 把面板用户改成“旧”用户：同步不处理刚创建的用户。
    panel.patch(f"/mock/users/{pu['id']}", json={"createdAt": "2026-01-01T00:00:00.000Z"})
    r = billing.delete(f"/api/v1/admin/users/{me_id(billing, gone)}", headers=owner)
    assert r.status_code == 204, r.text

    run_job(billing, owner, "subscription.sync")
    assert panel_users(panel, blocked_svc)[0]["status"] == "DISABLED"
    assert panel_users(panel, gone_svc) == []

    r = billing.patch(f"/api/v1/admin/users/{blocked_id}", headers=owner, json={"is_active": True})
    assert r.status_code == 200, r.text
    run_job(billing, owner, "subscription.sync")
    assert panel_users(panel, blocked_svc)[0]["status"] == "ACTIVE"


DEFAULT_PROFILE = "11111111-1111-1111-1111-111111111111"


@pytest.fixture
def immediate_routing(billing, owner, panel):
    r = billing.put(
        "/api/v1/plugin/subscription/admin/routing",
        headers=owner,
        json={"enabled": True, "apply_minutes": 0, "profiles": [DEFAULT_PROFILE]},
    )
    assert r.status_code == 200, r.text
    yield
    panel.put("/mock/reject-tags", json=[])


def routing(billing, user, usvc_id: int) -> dict[str, Any]:
    r = billing.get(f"/api/v1/plugin/subscription/me/subscriptions/{usvc_id}/routing", headers=user)
    assert r.status_code == 200, r.text
    return r.json()


def put_routing(billing, user, usvc_id: int, outbound: str | None, rules: list[str]) -> httpx.Response:
    return billing.put(
        f"/api/v1/plugin/subscription/me/subscriptions/{usvc_id}/routing",
        headers=user,
        json={"outbound": outbound, "rules": rules},
    )


def profile_config(panel) -> dict[str, Any]:
    state = panel.get("/mock/state").json()
    return next(p for p in state["profiles"] if p["uuid"] == DEFAULT_PROFILE)["config"]


def test_routing_validation_messages_are_chinese(billing, epay, immediate_routing):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    cases = [
        ("socks5://10.0.0.1:1080", ["example.com"]),
        ("1.1.1.1:1080", ["geoip:private"]),
        ("1.1.1.1:1080", [f"r{i}.example.com" for i in range(31)]),
        ("ftp://1.1.1.1", ["example.com"]),
    ]
    for outbound, rules in cases:
        r = put_routing(billing, user, usvc_id, outbound, rules)
        assert r.status_code == 422, (outbound, r.text)
        msg = r.json()["detail"][0]["msg"]
        assert re.search(r"[一-鿿]", msg), msg
        assert not re.search(r"[А-Яа-я]", msg), msg
    assert routing(billing, user, usvc_id)["status"] == "none"


def test_routing_applies_and_isolates_rejected_route(billing, epay, panel, immediate_routing):
    good_user, bad_user = new_user(billing), new_user(billing)
    good = paid_subscription(billing, epay, good_user)["user_svc_id"]
    bad = paid_subscription(billing, epay, bad_user)["user_svc_id"]
    panel.put("/mock/reject-tags", json=[f"sb_u{bad}"])

    rules = ["geosite:google", "example.com", "8.8.8.0/24"]
    r = put_routing(billing, good_user, good, "socks5://user:pass@1.1.1.1:1080", rules)
    assert r.status_code == 200, r.text
    r = put_routing(billing, bad_user, bad, "ss://YWVzLTI1Ni1nY206cGFzcw@1.0.0.1:8388", ["example.org"])
    assert r.status_code == 200, r.text

    wait_for(lambda: routing(billing, good_user, good)["status"] == "applied")
    bad_view = wait_for(lambda: (v := routing(billing, bad_user, bad))["status"] == "error" and v)
    assert bad_view["error"] and re.search(r"[一-鿿]", bad_view["error"])
    assert "sb_u" not in bad_view["error"]

    cfg = profile_config(panel)
    tags = [o["tag"] for o in cfg["outbounds"]]
    assert tags[:2] == ["DIRECT", "BLOCK"] and f"sb_u{good}" in tags and f"sb_u{bad}" not in tags
    assert tags.count(f"sb_u{good}") == 1
    ours = [x for x in cfg["routing"]["rules"] if x.get("outboundTag") == f"sb_u{good}"]
    assert {tuple(x.get("domain") or x.get("ip")) for x in ours} == {
        ("geosite:google", "domain:example.com"),
        ("8.8.8.0/24",),
    }
    assert {"type": "field", "ip": ["geoip:private"], "outboundTag": "BLOCK"} in cfg["routing"]["rules"]
    panel_id = panel_users(panel, good)[0]["id"]
    assert all(x["user"] == [str(panel_id)] for x in ours)

    # 删除路由后配置里不再有它，手工添加的条目保留。
    r = billing.delete(f"/api/v1/plugin/subscription/me/subscriptions/{good}/routing", headers=good_user)
    assert r.status_code in (200, 204), r.text
    wait_for(lambda: f"sb_u{good}" not in [o["tag"] for o in profile_config(panel)["outbounds"]])
    cfg = profile_config(panel)
    assert [o["tag"] for o in cfg["outbounds"]][:2] == ["DIRECT", "BLOCK"]
    assert not any(x.get("outboundTag") == f"sb_u{good}" for x in cfg["routing"]["rules"])
    assert {"type": "field", "ip": ["geoip:private"], "outboundTag": "BLOCK"} in cfg["routing"]["rules"]


def test_new_complaint_raises_alert_once(billing, epay, owner, wxpay_v2):
    row = epay.post("/mock/complaints", json={"out_trade_no": "P1R" + secrets.token_hex(4), "title": "付款后没有收到"}).json()
    run_job(billing, owner, "epay.complaints")
    run_job(billing, owner, "epay.complaints")
    status = billing.get("/api/v1/system/alerts", headers=owner).json()
    alerts = [
        a for a in status["alerts"]
        if a["kind"] == "epay.complaint" and row["out_trade_no"] in a["message"]
    ]
    assert len(alerts) == 1, status["alerts"]
    comp = next(c for c in status["components"] if c["component"] == "epay.complaints")
    assert comp["ok"]
