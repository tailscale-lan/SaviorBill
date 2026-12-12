import base64
import json
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from remnawave.geodata import Catalog
from remnawave.routes import notify_owners, plan_snippets, snippet_targets, validate_drafts
from remnawave.rules import MAX_CONDITIONS, RouteError, parse_condition, parse_conditions, parse_outbound
from remnawave.xray import (
    PLACEHOLDER_OUTBOUND,
    PLACEHOLDER_RULE,
    build_outbound,
    build_rules,
    merge,
    resolve_public,
    tag_for,
)

pytestmark = pytest.mark.unit

CATALOG = Catalog(
    geosite={"google": ["ads"], "openai": [], "netflix": [], "geolocation-!cn": []},
    ext={"zkeen.dat": {"codes": {"youtube": ["cdn"]}}},
)


@pytest.mark.parametrize(
    "raw",
    [
        "1.2.3.4:1080:alice:s3cret",
        "1.2.3.4:1080@alice:s3cret",
        "alice:s3cret:1.2.3.4:1080",
        "alice:s3cret@1.2.3.4:1080",
        "socks5://alice:s3cret@1.2.3.4:1080",
        "socks5://1.2.3.4:1080:alice:s3cret",
    ],
)
def test_socks_formats_with_auth(raw):
    ob = parse_outbound(raw)
    assert (ob.kind, ob.host, ob.port) == ("socks", "1.2.3.4", 1080)
    assert ob.data == {"user": "alice", "pass": "s3cret"}


@pytest.mark.parametrize("raw", ["1.2.3.4", "1.2.3.4:99999", "a:b:c", "1.2.3.4:1080:onlyuser:", "http://1.2.3.4:80"])
def test_socks_rejects_garbage(raw):
    with pytest.raises(RouteError):
        parse_outbound(raw)


def test_socks_outbound_uses_flat_settings():
    out = build_outbound("sb_7", parse_outbound("alice:pw@1.2.3.4:1080"), "1.2.3.4")
    assert out == {
        "tag": "sb_7",
        "protocol": "socks",
        "settings": {"address": "1.2.3.4", "port": 1080, "user": "alice", "pass": "pw"},
    }


def test_shadowsocks_outbound_uses_flat_settings():
    userinfo = base64.urlsafe_b64encode(b"chacha20-ietf-poly1305:pass").decode().rstrip("=")
    ob = parse_outbound(f"ss://{userinfo}@ss.example.com:8388#name")
    assert (ob.kind, ob.host, ob.port) == ("shadowsocks", "ss.example.com", 8388)
    out = build_outbound("sb_1", ob, "5.6.7.8")
    assert out["settings"] == {"address": "5.6.7.8", "port": 8388, "method": "chacha20-poly1305", "password": "pass"}
    with pytest.raises(RouteError):
        parse_outbound(f"ss://{userinfo}@ss.example.com:8388?plugin=obfs-local")


@pytest.mark.parametrize(
    ("method", "password", "ok"),
    [
        ("2022-blake3-aes-128-gcm", base64.b64encode(b"k" * 16).decode(), True),
        ("2022-blake3-aes-128-gcm", "k" * 15 + "!", True),
        ("2022-blake3-aes-128-gcm", "k" * 16, False),
        ("2022-blake3-aes-256-gcm", base64.b64encode(b"k" * 32).decode(), True),
        ("2022-blake3-aes-256-gcm", base64.b64encode(b"i" * 32).decode() + ":" + base64.b64encode(b"u" * 32).decode(), True),
        ("2022-blake3-aes-256-gcm", base64.b64encode(b"k" * 16).decode(), False),
        ("2022-blake3-chacha20-poly1305", "short", False),
    ],
)
def test_shadowsocks_2022_key_length(method, password, ok):
    # Xray 不校验就写进配置，坏密钥会让整个节点的 Xray 启动失败。
    link = f"ss://{method}:{password}@ss.example.com:8388"
    if ok:
        assert parse_outbound(link).data["password"] == password
    else:
        with pytest.raises(RouteError, match="Shadowsocks 2022"):
            parse_outbound(link)


KEY = base64.b64encode(bytes(range(32))).decode()
PUB = base64.b64encode(bytes(range(1, 33))).decode()


def test_wireguard_conf():
    conf = f"""
[Interface]
PrivateKey = {KEY}
Address = 172.16.0.2/32
Address = 2606:4700:110:8a36::1/128
MTU = 1280
Reserved = 12,34,56

[Peer]
PublicKey = {PUB}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = engage.cloudflareclient.com:2408
"""
    ob = parse_outbound(conf)
    assert (ob.kind, ob.host, ob.port) == ("wireguard", "engage.cloudflareclient.com", 2408)
    out = build_outbound("sb_1", ob, "162.159.192.1")
    s = out["settings"]
    assert out["protocol"] == "wireguard"
    assert s["secretKey"] == KEY and s["address"] == ["172.16.0.2/32", "2606:4700:110:8a36::1/128"]
    assert s["peers"] == [{"publicKey": PUB, "endpoint": "162.159.192.1:2408", "allowedIPs": ["0.0.0.0/0", "::/0"]}]
    assert s["reserved"] == [12, 34, 56] and s["mtu"] == 1280 and s["noKernelTun"] is True
    assert "remoteDNS" not in s


