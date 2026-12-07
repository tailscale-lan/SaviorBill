"""geosite / geoip 代码目录：用来校验用户规则，也给前台输入框做联想。

做法参考 Remnawave 配置编辑器：未知的代码在节点上会让 Xray 启动失败，所以
只接受 .dat 文件里真实存在的代码。这里不跑 Xray，而是直接解析 .dat
（protobuf）取出代码和 ``@`` 属性：

* geosite.dat / geoip.dat 地址在插件设置里，默认与 Xray 发行包同源；
* ``ext:<文件>:<代码>`` 用的外部文件取自面板配置模板的 ``geodata.assets``，
  即节点实际下载的文件。

目录缓存在 Valkey 里，24 小时刷新一次。
"""

from __future__ import annotations

import asyncio
import json
import logging
from dataclasses import dataclass, field
from typing import TYPE_CHECKING, Any

import httpx

if TYPE_CHECKING:
    import valkey.asyncio as valkey

    from .panel import RemnawaveClient
    from .settings import Settings

log = logging.getLogger("saviorbill.plugins.remnawave.geodata")

CACHE_KEY = "plugin:remnawave:geodata"
CACHE_TTL = 24 * 3600
MAX_FILE_BYTES = 64 * 1024 * 1024


class GeoDataError(RuntimeError):
    pass


# --- protobuf ---------------------------------------------------------------


def _varint(buf: bytes, pos: int) -> tuple[int, int]:
    out = shift = 0
    while True:
        if pos >= len(buf):
            raise GeoDataError("truncated varint")
        b = buf[pos]
        pos += 1
        out |= (b & 0x7F) << shift
        if b < 0x80:
            return out, pos
        shift += 7
        if shift > 63:
            raise GeoDataError("varint is too long")


def _fields(buf: bytes):
    pos = 0
    while pos < len(buf):
        key, pos = _varint(buf, pos)
        num, wire = key >> 3, key & 7
        if wire == 0:
            val, pos = _varint(buf, pos)
        elif wire == 2:
            size, pos = _varint(buf, pos)
            if pos + size > len(buf):
                raise GeoDataError("truncated field")
            val, pos = buf[pos : pos + size], pos + size
        elif wire == 1:
            val, pos = buf[pos : pos + 8], pos + 8
        elif wire == 5:
            val, pos = buf[pos : pos + 4], pos + 4
        else:
            raise GeoDataError(f"unsupported wire type {wire}")
        yield num, wire, val


def parse_dat(data: bytes) -> tuple[str, dict[str, list[str]]]:
    """返回 (类型, {代码: [属性]})；类型是 ``site``（域名列表）或 ``ip``（网段列表）。

    两种文件外层结构相同（``repeated entry = 1``，``country_code = 1``），
    区别在第 2 个字段：GeoSite 的 Domain 里 ``value = 2`` 是字符串，
    GeoIP 的 CIDR 里 ``prefix = 2`` 是整数。
    """
    kind = ""
    codes: dict[str, set[str]] = {}
    for num, wire, entry in _fields(data):
        if num != 1 or wire != 2:
            continue
        code = ""
        attrs: set[str] = set()
        for f, w, val in _fields(entry):
            if f == 1 and w == 2:
                code = val.decode("utf-8", "replace").lower()
            elif f == 2 and w == 2:
                for df, dw, dval in _fields(val):
                    if df == 2:
                        kind = kind or ("site" if dw == 2 else "ip")
                    elif df == 3 and dw == 2 and kind != "ip":
                        for af, aw, aval in _fields(dval):
                            if af == 1 and aw == 2:
                                attrs.add(aval.decode("utf-8", "replace").lower())
        if code:
            codes.setdefault(code, set()).update(attrs)
    if not codes:
        raise GeoDataError("no entries in the file")
    return kind or "site", {c: sorted(a) for c, a in codes.items()}


# --- 目录 ---------------------------------------------------------------------


