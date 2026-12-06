"""Remnawave 面板的 HTTP 客户端（API 3.4.3+）。

从 3.x 开始用户用数字 ``id`` 访问（``/api/users/{id}``），节点 Xray 配置里
客户端的 ``email`` 等于 ``str(id)``。响应包在 ``{"response": ...}`` 里，
错误是 ``{"message", "errorCode"}``。
"""

from __future__ import annotations

import base64
import json
import time
from dataclasses import dataclass
from datetime import datetime
from typing import Any
from urllib.parse import quote

import httpx

# Remnawave 错误码（libs/contract/constants/errors/errors.ts）。
USERNAME_EXISTS = "A019"
USER_NOT_FOUND = "A025"
ALREADY_DISABLED = "A029"
ALREADY_ENABLED = "A030"

# 面板用来统计设备（HWID）的客户端请求头。
FORWARD_REQUEST_HEADERS = ("user-agent", "accept", "x-hwid", "x-device-os", "x-ver-os", "x-device-model")
# 可以原样返回给客户端的订阅响应头；其他响应头（包括面板设置里的自定义头）
# 可能暴露面板地址。
SUBSCRIPTION_RESPONSE_HEADERS = (
    "content-type",
    "subscription-userinfo",
    "subscription-refill-date",
    "profile-update-interval",
    "profile-title",
    "x-hwid-active",
    "x-hwid-not-supported",
    "x-hwid-max-devices-reached",
    "x-hwid-limit",
)


class PanelError(Exception):
    def __init__(self, status: int, message: str, code: str = "") -> None:
        super().__init__(f"{status} {code} {message}".strip())
        self.status = status
        self.code = code
        self.message = message


class PanelAuthError(PanelError):
    """面板拒绝了令牌（过期、被吊销或权限不足）。"""


def token_expires_at(token: str) -> datetime | None:
    """API 令牌的到期时间（JWT ``exp``），不校验签名。"""
    parts = token.split(".")
    if len(parts) != 3:
        return None
    try:
        payload = json.loads(base64.urlsafe_b64decode(parts[1] + "=" * (-len(parts[1]) % 4)))
        exp = payload.get("exp")
    except (ValueError, json.JSONDecodeError):
        return None
    if not isinstance(exp, (int, float)):
        return None
    from datetime import timezone

    return datetime.fromtimestamp(exp, tz=timezone.utc)


@dataclass
class SubscriptionResponse:
    status: int
    body: bytes
    headers: dict[str, str]


