import json
from contextlib import asynccontextmanager
from types import SimpleNamespace

import httpx
import pytest
from remnawave import checks, geodata
from remnawave.geodata import Catalog, GeoDataError, build_catalog, ext_assets, parse_dat
from remnawave.panel import PanelAuthError, PanelError, RemnawaveClient
from remnawave.settings import Settings

pytestmark = pytest.mark.unit


# --- geo 数据 ----------------------------------------------------------------


def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b = n & 0x7F
        n >>= 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _field(num: int, payload: bytes | int) -> bytes:
    if isinstance(payload, int):
        return _varint(num << 3) + _varint(payload)
    return _varint(num << 3 | 2) + _varint(len(payload)) + payload


def geosite(entries: dict[str, list[tuple[str, list[str]]]]) -> bytes:
    out = b""
    for code, domains in entries.items():
        body = _field(1, code.upper().encode())
        for value, attrs in domains:
            dom = _field(1, 2) + _field(2, value.encode())
            for a in attrs:
                dom += _field(3, _field(1, a.encode()) + _field(2, 1))
            body += _field(2, dom)
        out += _field(1, body)
    return out


def geoip(entries: dict[str, list[tuple[bytes, int]]]) -> bytes:
    out = b""
    for code, cidrs in entries.items():
        body = _field(1, code.upper().encode())
        for ip, prefix in cidrs:
            body += _field(2, _field(1, ip) + _field(2, prefix))
        out += _field(1, body)
    return out


SITE = geosite({"google": [("google.com", ["ads"]), ("youtube.com", [])], "openai": [("openai.com", [])]})
IP = geoip({"cn": [(bytes([1, 0, 1, 0]), 24)], "private": [(bytes([10, 0, 0, 0]), 8)]})


def test_parse_dat_kinds():
    assert parse_dat(SITE) == ("site", {"google": ["ads"], "openai": []})
    assert parse_dat(IP) == ("ip", {"cn": [], "private": []})
    with pytest.raises(GeoDataError):
        parse_dat(b"")
    with pytest.raises(GeoDataError):
        parse_dat(SITE[:-3])


def test_catalog_roundtrip_and_suggestions():
    cat = Catalog(geosite={"google": ["ads"]}, ext={"x.dat": {"codes": {"b": [], "a": []}}})
    again = Catalog.from_json(json.loads(json.dumps(cat.to_json())))
    assert again == cat
    assert cat.suggestions() == {
        "geosite": ["google"],
        "geosite_attrs": ["ads"],
        "ext": {"x.dat": ["a", "b"]},
    }


def test_ext_assets_from_config_profiles():
    profiles = [
        {"config": {"geodata": {"assets": [{"file": "zkeen.dat", "url": "https://e/zkeen.dat"}, {"file": "bad"}]}}},
        {"config": {}},
        {"config": {"geodata": {"assets": [{"file": "zkeen.dat", "url": "https://other"}]}}},
    ]
    assert ext_assets(profiles) == {"zkeen.dat": "https://e/zkeen.dat"}


class FakeProfiles:
    async def config_profiles(self):
        assets = [
            {"file": "zkeen.dat", "url": "https://files/zkeen.dat"},
            {"file": "zkeenip.dat", "url": "https://files/zkeenip.dat"},
            {"file": "gone.dat", "url": "https://files/gone.dat"},
        ]
        return [{"config": {"geodata": {"assets": assets}}}]


async def test_build_catalog_collects_errors():
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith(("site.dat", "zkeen.dat")):
            return httpx.Response(200, content=SITE)
        if request.url.path.endswith("zkeenip.dat"):
            return httpx.Response(200, content=geoip({"telegram": [(bytes([91, 108, 4, 0]), 22)]}))
        return httpx.Response(404)

    cfg = Settings(geosite_url="https://files/site.dat")
    cat = await build_catalog(cfg, FakeProfiles(), httpx.MockTransport(handler))
    assert cat.geosite == {"google": ["ads"], "openai": []}
    # IP 类的外部文件不进目录。
    assert cat.ext == {"zkeen.dat": {"codes": {"google": ["ads"], "openai": []}}}
    assert len(cat.errors) == 1 and cat.errors[0].startswith("gone.dat")


async def test_download_size_cap(monkeypatch):
    monkeypatch.setattr(geodata, "MAX_FILE_BYTES", 10)
    transport = httpx.MockTransport(lambda r: httpx.Response(200, content=b"x" * 100))
    with pytest.raises(GeoDataError):
        await geodata._download("https://files/big.dat", transport)