def test_wireguard_conf_dns_and_keepalive():
    conf = f"""
[Interface]
PrivateKey = {KEY}
Address = 10.2.0.2/32
DNS = 10.2.0.1, lan.example, 2001:db8::53

[Peer]
PublicKey = {PUB}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = 79.127.182.65:51820
PersistentKeepalive = 25
"""
    s = build_outbound("sb_1", parse_outbound(conf), "79.127.182.65")["settings"]
    assert s["remoteDNS"] == ["10.2.0.1", "2001:db8::53"]
    assert s["peers"][0]["keepAlive"] == 25
    with pytest.raises(RouteError):
        parse_outbound(conf.replace("= 25", "= 25s"))


@pytest.mark.parametrize(
    ("raw", "expected"),
    [
        ("example.com", ("domain", "domain:example.com")),
        ("full:API.example.com", ("domain", "full:api.example.com")),
        ("keyword:openai", ("domain", "keyword:openai")),
        ("geosite:openai", ("domain", "geosite:openai")),
        ("geosite:google@ads", ("domain", "geosite:google@ads")),
        ("ext:zkeen.dat:youtube", ("domain", "ext:zkeen.dat:youtube")),
        ("8.8.8.0/24", ("ip", "8.8.8.0/24")),
        ("2001:4860::/32", ("ip", "2001:4860::/32")),
    ],
)
def test_conditions(raw, expected):
    assert parse_condition(raw, CATALOG) == expected


@pytest.mark.parametrize(
    "raw",
    [
        "geosite:nonexistent",
        "geosite:google@nope",
        # Xray 最新版不支持排除属性
        "geosite:google@!ads",
        # 不支持 geoip
        "geoip:us",
        "geoip:!cn",
        "ext:zkeenip.dat:telegram",
        "ext:missing.dat:youtube",
        "ext:zkeen.dat:nope",
        "10.0.0.0/8",
        "192.168.1.1",
        "1.0.0.0/4",
        # 单个 0.0.0.0 不是“全部”，要写 0.0.0.0/0
        "0.0.0.0",
        "regexp:.*",
        "a b",
    ],
)
def test_bad_conditions(raw):
    with pytest.raises(RouteError):
        parse_condition(raw, CATALOG)


def test_all_addresses():
    assert parse_condition("0.0.0.0/0", CATALOG) == ("ip", "0.0.0.0/0")
    assert parse_condition("::/0", CATALOG) == ("ip", "::/0")


def test_conditions_validation():
    conds, domains, ips = parse_conditions(
        ["geosite:openai", " example.com ", "", "8.8.8.0/24", "example.com"], CATALOG
    )
    assert conds == ["geosite:openai", "example.com", "8.8.8.0/24"]
    assert domains == ["geosite:openai", "domain:example.com"]
    assert ips == ["8.8.8.0/24"]
    assert parse_conditions([], CATALOG) == ([], [], [])

    with pytest.raises(RouteError) as err:
        parse_conditions(["ok.com", "", "geosite:nope"], CATALOG)
    assert err.value.loc == ("conditions", 2)
    with pytest.raises(RouteError) as err:
        parse_conditions([f"r{i}.example.com" for i in range(MAX_CONDITIONS + 1)], CATALOG)
    assert err.value.loc == ("conditions",)


async def test_resolve_public_rejects_private(monkeypatch):
    assert await resolve_public("8.8.8.8") == "8.8.8.8"
    for host in ("127.0.0.1", "10.1.2.3", "169.254.169.254", "::1", "100.64.0.1"):
        with pytest.raises(RouteError):
            await resolve_public(host)

    async def fake_getaddrinfo(host, port, type=0):
        return [(2, 1, 6, "", ("8.8.8.8", 0)), (2, 1, 6, "", ("192.168.0.1", 0))]

    import asyncio

    monkeypatch.setattr(asyncio.get_running_loop(), "getaddrinfo", fake_getaddrinfo)
    with pytest.raises(RouteError):
        await resolve_public("rebind.example.com")



