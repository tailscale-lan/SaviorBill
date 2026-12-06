import base64

import pytest

from subscription.routing.parse import RouteError, parse_outbound, parse_rules
from subscription.routing.xray import build_outbound, build_rules, merge, resolve_public, tag_for

pytestmark = pytest.mark.unit

GEOSITE = {"google", "openai", "geolocation-!cn"}
GEOIP = {"cn", "us"}


@pytest.mark.parametrize(
    "raw",
    [
        "1.2.3.4:1080:alice:s3cret",
        "1.2.3.4:1080@alice:s3cret",
        "alice:s3cret:1.2.3.4:1080",
        "alice:s3cret@1.2.3.4:1080",
        "socks5://alice:s3cret@1.2.3.4:1080",
        "socks5://1.2.3.4:1080:alice:s3cret",
        "socks5://alice:s3cret:1.2.3.4:1080",
        "socks5://1.2.3.4:1080@alice:s3cret",
    ],
)
def test_socks_formats_with_auth(raw):
    ob = parse_outbound(raw)
    assert (ob.kind, ob.host, ob.port) == ("socks", "1.2.3.4", 1080)
    assert ob.data == {"user": "alice", "pass": "s3cret"}


@pytest.mark.parametrize("raw", ["proxy.example.com:1080", "socks5://proxy.example.com:1080"])
def test_socks_without_auth(raw):
    ob = parse_outbound(raw)
    assert (ob.host, ob.port, ob.data) == ("proxy.example.com", 1080, {})


def test_socks_url_decodes_credentials():
    ob = parse_outbound("socks5://al%40ice:p%3Ass@proxy.example.com:1080")
    assert ob.data == {"user": "al@ice", "pass": "p:ss"}


@pytest.mark.parametrize("raw", ["1.2.3.4", "1.2.3.4:99999", "a:b:c", "1.2.3.4:1080:onlyuser:", "http://1.2.3.4:80"])
def test_socks_rejects_garbage(raw):
    with pytest.raises(RouteError):
        parse_outbound(raw)


def test_ss_sip002_and_legacy():
    userinfo = base64.urlsafe_b64encode(b"chacha20-ietf-poly1305:pass").decode().rstrip("=")
    ob = parse_outbound(f"ss://{userinfo}@ss.example.com:8388#name")
    assert (ob.kind, ob.host, ob.port) == ("shadowsocks", "ss.example.com", 8388)
    assert ob.data == {"method": "chacha20-poly1305", "password": "pass"}

    legacy = base64.b64encode(b"aes-256-gcm:pw@5.6.7.8:443").decode()
    ob = parse_outbound(f"ss://{legacy}#x")
    assert (ob.host, ob.port, ob.data["method"]) == ("5.6.7.8", 443, "aes-256-gcm")

    ob = parse_outbound("ss://2022-blake3-aes-128-gcm:YWJjZGVmZ2hpamtsbW5vcA%3D%3D@5.6.7.8:443")
    assert ob.data["password"] == "YWJjZGVmZ2hpamtsbW5vcA=="

    with pytest.raises(RouteError):
        parse_outbound(f"ss://{userinfo}@ss.example.com:8388?plugin=obfs-local")
    with pytest.raises(RouteError):
        parse_outbound("ss://rc4-md5:pw@5.6.7.8:443")


KEY = base64.b64encode(bytes(range(32))).decode()
PUB = base64.b64encode(bytes(range(1, 33))).decode()


def test_wireguard_warp_conf():
    conf = f"""
[Interface]
PrivateKey = {KEY}
Address = 172.16.0.2/32
Address = 2606:4700:110:8a36::1/128
DNS = 1.1.1.1
MTU = 1280
Reserved = 12,34,56

[Peer]
PublicKey = {PUB}
AllowedIPs = 0.0.0.0/0, ::/0
Endpoint = engage.cloudflareclient.com:2408
"""
    ob = parse_outbound(conf)
    assert (ob.kind, ob.host, ob.port) == ("wireguard", "engage.cloudflareclient.com", 2408)
    assert ob.data["address"] == ["172.16.0.2/32", "2606:4700:110:8a36::1/128"]
    assert ob.data["reserved"] == [12, 34, 56]
    out = build_outbound("sb_u1", ob, "162.159.192.1")
    assert out["protocol"] == "wireguard"
    assert out["settings"]["peers"][0]["endpoint"] == "162.159.192.1:2408"
    assert out["settings"]["reserved"] == [12, 34, 56]


