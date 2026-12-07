"""解析“我的节点”（SOCKS5 / Shadowsocks / WireGuard）和规则的匹配条件。

结果是规范化的数据，不做网络检查；节点地址是否“只限公网”另外检查
（:mod:`.xray`），因为域名需要解析。geosite / ext 代码按
:mod:`.geodata` 的目录核对。
"""

from __future__ import annotations

import base64
import binascii
import ipaddress
import re
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any
from urllib.parse import parse_qs, unquote, urlsplit

if TYPE_CHECKING:
    from .geodata import Catalog

MAX_CONDITIONS = 100
MAX_CONDITION_LEN = 253
MAX_NAME_LEN = 64
MAX_OUTBOUND_LEN = 4096

SS_METHODS = {
    "aes-128-gcm": "aes-128-gcm",
    "aes-256-gcm": "aes-256-gcm",
    "chacha20-poly1305": "chacha20-poly1305",
    "chacha20-ietf-poly1305": "chacha20-poly1305",
    "xchacha20-poly1305": "xchacha20-poly1305",
    "xchacha20-ietf-poly1305": "xchacha20-poly1305",
    "2022-blake3-aes-128-gcm": "2022-blake3-aes-128-gcm",
    "2022-blake3-aes-256-gcm": "2022-blake3-aes-256-gcm",
    "2022-blake3-chacha20-poly1305": "2022-blake3-chacha20-poly1305",
}

# Shadowsocks 2022 的密钥长度（字节），与 Xray proxy/shadowsocks_2022 一致。
SS2022_KEY_LEN = {
    "2022-blake3-aes-128-gcm": 16,
    "2022-blake3-aes-256-gcm": 32,
    "2022-blake3-chacha20-poly1305": 32,
}

_LABEL = re.compile(r"^(?!-)[a-z0-9-]{1,63}(?<!-)$")
_GEO_CODE = re.compile(r"^[a-z0-9][a-z0-9!._-]{0,63}$")
_FILE_NAME = re.compile(r"^[\w.-]{1,128}$")
_CTRL = re.compile(r"[\x00-\x1f\x7f\s]")


class RouteError(ValueError):
    """输入错误；``msg`` 是翻译目录里的源文本。"""

    def __init__(self, msg: str, loc: tuple[Any, ...] = ()) -> None:
        super().__init__(msg)
        self.msg = msg
        self.loc = loc


@dataclass
class Outbound:
    kind: str  # socks | shadowsocks | wireguard
    host: str
    port: int
    data: dict[str, Any] = field(default_factory=dict)

    def summary(self) -> dict[str, Any]:
        """可以展示给用户的部分（不含密钥）。"""
        out = {"kind": self.kind, "host": self.host, "port": self.port}
        if self.kind == "socks":
            out["auth"] = bool(self.data.get("user"))
        if self.kind == "shadowsocks":
            out["method"] = self.data["method"]
        if self.kind == "wireguard":
            out["address"] = self.data["address"]
        return out


# --- 地址 --------------------------------------------------------------------


def norm_host(raw: str) -> str:
    host = raw.strip().lower()
    if host.startswith("[") and host.endswith("]"):
        host = host[1:-1]
    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        pass
    host = host.rstrip(".")
    labels = host.split(".")
    if len(host) > 253 or len(labels) < 2 or not all(_LABEL.match(lb) for lb in labels):
        raise RouteError("invalid host: {0}".format(raw[:80]))
    if labels[-1].isdigit():
        raise RouteError("invalid host: {0}".format(raw[:80]))
    return host


def norm_port(raw: str) -> int:
    if not raw.isdigit() or not 0 < int(raw) < 65536:
        raise RouteError("invalid port: {0}".format(raw[:16]))
    return int(raw)