async def test_validate_drafts_keeps_other_protocols():
    ss = "ss://YWVzLTI1Ni1nY206cGFzcw@1.0.0.1:8388"
    drafts = {"socks": " socks5://u:p@1.1.1.1:1080 ", "shadowsocks": ss, "wireguard": ""}
    # 空的和生效协议的那份不保存。
    assert await validate_drafts(drafts, "shadowsocks") == {"socks": "socks5://u:p@1.1.1.1:1080"}
    assert await validate_drafts(drafts, None) == {"socks": "socks5://u:p@1.1.1.1:1080", "shadowsocks": ss}
    with pytest.raises(RouteError) as err:
        await validate_drafts({"wireguard": ss}, None)
    assert err.value.loc == ("drafts", "wireguard")
    with pytest.raises(RouteError) as err:
        await validate_drafts({"socks": "10.0.0.1:1080"}, None)
    assert err.value.loc == ("drafts", "socks")

def test_rules_match_panel_user_without_type_field():
    rules = build_rules(tag_for(5), "42", ["domain:a.com"], ["8.8.8.8/32"])
    assert rules == [
        {"ruleTag": "sb_5_d", "user": ["42"], "domain": ["domain:a.com"], "outboundTag": "sb_5"},
        {"ruleTag": "sb_5_i", "user": ["42"], "ip": ["8.8.8.8/32"], "outboundTag": "sb_5"},
    ]


def test_merge_keeps_handwritten_entries():
    outbounds = [{"tag": "WARP", "protocol": "wireguard"}, {"tag": "sb_9", "protocol": "socks"}]
    ours = [build_outbound("sb_1", parse_outbound("1.2.3.4:1080"), "1.2.3.4")]
    assert [o["tag"] for o in merge(outbounds, ours, PLACEHOLDER_OUTBOUND)] == ["WARP", "sb_1"]

    rules = [{"ruleTag": "sb_9_d", "user": ["9"], "outboundTag": "sb_9"}, {"domain": ["x.com"], "outboundTag": "WARP"}]
    ours_rules = build_rules("sb_1", "1", ["domain:a.com"], [])
    merged = merge(rules, ours_rules, PLACEHOLDER_RULE)
    assert [r.get("ruleTag") for r in merged] == [None, "sb_1_d"]


def test_merge_never_returns_empty_snippet():
    assert merge([{"tag": "sb_3"}], [], PLACEHOLDER_OUTBOUND) == [PLACEHOLDER_OUTBOUND]
    assert merge([], [], PLACEHOLDER_RULE) == [PLACEHOLDER_RULE]


def test_plan_snippets_default_and_custom():
    assert plan_snippets(None) == ("Out Users", "Routing Users")
    assert plan_snippets({"out_snippet": " HK Out ", "routing_snippet": ""}) == ("HK Out", "Routing Users")


def test_snippet_targets_group_by_plan_and_clean_stale():
    good = [
        {"out_snippet": "Out Users", "routing_snippet": "Routing Users", "outbound": {"tag": "sb_1"}, "rules": [{"ruleTag": "sb_1_d"}]},
        {"out_snippet": "HK Out", "routing_snippet": "HK Rules", "outbound": {"tag": "sb_2"}, "rules": [{"ruleTag": "sb_2_d"}]},
    ]
    plans = {("Out Users", "Routing Users"), ("HK Out", "HK Rules"), ("JP Out", "JP Rules")}
    current = {
        # 套餐改了片段名后，旧片段里还留着插件条目
        "Old Out": [{"tag": "sb_7", "protocol": "socks"}, {"tag": "WARP"}],
        "Old Rules": [{"ruleTag": "sb_7_d", "outboundTag": "sb_7"}],
        "Manual": [{"tag": "direct"}],
    }
    outs, rules = snippet_targets(good, plans, current)
    assert outs == {"Out Users": [{"tag": "sb_1"}], "HK Out": [{"tag": "sb_2"}], "JP Out": [], "Old Out": []}
    assert rules == {"Routing Users": [{"ruleTag": "sb_1_d"}], "HK Rules": [{"ruleTag": "sb_2_d"}], "JP Rules": [], "Old Rules": []}


async def test_notify_owners_pushes_rule_status_to_each_account():
    vk = SimpleNamespace(publish=AsyncMock())
    plugin = SimpleNamespace(ctx=SimpleNamespace(valkey=vk))
    session = SimpleNamespace(execute=AsyncMock(return_value=[(5, 11), (6, 12)]))
    await notify_owners(plugin, session, {5, 6})
    sent = {ch: json.loads(raw) for ch, raw in (c.args for c in vk.publish.await_args_list)}
    assert set(sent) == {"sse:account:11", "sse:account:12"}
    assert sent["sse:account:11"]["event"] == "plugin.event"
    assert sent["sse:account:11"]["data"] == {"plugin": "remnawave", "type": "routes", "order_id": 5}


async def test_notify_owners_skips_query_without_changes():
    session = SimpleNamespace(execute=AsyncMock())
    await notify_owners(SimpleNamespace(), session, set())
    session.execute.assert_not_awaited()
