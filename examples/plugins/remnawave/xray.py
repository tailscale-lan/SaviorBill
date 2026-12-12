"""生成规则的 Xray 条目（按 Xray 最新版的配置格式），并写进面板的片段。

插件生成的条目都带 ``sb_`` 前缀（出站的 ``tag`` 和规则的 ``ruleTag``）。
写入时只替换这类条目，片段里手写的条目保持原样，并排在插件条目前面。
"""

from __future__ import annotations

import asyncio
import ipaddress
import socket
from typing import Any

from .rules import Outbound, RouteError

PREFIX = "sb_"
# 面板不接受空片段，没有任何条目时放一个占位：出站是黑洞，规则只匹配不存在的用户。
PLACEHOLDER_TAG = f"{PREFIX}placeholder"
PLACEHOLDER_OUTBOUND = {"tag": PLACEHOLDER_TAG, "protocol": "blackhole"}
PLACEHOLDER_RULE = {"ruleTag": PLACEHOLDER_TAG, "user": [PLACEHOLDER_TAG], "outboundTag": PLACEHOLDER_TAG}


def tag_for(usvc_id: int) -> str:
    """出站标签 ``sb_<订单号>``：插件靠 ``sb_`` 前缀区分自己写的条目和手写的条目。"""
    return f"{PREFIX}{usvc_id}"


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
        settings: dict[str, Any] = {"address": ip, "port": ob.port}
        if ob.data.get("user"):
            settings.update(user=ob.data["user"], **{"pass": ob.data["pass"]})
        return {"tag": tag, "protocol": "socks", "settings": settings}
    if ob.kind == "shadowsocks":
        return {
            "tag": tag,
            "protocol": "shadowsocks",
            "settings": {"address": ip, "port": ob.port, "method": ob.data["method"], "password": ob.data["password"]},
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
        if ob.data.get("keepalive"):
            peer["keepAlive"] = ob.data["keepalive"]
        settings = {
            "secretKey": ob.data["secret_key"],
            "address": ob.data["address"],
            "peers": [peer],
            "mtu": ob.data.get("mtu") or 1280,
            # 节点通常跑在容器里，没有创建 TUN 的权限，用 Xray 的用户态网络栈。
            "noKernelTun": True,
        }
        if ob.data.get("reserved"):
            settings["reserved"] = ob.data["reserved"]
        if ob.data.get("dns"):
            settings["remoteDNS"] = ob.data["dns"]
        return {"tag": tag, "protocol": "wireguard", "settings": settings}
    raise RouteError("unsupported outbound type")


def build_rules(tag: str, email: str, domains: list[str], ips: list[str]) -> list[dict[str, Any]]:
    # Xray 一条规则里的条件是“与”关系，所以域名和 IP 分成两条规则。
    # user 对应节点上客户端的 email，即面板用户 id。
    rules = []
    if domains:
        rules.append({"ruleTag": f"{tag}_d", "user": [email], "domain": domains, "outboundTag": tag})
    if ips:
        rules.append({"ruleTag": f"{tag}_i", "user": [email], "ip": ips, "outboundTag": tag})
    return rules


def _ours(item: Any, *keys: str) -> bool:
    return isinstance(item, dict) and any(str(item.get(k) or "").startswith(PREFIX) for k in keys)


def has_ours(items: list[Any]) -> bool:
    """片段里是否有插件写的条目（含占位条目）。"""
    return any(_ours(i, "tag", "ruleTag", "outboundTag") for i in items)


def merge(current: list[Any], ours: list[dict], placeholder: dict) -> list[Any]:
    """新的片段内容：保留手写条目，替换 ``sb_`` 条目。

    手写条目始终排在前面：管理员手写的规则先于用户规则匹配。
    """
    kept = [i for i in current if not _ours(i, "tag", "ruleTag", "outboundTag")]
    return [*kept, *ours] or [placeholder]


__all__ = [
    "PLACEHOLDER_OUTBOUND",
    "PLACEHOLDER_RULE",
    "PLACEHOLDER_TAG",
    "PREFIX",
    "build_outbound",
    "build_rules",
    "has_ours",
    "merge",
    "resolve_public",
    "tag_for",
]