def _split_hostport(raw: str) -> tuple[str, int]:
    raw = raw.strip()
    if raw.startswith("["):
        end = raw.find("]")
        if end < 0 or raw[end + 1 : end + 2] != ":":
            raise RouteError("invalid address: {0}".format(raw[:80]))
        return norm_host(raw[: end + 1]), norm_port(raw[end + 2 :])
    host, sep, port = raw.rpartition(":")
    if not sep:
        raise RouteError("invalid address: {0}".format(raw[:80]))
    return norm_host(host), norm_port(port)


def _is_hostport(host: str, port: str) -> bool:
    try:
        norm_host(host)
        norm_port(port)
    except RouteError:
        return False
    return True


# --- SOCKS5 -----------------------------------------------------------------


def parse_socks(raw: str) -> Outbound:
    """格式：``HOST:PORT``、``HOST:PORT:USER:PASS``、``HOST:PORT@USER:PASS``、
    ``USER:PASS:HOST:PORT``、``USER:PASS@HOST:PORT``，可带或不带 ``socks5://``。"""
    s = raw.strip()
    url_form = False
    for prefix in ("socks5h://", "socks5://", "socks://"):
        if s.lower().startswith(prefix):
            s, url_form = s[len(prefix) :], True
            break
    s = s.split("#", 1)[0].rstrip("/")
    user = pwd = ""
    if "@" in s:
        left, right = s.rsplit("@", 1)
        if ":" not in left or ":" not in right:
            raise RouteError("invalid SOCKS5 address")
        right_addr = right.startswith("[") or _is_hostport(*right.rsplit(":", 1))
        left_addr = left.startswith("[") or _is_hostport(*left.rsplit(":", 1))
        if left_addr and not right_addr:
            host, port = _split_hostport(left)
            user, _, pwd = right.partition(":")
        else:
            host, port = _split_hostport(right)
            user, _, pwd = left.partition(":")
            if url_form:
                user, pwd = unquote(user), unquote(pwd)
    else:
        parts = s.split(":")
        if len(parts) == 2 or s.startswith("["):
            host, port = _split_hostport(s)
        elif len(parts) == 4 and _is_hostport(parts[0], parts[1]):
            host, port = norm_host(parts[0]), int(parts[1])
            user, pwd = parts[2], parts[3]
        elif len(parts) == 4 and _is_hostport(parts[2], parts[3]):
            host, port = norm_host(parts[2]), int(parts[3])
            user, pwd = parts[0], parts[1]
        else:
            raise RouteError("invalid SOCKS5 address")
    if bool(user) != bool(pwd):
        raise RouteError("SOCKS5 username and password must both be set")
    if len(user) > 255 or len(pwd) > 255 or _CTRL.search(user + pwd):
        raise RouteError("invalid SOCKS5 credentials")
    data = {"user": user, "pass": pwd} if user else {}
    return Outbound("socks", host, port, data)


# --- Shadowsocks ------------------------------------------------------------


def _b64(raw: str) -> str:
    raw = raw.strip()
    pad = "=" * (-len(raw) % 4)
    try:
        return base64.urlsafe_b64decode(raw.replace("+", "-").replace("/", "_") + pad).decode()
    except (binascii.Error, UnicodeDecodeError) as exc:
        raise RouteError("invalid ss:// link") from exc


def _ss2022_key_ok(password: str, length: int) -> bool:
    """按 Xray 的 ParsePSKList 校验：``:`` 分隔的每段是 base64 或原文，长度都等于 ``length``。"""
    for part in password.split(":"):
        try:
            key = base64.b64decode(part, validate=True)
        except binascii.Error:
            key = part.encode()
        if len(key) != length:
            return False
    return True