def test_wireguard_uri_and_bad_key():
    ob = parse_outbound(f"wireguard://{KEY}@1.2.3.4:51820?publickey={PUB}&address=10.0.0.2/32&reserved=AQID")
    assert ob.data["reserved"] == [1, 2, 3]
    with pytest.raises(RouteError):
        parse_outbound(f"wireguard://short@1.2.3.4:51820?publickey={PUB}&address=10.0.0.2/32")


def test_rules_validation():
    domains, ips = parse_rules(
        ["example.com", "full:api.example.com", "geosite:openai", "geoip:us", "8.8.8.0/24", "2001:4860::/32", ""],
        GEOSITE, GEOIP,
    )
    assert domains == ["domain:example.com", "full:api.example.com", "geosite:openai"]
    assert ips == ["geoip:us", "8.8.8.0/24", "2001:4860::/32"]

    for bad in ["geosite:nonexistent", "geoip:private", "10.0.0.0/8", "192.168.1.1", "1.0.0.0/4", "regexp:.*", "a b"]:
        with pytest.raises(RouteError) as err:
            parse_rules(["example.com", bad], GEOSITE, GEOIP)
        assert err.value.loc == ("rules", 1)
    with pytest.raises(RouteError):
        parse_rules([f"d{i}.example.com" for i in range(31)], GEOSITE, GEOIP)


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


def test_merge_keeps_handwritten_entries():
    config = {
        "inbounds": [{"tag": "in"}],
        "outbounds": [{"tag": "DIRECT", "protocol": "freedom"}, {"tag": "sb_u9", "protocol": "socks"}],
        "routing": {
            "rules": [
                {"type": "field", "ip": ["geoip:private"], "outboundTag": "BLOCK"},
                {"type": "field", "ruleTag": "sb_u9_d", "user": ["5"], "domain": ["x.com"], "outboundTag": "sb_u9"},
            ]
        },
    }
    ob = parse_outbound("1.2.3.4:1080")
    tag = tag_for(1)
    new = merge(config, [build_outbound(tag, ob, "1.2.3.4")], build_rules(tag, "42", ["domain:a.com"], ["8.8.8.8/32"]))
    assert [o["tag"] for o in new["outbounds"]] == ["DIRECT", "sb_u1"]
    rules = new["routing"]["rules"]
    assert [r.get("ruleTag") for r in rules] == ["sb_u1_d", "sb_u1_i", None]
    assert rules[0]["user"] == ["42"] and "ip" not in rules[0]
    assert rules[2]["outboundTag"] == "BLOCK"
    assert config["outbounds"][1]["tag"] == "sb_u9"  # 原配置未被修改
    assert merge(new, [], []) == {**config, "outbounds": [config["outbounds"][0]], "routing": {"rules": [rules[2]]}}


class FakeClient:
    def __init__(self, reject_tags=()):
        self.configs = {"p1": {"outbounds": [{"tag": "DIRECT"}], "routing": {"rules": []}}}
        self.patches = 0
        self.reject_tags = set(reject_tags)

    async def get_config_profile(self, uuid):
        return {"uuid": uuid, "config": self.configs[uuid]}

    async def update_config_profile(self, uuid, config):
        from subscription.client import PanelError

        if any(o.get("tag") in self.reject_tags for o in config["outbounds"]):
            raise PanelError(400, "config validation error", "A100")
        self.patches += 1
        self.configs[uuid] = config
        return {}


def _entry(uid, changed=True):
    tag = tag_for(uid)
    return {
        "usvc_id": uid, "changed": changed,
        "outbound": build_outbound(tag, parse_outbound("1.2.3.4:1080"), "1.2.3.4"),
        "rules": build_rules(tag, str(uid), ["domain:a.com"], []),
    }


async def test_rejected_entry_does_not_block_others():
    from subscription.routing.service import _apply_isolated, _patch_profiles

    client = FakeClient(reject_tags={"sb_u2"})
    entries = [_entry(1, changed=False), _entry(2), _entry(3)]
    with pytest.raises(Exception):
        await _patch_profiles(client, ["p1"], entries)
    accepted, rejected, _ = await _apply_isolated(client, ["p1"], entries)
    assert [e["usvc_id"] for e in accepted] == [1, 3]
    assert [e["usvc_id"] for e in rejected] == [2]
    tags = [o["tag"] for o in client.configs["p1"]["outbounds"]]
    assert tags == ["DIRECT", "sb_u1", "sb_u3"]
    patches = client.patches
    await _patch_profiles(client, ["p1"], accepted)
    assert client.patches == patches  # 没有变化就不重启节点


