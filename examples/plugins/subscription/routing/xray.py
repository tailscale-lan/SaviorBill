"""生成用户路由的 Xray 条目，并与面板配置档合并。

计费系统生成的条目都带 ``sb_`` 前缀（出口的 ``tag`` 和规则的 ``ruleTag``）。
合并时只删除这类条目，面板里手工写的出口和规则保持原样，顺序不变。
"""

from __future__ import annotations

import asyncio
import copy
import ipaddress
import socket
from typing import Any

from .parse import Outbound, RouteError

PREFIX = "sb_"


def tag_for(usvc_id: int) -> str:
    return f"{PREFIX}u{usvc_id}"


async def resolve_public(host: str) -> str:
    """出口 IP；域名解析出的所有地址都必须是公网地址，否则拒绝。"""
    try:
        ip = ipaddress.ip_address(host)
    except ValueError:
        ip = None
    if ip is not None:
        addrs = [ip]
    else:
        loop = asyncio.get_running_loop()
        try:
            infos = await asyncio.wait_for(
                loop.getaddrinfo(host, None, type=socket.SOCK_STREAM), timeout=5
            )
        except (OSError, asyncio.TimeoutError) as exc:
            raise RouteError("cannot resolve host: {0}".format(host)) from exc
        addrs = list(dict.fromkeys(ipaddress.ip_address(i[4][0]) for i in infos))
        if not addrs:
            raise RouteError("cannot resolve host: {0}".format(host))
    if not all(a.is_global for a in addrs):
        raise RouteError("outbound must be a public address")
    v4 = [a for a in addrs if a.version == 4]
    return str((v4 or addrs)[0])


def build_outbound(tag: str, ob: Outbound, ip: str) -> dict[str, Any]:
    if ob.kind == "socks":
        server: dict[str, Any] = {"address": ip, "port": ob.port}
        if ob.data.get("user"):
            server["users"] = [{"user": ob.data["user"], "pass": ob.data["pass"]}]
        return {"tag": tag, "protocol": "socks", "settings": {"servers": [server]}}
    if ob.kind == "shadowsocks":
        return {
            "tag": tag,
            "protocol": "shadowsocks",
            "settings": {
                "servers": [
                    {
                        "address": ip,
                        "port": ob.port,
                        "method": ob.data["method"],
                        "password": ob.data["password"],
                    }
                ]
            },
        }
    if ob.kind == "wireguard":
        endpoint = f"[{ip}]:{ob.port}" if ":" in ip else f"{ip}:{ob.port}"
        peer: dict[str, Any] = {
            "publicKey": ob.data["public_key"],
            "endpoint": endpoint,
            "allowedIPs": ["0.0.0.0/0", "::/0"],
        }
        if ob.data.get("preshared_key"):
            peer["preSharedKey"] = ob.data["preshared_key"]
        settings: dict[str, Any] = {
            "secretKey": ob.data["secret_key"],
            "address": ob.data["address"],
            "peers": [peer],
            "mtu": ob.data.get("mtu") or 1280,
        }
        if ob.data.get("reserved"):
            settings["reserved"] = ob.data["reserved"]
        return {"tag": tag, "protocol": "wireguard", "settings": settings}
    raise RouteError("unsupported outbound type")


def build_rules(tag: str, email: str, domains: list[str], ips: list[str]) -> list[dict[str, Any]]:
    # Xray 一条规则里的条件是“与”关系，所以域名和 IP 分成两条规则。
    # 用户对应面板里客户端的 email（即用户 id）。
    rules = []
    if domains:
        rules.append(
            {"type": "field", "ruleTag": f"{tag}_d", "user": [email], "domain": domains, "outboundTag": tag}
        )
    if ips:
        rules.append({"type": "field", "ruleTag": f"{tag}_i", "user": [email], "ip": ips, "outboundTag": tag})
    return rules


def _ours(item: Any, *keys: str) -> bool:
    return isinstance(item, dict) and any(str(item.get(k) or "").startswith(PREFIX) for k in keys)


def merge(config: dict[str, Any], outbounds: list[dict], rules: list[dict]) -> dict[str, Any]:
    """新的配置档：保留手工条目，替换 ``sb_`` 条目。

    出口加在末尾（第一个出口仍是默认出口），规则加在开头，
    让用户路由先于通用规则匹配。
    """
    cfg = copy.deepcopy(config)
    kept_out = [o for o in cfg.get("outbounds") or [] if not _ours(o, "tag")]
    cfg["outbounds"] = kept_out + outbounds
    routing = cfg.get("routing")
    if not isinstance(routing, dict):
        if not rules:
            return cfg
        routing = cfg["routing"] = {}
    kept_rules = [r for r in routing.get("rules") or [] if not _ours(r, "ruleTag", "outboundTag")]
    routing["rules"] = rules + kept_rules
    return cfg


__all__ = ["PREFIX", "build_outbound", "build_rules", "merge", "resolve_public", "tag_for"]