def parse_ss(raw: str) -> Outbound:
    """SIP002（``ss://base64(method:pass)@host:port``、``ss://method:pass@host:port``）
    以及旧格式 ``ss://base64(method:pass@host:port)``。不支持插件。"""
    s = raw.strip()
    body = s[5:].split("#", 1)[0]
    if "@" not in body:
        body = _b64(body.split("?", 1)[0].rstrip("/"))
    parts = urlsplit("ss://" + body)
    if parse_qs(parts.query).get("plugin"):
        raise RouteError("ss:// plugins are not supported")
    userinfo, _, hostport = parts.netloc.rpartition("@")
    if not userinfo:
        raise RouteError("invalid ss:// link")
    userinfo = unquote(userinfo)
    if ":" not in userinfo:
        userinfo = _b64(userinfo)
    method, sep, password = userinfo.partition(":")
    if not sep or not password:
        raise RouteError("invalid ss:// link")
    norm = SS_METHODS.get(method.lower())
    if norm is None:
        raise RouteError("unsupported Shadowsocks cipher: {0}".format(method[:40]))
    if len(password) > 512 or _CTRL.search(password):
        raise RouteError("invalid ss:// link")
    if norm in SS2022_KEY_LEN and not _ss2022_key_ok(password, SS2022_KEY_LEN[norm]):
        # Xray 启动时才校验密钥，写进片段的坏密钥会让节点上的 Xray 起不来。
        raise RouteError("invalid Shadowsocks 2022 key")
    host, port = _split_hostport(hostport)
    return Outbound("shadowsocks", host, port, {"method": norm, "password": password})


# --- WireGuard --------------------------------------------------------------


def _wg_key(raw: str, error: str) -> str:
    try:
        key = base64.b64decode(raw.strip(), validate=True)
    except binascii.Error:
        key = b""
    if len(key) != 32:
        raise RouteError(error)
    return base64.b64encode(key).decode()


def _wg_addresses(raw: str) -> list[str]:
    out = []
    for item in raw.split(","):
        item = item.strip()
        if not item:
            continue
        try:
            net = ipaddress.ip_interface(item if "/" in item else item + ("/128" if ":" in item else "/32"))
        except ValueError as exc:
            raise RouteError("invalid WireGuard address: {0}".format(item[:60])) from exc
        out.append(str(net))
    if not out:
        raise RouteError("WireGuard address is required")
    return out


def _wg_reserved(raw: str) -> list[int]:
    raw = raw.strip()
    if not raw:
        return []
    if "," in raw:
        vals = [v.strip() for v in raw.split(",")]
        if len(vals) != 3 or not all(v.isdigit() and int(v) < 256 for v in vals):
            raise RouteError("invalid WireGuard reserved bytes")
        return [int(v) for v in vals]
    try:
        data = base64.b64decode(raw, validate=True)
    except binascii.Error as exc:
        raise RouteError("invalid WireGuard reserved bytes") from exc
    if len(data) != 3:
        raise RouteError("invalid WireGuard reserved bytes")
    return list(data)


def _wg_dns(raw: str) -> list[str]:
    # wg-quick 的 DNS 里可能混有搜索域，Xray 的 remoteDNS 只接受 IP，其余项跳过。
    out = []
    for item in raw.split(","):
        try:
            out.append(str(ipaddress.ip_address(item.strip())))
        except ValueError:
            continue
    return out


def _wg_build(fields: dict[str, str]) -> Outbound:
    for need in ("privatekey", "publickey", "endpoint", "address"):
        if not fields.get(need):
            raise RouteError("WireGuard config is missing {0}".format(need))
    host, port = _split_hostport(fields["endpoint"])
    data: dict[str, Any] = {
        "secret_key": _wg_key(fields["privatekey"], "invalid WireGuard private key"),
        "public_key": _wg_key(fields["publickey"], "invalid WireGuard public key"),
        "address": _wg_addresses(fields["address"]),
        "reserved": _wg_reserved(fields.get("reserved", "")),
    }
    if fields.get("presharedkey"):
        data["preshared_key"] = _wg_key(fields["presharedkey"], "invalid WireGuard preshared key")
    mtu = fields.get("mtu", "").strip()
    if mtu:
        if not mtu.isdigit() or not 1280 <= int(mtu) <= 1500:
            raise RouteError("invalid WireGuard MTU")
        data["mtu"] = int(mtu)
    keepalive = fields.get("persistentkeepalive", "").strip()
    if keepalive:
        if not keepalive.isdigit() or int(keepalive) > 65535:
            raise RouteError("invalid WireGuard PersistentKeepalive")
        data["keepalive"] = int(keepalive)
    dns = _wg_dns(fields.get("dns", ""))
    if dns:
        data["dns"] = dns
    return Outbound("wireguard", host, port, data)


