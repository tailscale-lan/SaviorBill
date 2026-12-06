import base64
import json
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import httpx
import pytest
from subscription import client as client_mod
from subscription import issuer as issuer_mod
from subscription.client import PanelAuthError, RemnawaveClient, token_expires_at
from subscription.config import PanelConfig
from subscription.routers.public import next_reset_at

from enums import ServiceAction, UsvcStatus

pytestmark = pytest.mark.unit


class FakePanel:
    """Remnawave 3.4 用户与订阅 API 的最小模型。"""

    def __init__(self):
        self.users: dict[int, dict] = {}
        self.calls: list[tuple[str, str]] = []
        self.next_id = 1
        self.fail_patch = False

    def _err(self, status, code, message="err"):
        return httpx.Response(status, json={"message": message, "errorCode": code})

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        self.calls.append((method, path))
        if request.headers.get("authorization") != "Bearer good" and not path.startswith("/api/sub/"):
            return httpx.Response(401, json={"message": "Unauthorized"})
        body = json.loads(request.content) if request.content else {}
        if path == "/api/users" and method == "POST":
            if any(u["username"] == body["username"] for u in self.users.values()):
                return self._err(400, "A019", "User username already exists")
            uid = self.next_id
            self.next_id += 1
            user = {
                "id": uid, "shortUuid": f"short{uid}", "userTraffic": {"usedTrafficBytes": 0},
                "lastTrafficResetAt": None, **body,
            }
            self.users[uid] = user
            return httpx.Response(201, json={"response": user})
        if path == "/api/users" and method == "PATCH":
            if self.fail_patch:
                return httpx.Response(500, json={"message": "boom"})
            user = self.users[body["id"]]
            user.update({k: v for k, v in body.items() if k != "id"})
            return httpx.Response(200, json={"response": user})
        if path == "/api/users" and method == "GET":
            users = list(self.users.values())
            return httpx.Response(200, json={"response": {"users": users, "total": len(users)}})
        if path.startswith("/api/users/by-username/"):
            name = path.rsplit("/", 1)[1]
            for u in self.users.values():
                if u["username"] == name:
                    return httpx.Response(200, json={"response": u})
            return self._err(404, "A025")
        if path.startswith("/api/users/"):
            parts = path.split("/")
            uid = int(parts[3])
            user = self.users.get(uid)
            if user is None:
                return self._err(404, "A025")
            if method == "DELETE":
                del self.users[uid]
                return httpx.Response(200, json={"response": {"isDeleted": True}})
            if len(parts) == 6:
                action = parts[5]
                if action == "disable":
                    if user["status"] == "DISABLED":
                        return self._err(400, "A029")
                    user["status"] = "DISABLED"
                elif action == "reset-traffic":
                    user["userTraffic"]["usedTrafficBytes"] = 0
                elif action == "revoke":
                    user["shortUuid"] = user["shortUuid"] + "x"
                return httpx.Response(200, json={"response": user})
            return httpx.Response(200, json={"response": user})
        if path.startswith("/api/sub/"):
            return httpx.Response(
                200, content=b"vless://...",
                headers={
                    "content-type": "text/plain", "subscription-userinfo": "upload=0; download=1",
                    "support-url": "https://panel.internal.example", "x-powered-by": "Remnawave",
                },
            )
        return httpx.Response(404)


@pytest.fixture
def panel():
    return FakePanel()


def _client(panel, token="good"):
    return RemnawaveClient("https://panel.local", token, transport=httpx.MockTransport(panel))


async def test_client_maps_errors(panel):
    c = _client(panel)
    assert await c.get_user(99) is None
    assert await c.get_user_by_username("nobody") is None
    await c.delete_user(99)  # 已删除，不算错误
    with pytest.raises(PanelAuthError):
        await _client(panel, "bad").list_users(0, 1)


async def test_subscription_headers_are_filtered(panel):
    sub = await _client(panel).fetch_subscription(
        "short1", None, {"User-Agent": "Hiddify", "Cookie": "secret", "x-hwid": "abc"}, "1.2.3.4"
    )
    assert sub.body == b"vless://..."
    assert "support-url" not in sub.headers and "x-powered-by" not in sub.headers
    assert sub.headers["subscription-userinfo"] == "upload=0; download=1"


def test_token_expiry_from_jwt():
    payload = base64.urlsafe_b64encode(json.dumps({"exp": 1893456000}).encode()).decode().rstrip("=")
    assert token_expires_at(f"x.{payload}.y") == datetime(2030, 1, 1, tzinfo=timezone.utc)
    assert token_expires_at("not-a-jwt") is None