async def test_refresh_geodata_job(monkeypatch):
    calls: list[tuple[str, bool, bool]] = []

    @asynccontextmanager
    async def db_session():
        yield None

    async def fake_settings(plugin, session):
        return Settings()

    async def fake_client(session, cfg):
        return FakeProfiles()

    async def fake_status(plugin, component, ok, message, extra=None):
        calls.append((component, ok, refreshed[-1]))

    async def fake_alert(*args, **kwargs):
        pass

    refreshed: list[bool] = []
    result = Catalog(geosite={"google": []})

    async def fake_catalog(vk, cfg, client, *, refresh=False):
        refreshed.append(refresh)
        return result

    monkeypatch.setattr(checks, "load_settings", fake_settings)
    monkeypatch.setattr(checks, "panel_client", fake_client)
    monkeypatch.setattr(checks, "set_status", fake_status)
    monkeypatch.setattr(checks, "raise_alert", fake_alert)
    monkeypatch.setattr(checks, "get_catalog", fake_catalog)
    plugin = SimpleNamespace(get_db_session=db_session, ctx=SimpleNamespace(valkey=None))

    # 任务总是绕过缓存重新下载。
    await checks.refresh_geodata(plugin)
    assert calls == [("geodata", True, True)]

    # 部分文件失败时任务报错，任务列表里能看到原因。
    result = Catalog(geosite={"google": []}, errors=["gone.dat: 404"])
    with pytest.raises(GeoDataError, match="gone.dat"):
        await checks.refresh_geodata(plugin)
    assert calls[-1] == ("geodata", False, True)


# --- 面板 API ----------------------------------------------------------------


class FakePanel:
    def __init__(self):
        self.calls: list[tuple[str, str, dict]] = []
        self.status = {7: "ACTIVE"}
        self.job_polls = 0
        self.snippets = {"Out Users": [{"tag": "WARP"}]}

    def __call__(self, request: httpx.Request) -> httpx.Response:
        path, method = request.url.path, request.method
        body = json.loads(request.content) if request.content else {}
        self.calls.append((method, path, body))
        if request.headers.get("authorization") != "Bearer good":
            return httpx.Response(401, json={"message": "Unauthorized"})
        assert request.headers["x-forwarded-proto"] == "https"
        if path == "/api/users/7/actions/disable":
            if self.status[7] == "DISABLED":
                return httpx.Response(400, json={"message": "already disabled", "errorCode": "A029"})
            self.status[7] = "DISABLED"
            return httpx.Response(200, json={"response": {"id": 7}})
        if path == "/api/users/7/actions/enable":
            self.status[7] = "ACTIVE"
            return httpx.Response(200, json={"response": {"id": 7}})
        if path == "/api/connections/by-user/7" and method == "POST":
            return httpx.Response(200, json={"response": {"jobId": "job/1"}})
        if path.startswith("/api/connections/by-user/job") and method == "GET":
            self.job_polls += 1
            done = self.job_polls >= 2
            result = {"nodes": [{"nodeName": "HK", "ips": [{"ip": "1.1.1.1", "lastSeen": "2026-01-01T00:00:00Z"}]}]}
            return httpx.Response(200, json={"response": {"isCompleted": done, "isFailed": False, "result": result if done else None}})
        if path == "/api/connections/drop":
            return httpx.Response(200, json={"response": {"eventSent": True}})
        if path == "/api/snippets" and method == "GET":
            return httpx.Response(200, json={"response": {"snippets": [{"name": k, "snippet": v} for k, v in self.snippets.items()]}})
        if path == "/api/snippets" and method in ("POST", "PATCH"):
            if (method == "POST") == (body["name"] in self.snippets):
                return httpx.Response(400, json={"message": "conflict", "errorCode": "A160"})
            self.snippets[body["name"]] = body["snippet"]
            return httpx.Response(200, json={"response": {"snippets": []}})
        if path == "/api/snippets/actions/sync":
            return httpx.Response(200, json={"response": {"eventSent": True}})
        return httpx.Response(404, json={"message": "not found", "errorCode": "A404"})


def client(panel, token="good"):
    return RemnawaveClient("https://panel.example.com/", token, transport=httpx.MockTransport(panel))


async def test_disable_enable_tolerate_current_state():
    panel = FakePanel()
    c = client(panel)
    await c.disable_user(7)
    await c.disable_user(7)
    assert panel.status[7] == "DISABLED"
    await c.enable_user(7)
    assert panel.status[7] == "ACTIVE"
    with pytest.raises(PanelError) as err:
        await c.get_user(99)
    assert err.value.status == 404 and err.value.code == "A404"


async def test_auth_error():
    with pytest.raises(PanelAuthError):
        await client(FakePanel(), token="bad").nodes()


async def test_connections_job_is_polled(monkeypatch):
    from remnawave import panel as panel_mod

    monkeypatch.setattr(panel_mod, "CONNECTION_JOB_POLL", 0)
    panel = FakePanel()
    nodes = await client(panel).user_connections(7)
    assert nodes[0]["nodeName"] == "HK" and panel.job_polls == 2

    await client(panel).drop_user_connections(7)
    assert panel.calls[-1][2] == {"dropBy": {"by": "userIds", "userIds": [7]}, "targetNodes": {"target": "allNodes"}}


async def test_snippets_create_update_and_sync():
    panel = FakePanel()
    c = client(panel)
    current = await c.snippets()
    assert current == {"Out Users": [{"tag": "WARP"}]}
    await c.save_snippet("Out Users", [{"tag": "WARP"}, {"tag": "sb_1"}], exists=True)
    await c.save_snippet("Routing Users", [{"ruleTag": "sb_placeholder"}], exists=False)
    await c.sync_snippet("Routing Users")
    assert panel.snippets["Out Users"][-1] == {"tag": "sb_1"}
    assert panel.calls[-1] == ("POST", "/api/snippets/actions/sync", {"name": "Routing Users"})