def parse_wireguard_conf(raw: str) -> Outbound:
    """wg-quick 配置（包括 wgcf / WARP；``Reserved`` 可选）。"""
    fields: dict[str, str] = {}
    section = ""
    for line in raw.splitlines():
        line = line.split("#", 1)[0].strip()
        if not line:
            continue
        if line.startswith("["):
            section = line.strip("[]").strip().lower()
            if section not in ("interface", "peer"):
                raise RouteError("invalid WireGuard config")
            if section == "peer" and "publickey" in fields:
                raise RouteError("only one WireGuard peer is supported")
            continue
        key, sep, value = line.partition("=")
        if not sep or not section:
            raise RouteError("invalid WireGuard config")
        key = key.strip().lower()
        value = value.strip()
        if key in ("address", "allowedips", "dns") and key in fields:
            fields[key] += "," + value
        else:
            fields[key] = value
    return _wg_build(fields)


def parse_wireguard_uri(raw: str) -> Outbound:
    """``wireguard://<private key>@host:port?publickey=…&address=…&reserved=…&mtu=…&keepalive=…&dns=…``."""
    parts = urlsplit(raw.strip())
    userinfo, _, hostport = parts.netloc.rpartition("@")
    q = {k.lower(): v[0] for k, v in parse_qs(parts.query).items()}
    fields = {
        "privatekey": unquote(userinfo),
        "endpoint": hostport,
        "publickey": q.get("publickey") or q.get("peer_public_key", ""),
        "presharedkey": q.get("presharedkey", ""),
        "address": q.get("address") or q.get("ip", ""),
        "reserved": q.get("reserved", ""),
        "mtu": q.get("mtu", ""),
        "persistentkeepalive": q.get("keepalive") or q.get("persistentkeepalive", ""),
        "dns": q.get("dns", ""),
    }
    return _wg_build(fields)


def parse_outbound(raw: str) -> Outbound:
    s = (raw or "").strip()
    if not s:
        raise RouteError("outbound is required")
    if len(s) > MAX_OUTBOUND_LEN:
        raise RouteError("outbound is too long")
    low = s.lower()
    if low.startswith("ss://"):
        return parse_ss(s)
    if low.startswith(("wireguard://", "wg://")):
        return parse_wireguard_uri(s)
    if "[interface]" in low:
        return parse_wireguard_conf(s)
    if "://" in low and not low.startswith(("socks5://", "socks5h://", "socks://")):
        raise RouteError("unsupported outbound type")
    return parse_socks(s)


# --- 规则 --------------------------------------------------------------------


def _public_net(raw: str) -> str:
    try:
        net = ipaddress.ip_network(raw, strict=False)
    except ValueError as exc:
        raise RouteError("invalid IP or CIDR: {0}".format(raw[:60])) from exc
    if not net.is_global:
        raise RouteError("non-public network is not allowed: {0}".format(raw[:60]))
    if net.prefixlen < (8 if net.version == 4 else 16):
        raise RouteError("network is too wide: {0}".format(raw[:60]))
    return str(net)