class Harness:
    def __init__(self, monkeypatch, panel):
        self.links: dict[int, dict] = {}
        cfg = PanelConfig(url="https://panel.local", token="good", sub_base_url="https://shop.example")
        cfg.client = lambda: _client(panel)  # type: ignore[method-assign]

        async def fake_config(_self):
            return cfg

        async def get_link(session, usvc_id):
            return self.links.get(usvc_id)

        async def store_user(session, usvc_id, account_id, user, token):
            self.links[usvc_id] = {
                "panel_user_id": int(user["id"]), "panel_username": user["username"],
                "sub_token": token, "short_uuid": user.get("shortUuid"),
            }

        class Session:
            async def execute(self, *a, **k):
                return None

        self.alerts = []

        async def fake_failure(usvc_id, action, exc):
            self.alerts.append((usvc_id, action))

        monkeypatch.setattr(issuer_mod, "notify_failure", fake_failure)
        monkeypatch.setattr(issuer_mod.SubscriptionIssuer, "_config", fake_config)
        monkeypatch.setattr(issuer_mod, "get_link", get_link)
        monkeypatch.setattr(issuer_mod, "store_user", store_user)
        self.issuer = issuer_mod.SubscriptionIssuer(Session(), None, None)
        self.service = SimpleNamespace(settings={"traffic_gb": 100, "traffic_reset": "MONTH", "device_limit": 3})
        self.acc = SimpleNamespace(id=7)

    def usvc(self, uid=10):
        return SimpleNamespace(
            id=uid, duration=30 * 86400, expires_at=None, status=UsvcStatus.ACTIVE,
            private_data={}, public_data={}, effective_settings=None, order_config=None,
        )


async def test_issue_is_idempotent_and_hides_panel(monkeypatch, panel):
    h = Harness(monkeypatch, panel)
    usvc = h.usvc()
    await h.issuer.issue(usvc, h.service, h.acc)
    await h.issuer.issue(usvc, h.service, h.acc)
    assert len(panel.users) == 1
    user = next(iter(panel.users.values()))
    assert user["username"] == "sb_10"
    assert user["trafficLimitBytes"] == 100 * 1024**3
    assert user["trafficLimitStrategy"] == "MONTH"
    assert user["hwidDeviceLimit"] == 3
    url = usvc.public_data["subscription_url"]
    assert url.startswith("https://shop.example/api/v1/plugin/subscription/sub/")
    assert "panel" not in url.split("/sub/")[1]
    assert usvc.product_kind == "subscription"


async def test_retry_after_crash_reuses_panel_user(monkeypatch, panel):
    h = Harness(monkeypatch, panel)
    usvc = h.usvc()
    panel.fail_patch = True
    with pytest.raises(client_mod.PanelError):
        await h.issuer.issue(usvc, h.service, h.acc)
    assert len(panel.users) == 1 and not h.links  # 用户已创建，关联未保存
    assert h.alerts == [(10, "create")]
    panel.fail_patch = False
    await h.issuer.issue(usvc, h.service, h.acc)
    assert len(panel.users) == 1
    assert h.links[10]["panel_user_id"] == 1


async def test_lifecycle_actions(monkeypatch, panel):
    h = Harness(monkeypatch, panel)
    usvc = h.usvc()
    await h.issuer.issue(usvc, h.service, h.acc)
    user = panel.users[1]

    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.STOP)
    assert user["status"] == "DISABLED" and usvc.status == UsvcStatus.STOPPED
    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.STOP)  # 重复执行不报错

    user["status"] = "EXPIRED"
    user["userTraffic"]["usedTrafficBytes"] = 5
    usvc.expires_at = datetime(2027, 1, 1, tzinfo=timezone.utc)
    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.RENEW)
    assert user["status"] == "ACTIVE"
    assert user["userTraffic"]["usedTrafficBytes"] == 0
    assert user["expireAt"].startswith("2027-01-01")

    h.service.settings = {**h.service.settings, "traffic_gb": 200}
    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.UPGRADE)
    assert user["trafficLimitBytes"] == 200 * 1024**3
    assert len(panel.users) == 1

    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.DELETE)
    assert panel.users == {}
    assert "subscription_url" not in usvc.public_data
    await h.issuer.run_action(usvc, h.service, h.acc, ServiceAction.DELETE)


def test_next_reset_dates():
    now = datetime(2026, 12, 5, 13, 27, tzinfo=timezone.utc)  # 星期六
    created = datetime(2026, 10, 31, 8, 0, tzinfo=timezone.utc)
    assert next_reset_at("DAY", None, created, now) == datetime(2026, 12, 6, tzinfo=timezone.utc)
    assert next_reset_at("WEEK", None, created, now) == datetime(2026, 12, 7, tzinfo=timezone.utc)
    assert next_reset_at("MONTH", None, created, now) == datetime(2027, 1, 1, tzinfo=timezone.utc)
    assert next_reset_at("MONTH_ROLLING", None, created, now) == datetime(2026, 12, 30, 8, 0, tzinfo=timezone.utc)
    last = now - timedelta(days=3)
    assert next_reset_at("MONTH_ROLLING", last, created, now) == datetime(2027, 1, 2, 13, 27, tzinfo=timezone.utc)
    assert next_reset_at("NO_RESET", None, created, now) is None
