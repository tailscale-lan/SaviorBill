"""插件在服务端调用易支付 V2 接口时使用的协议实现（买家投诉）。

签名规则与 ``examples/lua/payments/epay_payment.lua`` 相同：除 ``sign``/``sign_type``
外的非空字段按键名排序，以 ``k=v`` 用 ``&`` 连接，SHA256withRSA 签名。
"""

from __future__ import annotations

import base64
import json
import re
import time
from typing import Any

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import padding, rsa

UA = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
    "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
)


# 网关没有这个接口时常见的回应（如 CowPay 的 V2 只实现了下单和查单）。
_UNSUPPORTED = re.compile(r"不支持|不存在|未开放|unsupported|not support|not found|no route", re.IGNORECASE)


class EpayError(Exception):
    """调用网关出错（网络、响应码、签名）。"""


class EpayUnsupported(EpayError):
    """网关没有实现这个接口。"""


def php_str(value: Any) -> str | None:
    """JSON 值转成字符串，与 PHP 服务端签名时的写法一致。"""
    if value is None or isinstance(value, (dict, list)):
        return None
    if isinstance(value, bool):
        return "1" if value else ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value)


def sign_content(params: dict[str, Any]) -> str:
    pairs = []
    for key in sorted(params):
        if key in ("sign", "sign_type"):
            continue
        val = php_str(params[key])
        if val is None or not val.strip():
            continue
        pairs.append(f"{key}={val}")
    return "&".join(pairs)


def _pem(raw: str, label: str) -> bytes:
    text = raw.replace("\\n", "\n").replace("\r", "").strip()
    if "-----BEGIN " in text:
        return text.encode()
    body = re.sub(r"\s+", "", text)
    lines = "\n".join(body[i : i + 64] for i in range(0, len(body), 64))
    return f"-----BEGIN {label}-----\n{lines}\n-----END {label}-----\n".encode()


def load_private_key(raw: str) -> rsa.RSAPrivateKey:
    for label in ("PRIVATE KEY", "RSA PRIVATE KEY"):
        try:
            key = serialization.load_pem_private_key(_pem(raw, label), password=None)
        except ValueError:
            continue
        if isinstance(key, rsa.RSAPrivateKey):
            return key
    raise EpayError("cannot parse the merchant private key")


def load_public_key(raw: str) -> rsa.RSAPublicKey:
    for label in ("PUBLIC KEY", "RSA PUBLIC KEY"):
        try:
            key = serialization.load_pem_public_key(_pem(raw, label))
        except ValueError:
            continue
        if isinstance(key, rsa.RSAPublicKey):
            return key
    raise EpayError("cannot parse the platform public key")


def rsa_sign(private_key: str, params: dict[str, Any]) -> dict[str, Any]:
    key = load_private_key(private_key)
    sig = key.sign(sign_content(params).encode(), padding.PKCS1v15(), hashes.SHA256())
    return {**params, "sign": base64.b64encode(sig).decode(), "sign_type": "RSA"}


def rsa_verify(public_key: str, params: dict[str, Any]) -> bool:
    sign = str(params.get("sign") or "").strip()
    if not sign or str(params.get("sign_type") or "").upper() != "RSA":
        return False
    try:
        raw = base64.b64decode(sign, validate=True)
        load_public_key(public_key).verify(
            raw, sign_content(params).encode(), padding.PKCS1v15(), hashes.SHA256()
        )
    except (InvalidSignature, ValueError):
        return False
    return True


def decode_body(body: str) -> dict[str, Any]:
    try:
        data = json.loads(body)
        if isinstance(data, str):
            data = json.loads(data)
    except json.JSONDecodeError as exc:
        raise EpayError("gateway returned non-JSON") from exc
    if not isinstance(data, dict):
        raise EpayError("gateway returned a non-object JSON")
    return data


class EpayV2Client:
    """向 V2 网关 ``/api/...`` 发送带签名的 POST 请求。"""

    def __init__(
        self,
        gateway: str,
        pid: str,
        private_key: str,
        public_key: str,
        *,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        if not gateway.startswith("https://"):
            raise EpayError("gateway URL must start with https://")
        self.gateway = gateway.rstrip("/")
        self.pid = str(pid)
        self.private_key = private_key
        self.public_key = public_key
        self.transport = transport

    async def call(self, path: str, params: dict[str, Any]) -> dict[str, Any]:
        signed = rsa_sign(
            self.private_key, {**params, "pid": self.pid, "timestamp": str(int(time.time()))}
        )
        async with httpx.AsyncClient(
            timeout=15, transport=self.transport, headers={"User-Agent": UA}
        ) as client:
            try:
                resp = await client.post(self.gateway + path, data=signed)
            except httpx.HTTPError as exc:
                raise EpayError(f"gateway request failed: {type(exc).__name__}") from exc
        if resp.status_code == 404:
            raise EpayUnsupported(f"gateway has no {path}")
        if resp.status_code != 200:
            raise EpayError(f"gateway request failed (HTTP {resp.status_code})")
        data = decode_body(resp.text)
        code = php_str(data.get("code"))
        if code != "0":
            msg = php_str(data.get("msg")) or code
            if _UNSUPPORTED.search(msg or ""):
                raise EpayUnsupported(f"gateway does not support {path}: {msg}")
            raise EpayError(f"gateway error: {msg}")
        if not rsa_verify(self.public_key, data):
            raise EpayError("gateway response signature is invalid")
        return data

    async def complaints(self, *, begin_date: str, page_size: int = 50) -> list[dict[str, Any]]:
        """分页获取 ``begin_date``（yyyy-MM-dd）以来的全部投诉。"""
        rows: list[dict[str, Any]] = []
        page = 1
        while True:
            data = await self.call(
                "/api/complain/list",
                {"page_num": str(page), "page_size": str(page_size), "begin_date": begin_date},
            )
            payload = data.get("data")
            if isinstance(payload, str):
                payload = decode_body(payload)
            payload = payload if isinstance(payload, dict) else {}
            chunk = [r for r in payload.get("rows") or [] if isinstance(r, dict)]
            rows.extend(chunk)
            total = int(php_str(payload.get("total")) or 0)
            if not chunk or len(rows) >= total or page >= 20:
                return rows
            page += 1


__all__ = [
    "EpayError",
    "EpayUnsupported",
    "EpayV2Client",
    "decode_body",
    "php_str",
    "rsa_sign",
    "rsa_verify",
    "sign_content",
]