class RemnawaveClient:
    def __init__(
        self,
        base_url: str,
        token: str,
        *,
        timeout: float = 15,
        transport: httpx.AsyncBaseTransport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.token = token
        self.timeout = timeout
        self.transport = transport

    def _client(self) -> httpx.AsyncClient:
        # 没有反向代理时，面板只接受带这些请求头的请求
        # （否则会以“非 https 连接”为由拒绝）。
        return httpx.AsyncClient(
            base_url=self.base_url,
            timeout=self.timeout,
            transport=self.transport,
            headers={
                "Authorization": f"Bearer {self.token}",
                "X-Forwarded-Proto": "https",
                "X-Forwarded-For": "127.0.0.1",
            },
        )

    async def _call(self, method: str, path: str, **kwargs: Any) -> Any:
        async with self._client() as client:
            try:
                resp = await client.request(method, path, **kwargs)
            except httpx.HTTPError as exc:
                raise PanelError(0, f"panel unreachable: {type(exc).__name__}") from exc
        if resp.status_code in (401, 403):
            raise PanelAuthError(resp.status_code, "panel rejected the API token")
        try:
            data = resp.json()
        except ValueError:
            data = None
        if resp.status_code >= 400:
            msg = data.get("message") if isinstance(data, dict) else resp.text[:200]
            code = data.get("errorCode", "") if isinstance(data, dict) else ""
            raise PanelError(resp.status_code, str(msg), str(code))
        if isinstance(data, dict) and "response" in data:
            return data["response"]
        return data

    # --- 用户 -------------------------------------------------------

    async def get_user(self, user_id: int) -> dict | None:
        try:
            return await self._call("GET", f"/api/users/{int(user_id)}")
        except PanelError as exc:
            if exc.status == 404:
                return None
            raise

    async def get_user_by_username(self, username: str) -> dict | None:
        try:
            return await self._call("GET", f"/api/users/by-username/{quote(username, safe='')}")
        except PanelError as exc:
            if exc.status == 404:
                return None
            raise

    async def create_user(self, body: dict) -> dict:
        return await self._call("POST", "/api/users", json=body)

    async def update_user(self, body: dict) -> dict:
        return await self._call("PATCH", "/api/users", json=body)

    async def delete_user(self, user_id: int) -> None:
        try:
            await self._call("DELETE", f"/api/users/{int(user_id)}")
        except PanelError as exc:
            if exc.status != 404:
                raise

    async def _action(self, user_id: int, action: str, body: dict | None = None) -> dict | None:
        try:
            return await self._call("POST", f"/api/users/{int(user_id)}/actions/{action}", json=body or {})
        except PanelError as exc:
            if exc.code in (ALREADY_DISABLED, ALREADY_ENABLED):
                return None
            raise

    async def disable_user(self, user_id: int) -> None:
        await self._action(user_id, "disable")

    async def enable_user(self, user_id: int) -> None:
        await self._action(user_id, "enable")

    async def reset_traffic(self, user_id: int) -> None:
        await self._action(user_id, "reset-traffic")

    async def revoke_subscription(self, user_id: int) -> dict:
        """生成新的 shortUuid 和协议密码，旧链接随即失效。"""
        return await self._action(user_id, "revoke", {"revokeOnlyPasswords": False})

    async def list_users(self, start: int, size: int) -> tuple[list[dict], int]:
        data = await self._call("GET", "/api/users", params={"start": start, "size": size})
        users = data.get("users") if isinstance(data, dict) else None
        return list(users or []), int((data or {}).get("total") or 0)

    async def ping(self) -> float:
        started = time.monotonic()
        await self.list_users(0, 1)
        return time.monotonic() - started

    # --- Xray 配置档 ------------------------------------------

    async def list_config_profiles(self) -> list[dict]:
        data = await self._call("GET", "/api/config-profiles")
        if isinstance(data, dict):
            return list(data.get("configProfiles") or [])
        return list(data or [])

    async def get_config_profile(self, uuid: str) -> dict:
        return await self._call("GET", f"/api/config-profiles/{quote(uuid, safe='')}")

    async def update_config_profile(self, uuid: str, config: dict) -> dict:
        return await self._call("PATCH", "/api/config-profiles", json={"uuid": uuid, "config": config})

    # --- 订阅 -----------------------------------------------------------

    async def fetch_subscription(
        self, short_uuid: str, client_type: str | None, headers: dict[str, str], client_ip: str | None
    ) -> SubscriptionResponse:
        path = f"/api/sub/{quote(short_uuid, safe='')}"
        if client_type:
            path += f"/{quote(client_type, safe='')}"
        fwd = {k: v for k, v in headers.items() if k.lower() in FORWARD_REQUEST_HEADERS}
        async with httpx.AsyncClient(
            base_url=self.base_url, timeout=self.timeout, transport=self.transport
        ) as client:
            try:
                resp = await client.get(
                    path,
                    headers={
                        **fwd,
                        "X-Forwarded-Proto": "https",
                        "X-Forwarded-For": client_ip or "127.0.0.1",
                    },
                )
            except httpx.HTTPError as exc:
                raise PanelError(0, f"panel unreachable: {type(exc).__name__}") from exc
        out = {k: v for k, v in resp.headers.items() if k.lower() in SUBSCRIPTION_RESPONSE_HEADERS}
        return SubscriptionResponse(resp.status_code, resp.content, out)


__all__ = [
    "PanelAuthError",
    "PanelError",
    "RemnawaveClient",
    "SubscriptionResponse",
    "token_expires_at",
]
