"""易支付 + Remnawave 的端到端流程：billing、luaworker、模拟网关与模拟面板一起运行。

需要 examples/plugins 里的 epay 与 remnawave 装进 data/plugins，模拟服务见
deploy/test/docker-compose.yml。没有设置 ``E2E_EPAY_URL`` 时跳过。

所需数据（两个 Lua 脚本、两个支付渠道、100G 套餐、插件设置）由本模块的 ``stack``
夹具自己创建，和生产环境的手动步骤一致（见 examples/plugins/remnawave/README.md）。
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
VPN_SCRIPT = os.getenv("E2E_VPN_SCRIPT", "examples/services/remnawave_vpn.lua")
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
SQUAD = "22222222-2222-2222-2222-222222222222"
EXTERNAL_SQUAD = "33333333-3333-3333-3333-333333333333"
RW = "/api/v1/plugin/remnawave"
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
    drop_cache("settings:billing.currency", "settings:miss:billing.currency")
    yield
    if rows:
        sql("UPDATE settings SET value = $1 WHERE key = 'billing.currency'", rows[0]["value"])
    else:
        sql("DELETE FROM settings WHERE key = 'billing.currency'")
    drop_cache("settings:billing.currency", "settings:miss:billing.currency")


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
    r = billing.post(
        "/api/v1/auth/register",
        json={"login": name, "email": f"{name}@test.io", "password": "E2e-pass-" + name},
    )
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
            "notify_url": f"{BILLING}/api/v1/callback/payment/{slug}",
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

    [vpn] = sql(
        "INSERT INTO lua_scripts (slug, name, kind, filename, is_active, actions, settings) "
        "VALUES ('remnawave_vpn', 'Remnawave', 'service', $1, true, $2::jsonb, $3::jsonb) "
        "ON CONFLICT (slug) DO UPDATE SET filename = EXCLUDED.filename, settings = EXCLUDED.settings RETURNING id",
        VPN_SCRIPT,
        json.dumps(["create", "renew", "upgrade", "stop", "start", "freeze", "unfreeze", "delete"]),
        json.dumps({"panel_url": PANEL, "panel_token": PANEL_TOKEN}),
    )
    sql(
        "INSERT INTO services (slug, name, price, currency, delivery, lua_script_id, params, settings, duration, "
        "is_active) VALUES ($1, '100G 月付', 39.90, 'CNY', 'lua', $2, '{}', $3::jsonb, $4, true) "
        "ON CONFLICT (slug) DO NOTHING",
        SERVICE_SLUG,
        vpn["id"],
        json.dumps(
            {
                "traffic_gb": 100,
                "reset_strategy": "MONTH_ROLLING",
                "device_limit": 3,
                "internal_squads": ["Default-Squad"],
                "external_squad": "Default-Template",
                "allow_auto_renew": True,
                "allow_early_renew": True,
                "custom_actions": [
                    {"key": "custom.reset_subscription", "label": "Сбросить подписку", "variant": "danger",
                     "allowed_statuses": ["active"], "confirm_text": "Старая ссылка перестанет работать"},
                ],
            }
        ),
        30 * 24 * 3600,
    )
    drop_cache("cache:catalog:*")

    r = billing.patch(
        "/api/v1/admin/plugins/remnawave/settings",
        headers=owner,
        json={"settings": {"geosite_url": f"{PANEL}/mock/geosite.dat"}},
    )
    assert r.status_code == 200, r.text
    drop_cache("plugin:remnawave:*")


def service_id(billing: httpx.Client) -> int:
    r = billing.get(f"/api/v1/catalog/services/by-slug/{SERVICE_SLUG}")
    assert r.status_code == 200, r.text
    svc = r.json()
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


def wait_operation(billing: httpx.Client, hdr: dict[str, str], path: str) -> dict[str, Any]:
    """等后台操作结束，返回最终状态。"""

    def done() -> dict[str, Any] | None:
        r = billing.get(path, headers=hdr)
        assert r.status_code == 200, r.text
        op = r.json()
        return op if op["status"] in ("succeeded", "failed", "cancelled", "review") else None

    return wait_for(done, timeout=30.0, step=0.3)


def create_payment(billing: httpx.Client, user: dict[str, str], body: dict[str, Any]) -> dict[str, Any]:
    """下单是异步的：先拿到 pending 账单，再等后台操作把支付链接写进来。"""
    r = billing.post("/api/v1/user/purchases/create", headers=user, json=body)
    assert r.status_code == 201, r.text
    pay_id = r.json()["id"]

    def ready() -> dict[str, Any] | None:
        r = billing.get(f"/api/v1/user/purchases/{pay_id}", headers=user)
        assert r.status_code == 200, r.text
        pay = r.json()
        assert pay["status"] == "pending", pay
        return pay if pay["payment_url"] else None

    return wait_for(ready, timeout=30.0, step=0.3)


def buy(billing, epay, user, provider: str, **extra) -> dict[str, Any]:
    body = {"provider": provider, "target": "service", "service_id": service_id(billing), **extra}
    pay = create_payment(billing, user, body)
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


def order(billing, user, usvc_id: int) -> dict[str, Any]:
    r = billing.get(f"/api/v1/user/services/{usvc_id}", headers=user)
    assert r.status_code == 200, r.text
    return r.json()


def usage(billing, user, usvc_id: int) -> dict[str, Any]:
    drop_cache(f"plugin:remnawave:usage:{usvc_id}")
    r = billing.get(f"{RW}/me/subscriptions/{usvc_id}/usage", headers=user)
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
    sub = wait_for(lambda: (o := order(billing, user, pay["user_svc_id"]))["status"] == "active" and o)
    [pu] = panel_users(panel, pay["user_svc_id"])
    assert sub["public_data"]["subscription_url"] == f"{PANEL}/api/sub/{pu['shortUuid']}"
    assert sub["public_data"]["traffic_limit_gb"] == 100
    assert pu["trafficLimitBytes"] == 100 * 1024**3 and pu["trafficLimitStrategy"] == "MONTH_ROLLING"
    assert pu["hwidDeviceLimit"] == 3 and pu["activeInternalSquads"] == [SQUAD]
    assert pu["externalSquadUuid"] == EXTERNAL_SQUAD
    assert "private_data" not in sub or "id" not in (sub["private_data"] or {})

    u = usage(billing, user, pay["user_svc_id"])
    assert u["limit_bytes"] == 100 * 1024**3 and u["used_bytes"] == 0 and u["device_limit"] == 3
    r = billing.get(f"{RW}/me/subscriptions", headers=user)
    assert r.json() == [pay["user_svc_id"]]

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
    pay = create_payment(billing, user, body)
    trade_no = pay["payment_url"].rsplit("/", 1)[-1]
    order_ = next(o for o in epay.get("/mock/orders").json() if o["trade_no"] == trade_no)
    assert order_["version"] == "v2" and order_["money"] == "39.90" and order_["type"] == "wxpay"

    notify = epay.post(f"/mock/pay/{order_['out_trade_no']}").json()
    assert notify["body"] == "success", notify
    wait_for(lambda: order(billing, user, pay["user_svc_id"])["status"] == "active")
    assert panel_users(panel, pay["user_svc_id"])[0]["status"] == "ACTIVE"

    r = billing.post(f"/api/v1/admin/purchases/{pay['id']}/refund", headers=owner)
    assert r.status_code == 202, r.text
    op = wait_operation(billing, owner, f"/api/v1/admin/operations/jobs/{r.json()['id']}")
    assert op["status"] == "succeeded", op
    assert payment(billing, user, pay["id"])["status"] == "refunded"
    assert epay.get(f"/mock/orders/{order_['out_trade_no']}").json()["status"] == 2
    wait_for(lambda: panel_users(panel, pay["user_svc_id"])[0]["status"] == "DISABLED")


def test_forged_notify_rejected_and_traceable(billing, epay, owner):
    user = new_user(billing)
    pay = buy(billing, epay, user, "alipay")

    forged = epay.post(f"/mock/pay/{pay['out_trade_no']}", params={"forge": 1}).json()
    assert forged["status"] == 401 and forged["body"] != "success", forged
    assert payment(billing, user, pay["id"])["status"] == "pending"

    trace_id = forged["trace"]
    assert trace_id
    lines = billing.get(f"/api/v1/system/traces/{trace_id}", headers=owner).json()["lines"]
    text = "\n".join(lines)
    assert "payment callback provider=alipay rejected by the script: bad_signature" in text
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
    wait_for(lambda: order(billing, user, pay["user_svc_id"])["status"] == "active")
    return pay


def renew(billing, epay, user, usvc_id: int) -> None:
    body = {"provider": "alipay", "target": "renew", "user_svc_id": usvc_id}
    pay = create_payment(billing, user, body)
    assert pay["amount"] == "39.90"
    action, fields = go_form(billing, pay["payment_url"])
    assert epay.post(action[len(EPAY):], data=fields).status_code == 200
    assert epay.post(f"/mock/pay/{fields['out_trade_no']}").json()["body"] == "success"
    wait_for(lambda: payment(billing, user, pay["id"])["status"] == "paid")


def test_renew_expire_renew_keeps_single_panel_user(billing, epay, panel):
    user = new_user(billing)
    pay = paid_subscription(billing, epay, user)
    usvc_id = pay["user_svc_id"]
    first = order(billing, user, usvc_id)["expires_at"]

    renew(billing, epay, user, usvc_id)
    after = wait_for(lambda: (o := order(billing, user, usvc_id))["expires_at"] != first and o)
    wait_for(lambda: panel_users(panel, usvc_id)[0]["expireAt"][:16] == after["expires_at"][:16])

    sql("UPDATE user_services SET expires_at = NOW() - interval '1 minute' WHERE id = $1", usvc_id)
    sql("UPDATE scheduled_tasks SET run_at = NOW() WHERE dedup_key = $1", f"svc:{usvc_id}")
    wait_for(lambda: order(billing, user, usvc_id)["status"] == "expired", timeout=120)
    assert panel_users(panel, usvc_id)[0]["status"] == "DISABLED"

    renew(billing, epay, user, usvc_id)
    wait_for(lambda: order(billing, user, usvc_id)["status"] == "active")
    wait_for(lambda: panel_users(panel, usvc_id)[0]["status"] == "ACTIVE")
    assert len(panel_users(panel, usvc_id)) == 1


def test_usage_is_read_from_panel(billing, epay, panel):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    [pu] = panel_users(panel, usvc_id)
    panel.patch(f"/mock/users/{pu['id']}", json={"usedTrafficBytes": 5 * 1024**3, "hwidDeviceLimit": 5})
    u = usage(billing, user, usvc_id)
    assert u["used_bytes"] == 5 * 1024**3 and u["device_limit"] == 5


def test_reset_subscription_custom_action(billing, epay, panel):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    before = order(billing, user, usvc_id)
    assert any(a["key"] == "custom.reset_subscription" for a in before["custom_actions"])
    old_short, pid = (lambda u: (u["shortUuid"], u["id"]))(panel_users(panel, usvc_id)[0])
    panel.put(f"/mock/users/{pid}/devices", json=[{"hwid": "h1", "platform": "iOS"}])
    panel.put(f"/mock/users/{pid}/connections", json=["203.0.113.5"])
    base = f"{RW}/me/subscriptions/{usvc_id}"

    r = billing.post(f"/api/v1/user/services/{usvc_id}/action", headers=user, json={"action": "custom.reset_subscription"})
    assert r.status_code == 202, r.text
    op = wait_operation(billing, user, f"/api/v1/user/operations/{r.json()['id']}")
    assert op["status"] == "succeeded", op
    after = wait_for(
        lambda: (o := order(billing, user, usvc_id))["public_data"]["subscription_url"]
        != before["public_data"]["subscription_url"] and o
    )
    [pu] = panel_users(panel, usvc_id)
    assert pu["shortUuid"] != old_short and after["public_data"]["subscription_url"].endswith(pu["shortUuid"])
    assert billing.get(f"{base}/devices", headers=user).json()["devices"] == []
    assert billing.get(f"{base}/connections", headers=user).json()["nodes"] == []


def test_other_user_cannot_see_subscription(billing, epay):
    owner_of = new_user(billing)
    usvc_id = paid_subscription(billing, epay, owner_of)["user_svc_id"]
    stranger = new_user(billing)
    for path in ("usage", "rules", "devices"):
        r = billing.get(f"{RW}/me/subscriptions/{usvc_id}/{path}", headers=stranger)
        assert r.status_code == 404, (path, r.text)
        assert r.json()["detail"] == "订阅不存在"
    assert billing.get(f"{RW}/me/subscriptions", headers=stranger).json() == []


def me_id(billing, user) -> int:
    return billing.get("/api/v1/user/me", headers=user).json()["id"]


def test_banned_account_is_disabled_on_panel(billing, epay, panel, owner):
    blocked = new_user(billing)
    blocked_svc = paid_subscription(billing, epay, blocked)["user_svc_id"]
    blocked_id = me_id(billing, blocked)
    r = billing.patch(f"/api/v1/admin/users/{blocked_id}", headers=owner, json={"is_active": False})
    assert r.status_code == 200, r.text

    run_job(billing, owner, "remnawave.ban")
    assert panel_users(panel, blocked_svc)[0]["status"] == "DISABLED"

    r = billing.patch(f"/api/v1/admin/users/{blocked_id}", headers=owner, json={"is_active": True})
    assert r.status_code == 200, r.text
    run_job(billing, owner, "remnawave.ban")
    assert panel_users(panel, blocked_svc)[0]["status"] == "ACTIVE"


def test_devices_and_connections(billing, epay, panel):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    pid = panel_users(panel, usvc_id)[0]["id"]
    panel.put(f"/mock/users/{pid}/devices", json=[{"hwid": "h1", "platform": "iOS"}, {"hwid": "h/2", "platform": "Android"}])
    panel.put(f"/mock/users/{pid}/connections", json=["203.0.113.5", "198.51.100.7"])
    base = f"{RW}/me/subscriptions/{usvc_id}"

    devices = billing.get(f"{base}/devices", headers=user).json()["devices"]
    assert [d["hwid"] for d in devices] == ["h1", "h/2"] and devices[0]["platform"] == "iOS"
    r = billing.delete(f"{base}/devices/h%2F2", headers=user)
    assert r.status_code == 200, r.text
    assert [d["hwid"] for d in r.json()["devices"]] == ["h1"]
    r = billing.delete(f"{base}/devices", headers=user)
    assert r.json()["devices"] == []

    conns = billing.get(f"{base}/connections", headers=user).json()["nodes"]
    assert conns[0]["name"] == "HK-1" and [i["ip"] for i in conns[0]["ips"]] == ["203.0.113.5", "198.51.100.7"]
    r = billing.post(f"{base}/connections/drop", headers=user)
    assert r.status_code == 200, r.text
    assert billing.get(f"{base}/connections", headers=user).json()["nodes"] == []


def rules(billing, user, usvc_id: int) -> dict[str, Any]:
    r = billing.get(f"{RW}/me/subscriptions/{usvc_id}/rules", headers=user)
    assert r.status_code == 200, r.text
    return r.json()


def put_rules(billing, user, usvc_id: int, outbound: str | None, conditions: list[str]) -> httpx.Response:
    return billing.put(
        f"{RW}/me/subscriptions/{usvc_id}/rules", headers=user, json={"outbound": outbound, "conditions": conditions}
    )


def snippets(panel) -> dict[str, list[dict[str, Any]]]:
    return panel.get("/mock/state").json()["snippets"]


def test_rule_validation_messages_are_chinese(billing, epay):
    user = new_user(billing)
    usvc_id = paid_subscription(billing, epay, user)["user_svc_id"]
    cases = [
        ("socks5://10.0.0.1:1080", ["example.com"]),
        ("1.1.1.1:1080", ["geoip:us"]),
        ("1.1.1.1:1080", ["geosite:nonexistent"]),
        ("1.1.1.1:1080", ["ext:missing.dat:x"]),
        ("1.1.1.1:1080", ["example.com", "regexp:.*"]),
        ("ftp://1.1.1.1", ["example.com"]),
    ]
    for outbound, items in cases:
        r = put_rules(billing, user, usvc_id, outbound, items)
        assert r.status_code == 422, (outbound, r.text)
        msg = r.json()["detail"][0]["msg"]
        assert re.search(r"[一-鿿]", msg), msg
        assert not re.search(r"[А-Яа-я]", msg), msg
    assert rules(billing, user, usvc_id)["status"] == "none"

    opts = billing.get(f"{RW}/me/rules/options", headers=user).json()
    assert "google" in opts["geosite"] and "geoip" not in opts
    # IP 类的外部文件不进联想。
    assert opts["ext"] == {"extra.dat": ["streaming"]}


def test_rules_are_written_to_snippets(billing, epay, panel, owner):
    good_user, bad_user = new_user(billing), new_user(billing)
    good = paid_subscription(billing, epay, good_user)["user_svc_id"]
    bad = paid_subscription(billing, epay, bad_user)["user_svc_id"]

    conditions = ["geosite:openai", "example.com", "8.8.8.0/24", "ext:extra.dat:streaming"]
    r = put_rules(billing, good_user, good, "socks5://user:pass@1.1.1.1:1080", conditions)
    assert r.status_code == 200, r.text
    # 主人能拿回节点原文在原配置上修改，管理员视图里没有。
    assert r.json()["conditions"] == conditions
    assert r.json()["outbound_raw"] == "socks5://user:pass@1.1.1.1:1080"
    assert rules(billing, good_user, good)["outbound_raw"] == "socks5://user:pass@1.1.1.1:1080"
    admin_view = billing.get(f"{RW}/admin/subscriptions/{good}", headers=owner).json()
    assert "outbound_raw" not in admin_view["rules"]
    # 其它协议的代理只保存不生效，只改它们时不用重新写入。
    revision = sql("SELECT revision FROM plugin_remnawave.routes WHERE usvc_id = $1", good)[0]["revision"]
    r = billing.put(
        f"{RW}/me/subscriptions/{good}/rules",
        json={"drafts": {"shadowsocks": "ss://YWVzLTI1Ni1nY206cGFzcw@1.0.0.1:8388"}, "conditions": conditions},
        headers=good_user,
    )
    assert r.status_code == 200, r.text
    assert r.json()["outbound_raw"] == "socks5://user:pass@1.1.1.1:1080"
    assert r.json()["outbound_drafts"] == {"shadowsocks": "ss://YWVzLTI1Ni1nY206cGFzcw@1.0.0.1:8388"}
    assert sql("SELECT revision FROM plugin_remnawave.routes WHERE usvc_id = $1", good)[0]["revision"] == revision
    r = put_rules(billing, bad_user, bad, "ss://YWVzLTI1Ni1nY206cGFzcw@1.0.0.1:8388", ["example.org"])
    assert r.status_code == 200, r.text
    # 等保存触发的写入结束，否则下面的手动写入可能被正在执行的那次跳过。
    wait_for(lambda: rules(billing, bad_user, bad)["status"] == "applied")
    # 保存后 geo 数据变了：写入时重新校验，这条记录标为错误，不影响其他用户。
    sql(
        "UPDATE plugin_remnawave.routes SET conditions = $1::jsonb, revision = revision + 1, status = 'pending' "
        "WHERE usvc_id = $2",
        json.dumps(["geosite:removed"]),
        bad,
    )
    r = billing.post(f"{RW}/admin/routes/apply", headers=owner)
    assert r.status_code == 200, r.text

    wait_for(lambda: rules(billing, good_user, good)["status"] == "applied")
    bad_view = wait_for(lambda: (v := rules(billing, bad_user, bad))["status"] == "error" and v)
    assert bad_view["error"] and re.search(r"[一-鿿]", bad_view["error"])
    summary = billing.get(f"{RW}/admin/status", headers=owner).json()["routes"]
    assert bad in [f["usvc_id"] for f in summary["failed"]] and summary["ok"] is False
    assert summary["outbounds"] >= 1 and summary["rules"] >= summary["outbounds"]

    snip = snippets(panel)
    outs = snip["Out Users"]
    assert outs[0] == {"tag": "WARP", "protocol": "wireguard"}
    [ob] = [o for o in outs if o["tag"] == f"sb_{good}"]
    written = billing.get(f"{RW}/admin/subscriptions/{good}", headers=owner).json()["written"]
    assert written["outbound"] == ob and written["out_snippet"] == "Out Users"
    assert written["rules"] and all(r["outboundTag"] == f"sb_{good}" for r in written["rules"])
    entries = billing.get(f"{RW}/admin/snippets", headers=owner).json()
    assert ob in entries["outbounds"]["Out Users"]
    assert all(r["outboundTag"].startswith("sb_") for r in entries["rules"]["Routing Users"])
    assert ob["settings"] == {"address": "1.1.1.1", "port": 1080, "user": "user", "pass": "pass"}
    assert not any(o["tag"] == f"sb_{bad}" for o in outs)
    pid = str(panel_users(panel, good)[0]["id"])
    # 手写规则始终在插件规则前面。
    assert snip["Routing Users"][0] == {"domain": ["geosite:netflix"], "outboundTag": "WARP"}
    ours = [x for x in snip["Routing Users"] if x.get("outboundTag") == f"sb_{good}"]
    assert ours == [
        {"ruleTag": f"sb_{good}_d", "user": [pid], "outboundTag": f"sb_{good}",
         "domain": ["geosite:openai", "domain:example.com", "ext:extra.dat:streaming"]},
        {"ruleTag": f"sb_{good}_i", "user": [pid], "outboundTag": f"sb_{good}", "ip": ["8.8.8.0/24"]},
    ]
    assert panel.get("/mock/state").json()["counter"]["snippet_syncs"] > 0

    # 删除后片段里不再有它，手写条目保留；片段永远不为空。
    r = billing.delete(f"{RW}/me/subscriptions/{good}/rules", headers=good_user)
    assert r.status_code == 200, r.text
    wait_for(lambda: not any(o["tag"] == f"sb_{good}" for o in snippets(panel)["Out Users"]))
    snip = snippets(panel)
    assert snip["Out Users"][0]["tag"] == "WARP"
    assert snip["Routing Users"][0]["outboundTag"] == "WARP" and not any(x.get("outboundTag") == f"sb_{good}" for x in snip["Routing Users"])


def test_health_check_reports_offline_nodes(billing, panel, owner):
    panel.put("/mock/nodes/n2", json={"isConnected": False, "lastStatusMessage": "timeout"})
    try:
        r = billing.post(f"{RW}/admin/status/check", headers=owner)
        assert r.status_code == 200, r.text
        status = r.json()
        problems = {c["component"]: c for c in status["problems"]}
        assert set(problems) == {"nodes"} and "JP-1" in problems["nodes"]["message"]
        assert any(a["kind"] == "nodes" and "JP-1" in a["message"] for a in status["alerts"])
    finally:
        panel.put("/mock/nodes/n2", json={"isConnected": True, "lastStatusMessage": None})


def test_new_complaint_is_recorded_once(billing, epay, owner, wxpay_v2):
    row = epay.post("/mock/complaints", json={"out_trade_no": "P1R" + secrets.token_hex(4), "title": "付款后没有收到"}).json()
    run_job(billing, owner, "epay.complaints")
    run_job(billing, owner, "epay.complaints")
    stored = sql("SELECT complaint_id FROM plugin_epay.complaints WHERE out_trade_no = $1", row["out_trade_no"])
    assert len(stored) == 1
