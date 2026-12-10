"""ALTCHA 兼容的工作量证明人机验证（https://altcha.org/docs/server-integration/）。

服务端出题：随机 ``salt``（带过期时间）和随机数 ``number``，
``challenge = sha256(salt + number)``，再用 HMAC 签名；浏览器从 0 开始逐个尝试，
找到 ``number`` 后把题目和答案一起交回。题目由签名保证没被篡改，不用存服务端；
用过的题目记在 Valkey 里，防止同一个答案反复使用。
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import secrets
import time
from typing import Any
from urllib.parse import parse_qs

import valkey.asyncio as valkey

ALGORITHM = "SHA-256"
USED_PREFIX = "plugin:antiabuse:altcha:used:"
# 答案太长说明不是本插件出的题，直接拒绝，避免解析大块数据。
MAX_PAYLOAD_LEN = 1024


class CaptchaError(Exception):
    """答案无效、过期或已用过。"""


def _sha256(text: str) -> str:
    return hashlib.sha256(text.encode()).hexdigest()


def _sign(key: bytes, challenge: str) -> str:
    return hmac.new(key, challenge.encode(), hashlib.sha256).hexdigest()


def create_challenge(key: bytes, max_number: int, ttl_sec: int) -> dict[str, Any]:
    """出一道题，格式与 ALTCHA 小组件的 ``challengeurl`` 响应一致。"""
    expires = int(time.time()) + ttl_sec
    salt = f"{secrets.token_hex(12)}?expires={expires}"
    number = secrets.randbelow(max_number + 1)
    challenge = _sha256(f"{salt}{number}")
    return {
        "algorithm": ALGORITHM,
        "challenge": challenge,
        "maxnumber": max_number,
        "salt": salt,
        "signature": _sign(key, challenge),
    }


def _decode(payload: str) -> dict[str, Any]:
    if not payload or len(payload) > MAX_PAYLOAD_LEN:
        raise CaptchaError("bad payload")
    try:
        data = json.loads(base64.b64decode(payload, validate=True))
    except (ValueError, TypeError) as exc:
        raise CaptchaError("bad payload") from exc
    if not isinstance(data, dict):
        raise CaptchaError("bad payload")
    return data


def _expires(salt: str) -> int | None:
    _, _, query = salt.partition("?")
    raw = parse_qs(query).get("expires")
    try:
        return int(raw[0]) if raw else None
    except ValueError:
        return None


def check_solution(key: bytes, payload: str, now: float | None = None) -> str:
    """校验答案，返回题目（``challenge``）用于防重放；无效时抛 ``CaptchaError``。"""
    data = _decode(payload)
    algorithm, challenge = data.get("algorithm"), data.get("challenge")
    salt, signature, number = data.get("salt"), data.get("signature"), data.get("number")
    if algorithm != ALGORITHM or not all(isinstance(v, str) for v in (challenge, salt, signature)):
        raise CaptchaError("bad payload")
    if not isinstance(number, int) or isinstance(number, bool) or number < 0:
        raise CaptchaError("bad payload")
    expires = _expires(salt)
    if expires is None or expires < (now if now is not None else time.time()):
        raise CaptchaError("expired")
    if not hmac.compare_digest(_sha256(f"{salt}{number}"), challenge):
        raise CaptchaError("wrong answer")
    if not hmac.compare_digest(_sign(key, challenge), signature):
        raise CaptchaError("bad signature")
    return challenge


async def consume(vk: valkey.Valkey, challenge: str, ttl_sec: int) -> None:
    """把题目标记为已用；已用过时抛 ``CaptchaError``。"""
    if not await vk.set(USED_PREFIX + challenge, "1", nx=True, ex=ttl_sec):
        raise CaptchaError("already used")


__all__ = ["CaptchaError", "check_solution", "consume", "create_challenge"]