@dataclass
class Catalog:
    geosite: dict[str, list[str]] = field(default_factory=dict)
    geoip: list[str] = field(default_factory=list)
    # 文件名 -> {"kind": "site" | "ip", "codes": {代码: [属性]}}
    ext: dict[str, dict[str, Any]] = field(default_factory=dict)
    errors: list[str] = field(default_factory=list)

    def to_json(self) -> dict[str, Any]:
        return {"geosite": self.geosite, "geoip": self.geoip, "ext": self.ext, "errors": self.errors}

    @classmethod
    def from_json(cls, data: dict[str, Any]) -> Catalog:
        return cls(
            geosite=dict(data.get("geosite") or {}),
            geoip=list(data.get("geoip") or []),
            ext=dict(data.get("ext") or {}),
            errors=list(data.get("errors") or []),
        )

    def suggestions(self) -> dict[str, Any]:
        """前台联想用的精简列表。"""
        return {
            "geosite": sorted(self.geosite),
            "geosite_attrs": sorted({a for attrs in self.geosite.values() for a in attrs}),
            "geoip": sorted(self.geoip),
            "ext": {name: {"kind": f["kind"], "codes": sorted(f["codes"])} for name, f in sorted(self.ext.items())},
        }


async def _download(url: str, transport: httpx.AsyncBaseTransport | None) -> bytes:
    async with httpx.AsyncClient(timeout=60, follow_redirects=True, transport=transport) as client:
        async with client.stream("GET", url) as resp:
            if resp.status_code != 200:
                raise GeoDataError(f"HTTP {resp.status_code}")
            chunks, size = [], 0
            async for chunk in resp.aiter_bytes():
                size += len(chunk)
                if size > MAX_FILE_BYTES:
                    raise GeoDataError("file is too large")
                chunks.append(chunk)
    return b"".join(chunks)


async def _load(url: str, transport: httpx.AsyncBaseTransport | None) -> tuple[str, dict[str, list[str]]]:
    data = await _download(url, transport)
    return await asyncio.to_thread(parse_dat, data)


def ext_assets(profiles: list[dict]) -> dict[str, str]:
    """配置模板里节点要下载的外部 .dat 文件：{文件名: 地址}。"""
    out: dict[str, str] = {}
    for profile in profiles:
        assets = ((profile.get("config") or {}).get("geodata") or {}).get("assets") or []
        for asset in assets:
            if isinstance(asset, dict) and asset.get("file") and asset.get("url"):
                out.setdefault(str(asset["file"]), str(asset["url"]))
    return out


async def build_catalog(
    cfg: Settings, client: RemnawaveClient, transport: httpx.AsyncBaseTransport | None = None
) -> Catalog:
    cat = Catalog()
    for label, url in (("geosite.dat", cfg.geosite_url), ("geoip.dat", cfg.geoip_url)):
        try:
            _, codes = await _load(url, transport)
        except (GeoDataError, httpx.HTTPError) as exc:
            cat.errors.append(f"{label}: {exc}")
            continue
        if label == "geosite.dat":
            cat.geosite = codes
        else:
            cat.geoip = sorted(codes)
    for name, url in ext_assets(await client.config_profiles()).items():
        try:
            kind, codes = await _load(url, transport)
        except (GeoDataError, httpx.HTTPError) as exc:
            cat.errors.append(f"{name}: {exc}")
            continue
        cat.ext[name] = {"kind": kind, "codes": codes}
    for err in cat.errors:
        log.warning("geodata: %s", err)
    return cat


async def get_catalog(
    vk: valkey.Valkey, cfg: Settings, client: RemnawaveClient, *, refresh: bool = False
) -> Catalog:
    if not refresh:
        raw = await vk.get(CACHE_KEY)
        if raw:
            return Catalog.from_json(json.loads(raw))
    cat = await build_catalog(cfg, client)
    if not cat.geosite and not cat.geoip:
        # 两个基础文件都没下载成功时不缓存，下次再试。
        raise GeoDataError("; ".join(cat.errors) or "geodata is unavailable")
    await vk.set(CACHE_KEY, json.dumps(cat.to_json()), ex=CACHE_TTL)
    return cat


__all__ = ["Catalog", "GeoDataError", "build_catalog", "ext_assets", "get_catalog", "parse_dat"]