def _geosite(value: str, codes: dict[str, list[str]], label: str) -> str:
    """``代码[@属性]...``，多个属性要同时具备。

    Xray 最新版不支持 ``@!属性``（排除）：会当成名为 ``!属性`` 的属性，什么也匹配不到。
    """
    code, *attrs = value.split("@")
    if not _GEO_CODE.match(code) or code not in codes:
        raise RouteError("unknown geosite code: {0}".format(label[:80]))
    known = set(codes[code])
    for attr in attrs:
        if attr not in known:
            raise RouteError("unknown geosite attribute: {0}".format(label[:80]))
    return value


def parse_condition(raw: str, catalog: Catalog) -> tuple[str, str]:
    """一个匹配条件 -> (``domain`` 或 ``ip``, Xray 语法的值)。"""
    cond = raw.strip()
    if not cond or len(cond) > MAX_CONDITION_LEN or _CTRL.search(cond):
        raise RouteError("invalid condition: {0}".format(cond[:60]))
    low = cond.lower()
    if low.startswith("geosite:"):
        return "domain", "geosite:" + _geosite(low[8:], catalog.geosite, low)
    if low.startswith("geoip:"):
        raise RouteError("geoip is not supported, use IP ranges")
    if low.startswith("ext:"):
        name, sep, value = cond[4:].partition(":")
        value = value.lower()
        ext = catalog.ext.get(name)
        if not sep or not _FILE_NAME.match(name) or ext is None:
            raise RouteError("unknown geodata file: {0}".format(cond[:80]))
        return "domain", f"ext:{name}:" + _geosite(value, ext["codes"], cond)
    if low.startswith(("full:", "domain:", "keyword:")):
        kind, _, value = low.partition(":")
        if kind == "keyword":
            if not re.fullmatch(r"[a-z0-9.-]{2,63}", value):
                raise RouteError("invalid condition: {0}".format(cond[:60]))
            return "domain", f"keyword:{value}"
        return "domain", f"{kind}:{norm_host(value)}"
    if re.fullmatch(r"[0-9a-f:.]+(/\d{1,3})?", low) and (low.count(".") == 3 or ":" in low):
        return "ip", _public_net(low)
    return "domain", f"domain:{norm_host(low)}"


@dataclass
class Rule:
    name: str
    enabled: bool
    conditions: list[str]


def parse_rules(raw: list[dict[str, Any]], catalog: Catalog, max_rules: int) -> tuple[list[Rule], list[str], list[str]]:
    """校验规则列表，返回 (规范化的规则, 域名条件, IP 条件)；停用的规则不进入后两项。"""
    if len(raw) > max_rules:
        raise RouteError("too many rules (max {0})".format(max_rules))
    rules: list[Rule] = []
    domains: list[str] = []
    ips: list[str] = []
    for i, item in enumerate(raw):
        name = str(item.get("name") or "").strip()
        if len(name) > MAX_NAME_LEN or _CTRL.search(name.replace(" ", "")):
            raise RouteError("invalid rule name", ("rules", i, "name"))
        conds = [str(c) for c in item.get("conditions") or [] if str(c).strip()]
        if not conds:
            raise RouteError("rule has no conditions", ("rules", i, "conditions"))
        if len(conds) > MAX_CONDITIONS:
            raise RouteError("too many conditions (max {0})".format(MAX_CONDITIONS), ("rules", i, "conditions"))
        clean: list[str] = []
        for j, cond in enumerate(conds):
            try:
                kind, value = parse_condition(cond, catalog)
            except RouteError as exc:
                raise RouteError(exc.msg, ("rules", i, "conditions", j)) from None
            clean.append(cond.strip())
            if item.get("enabled", True):
                (domains if kind == "domain" else ips).append(value)
        rules.append(Rule(name, bool(item.get("enabled", True)), list(dict.fromkeys(clean))))
    return rules, list(dict.fromkeys(domains)), list(dict.fromkeys(ips))


__all__ = [
    "MAX_CONDITIONS",
    "Outbound",
    "RouteError",
    "Rule",
    "parse_condition",
    "parse_outbound",
    "parse_rules",
]
