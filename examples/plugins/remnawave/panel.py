"""Remnawave 面板的 HTTP 客户端（API 3.4+）。

用户用数字 ``id`` 访问（``/api/users/{id}``），节点 Xray 配置里客户端的
``email`` 等于 ``str(id)``。响应包在 ``{"response": ...}`` 里，错误是
``{"message", "errorCode"}``。

面板地址和令牌取自 ``remnawave_vpn.lua`` 的脚本设置，只需要配置一处。
"""

from __future__ import annotations

import asyncio
import time
from typing import Any
from urllib.parse import quote

import httpx

CONNECTION_JOB_POLL = 0.5
CONNECTION_JOB_TIMEOUT = 20.0


class PanelError(Exception):
    def __init__(self, status: int, message: str, code: str = "") -> None:
        super().__init__(f"{status} {code} {message}".strip())
        self.status = status
        self.code = code
        self.message = message


class PanelAuthError(PanelError):
    """面板拒绝了令牌（过期、被吊销或权限不足）。"""


class PanelNotConfigured(RuntimeError):
    pass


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
        # 面板不在反向代理后面时，只接受带这两个头的请求（否则以“非 https 连接”拒绝）。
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

    async def get_user(self, user_id: int) -> dict:
        return await self._call("GET", f"/api/users/{int(user_id)}")

    async def enable_user(self, user_id: int) -> None:
        await self._toggle(user_id, "enable", "A030")

    async def disable_user(self, user_id: int) -> None:
        await self._toggle(user_id, "disable", "A029")

    async def _toggle(self, user_id: int, action: str, already: str) -> None:
        try:
            await self._call("POST", f"/api/users/{int(user_id)}/actions/{action}", json={})
        except PanelError as exc:
            if exc.code != already:
                raise

    async def ping(self) -> float:
        started = time.monotonic()
        await self._call("GET", "/api/users", params={"start": 0, "size": 1})
        return time.monotonic() - started

    # --- 设备（HWID）和连接 ------------------------------------------

    async def user_devices(self, user_id: int) -> list[dict]:
        data = await self._call("GET", f"/api/hwid/devices/{int(user_id)}")
        return list((data or {}).get("devices") or [])

    async def delete_device(self, user_id: int, hwid: str) -> None:
        await self._call("POST", "/api/hwid/devices/delete", json={"userId": int(user_id), "hwid": hwid})

    async def delete_all_devices(self, user_id: int) -> None:
        await self._call("POST", "/api/hwid/devices/delete-all", json={"userId": int(user_id)})

    async def user_connections(self, user_id: int) -> list[dict]:
        """当前连接：面板向各节点收集，是异步任务，先提交再取结果。"""
        job = await self._call("POST", f"/api/connections/by-user/{int(user_id)}")
        job_id = str((job or {}).get("jobId") or "")
        if not job_id:
            raise PanelError(502, "panel returned no job id")
        deadline = time.monotonic() + CONNECTION_JOB_TIMEOUT
        while True:
            state = await self._call("GET", f"/api/connections/by-user/{quote(job_id, safe='')}")
            if state.get("isFailed"):
                raise PanelError(502, "panel failed to collect connections")
            if state.get("isCompleted"):
                return list(((state.get("result") or {}).get("nodes")) or [])
            if time.monotonic() > deadline:
                raise PanelError(504, "panel did not collect connections in time")
            await asyncio.sleep(CONNECTION_JOB_POLL)

    async def drop_user_connections(self, user_id: int) -> None:
        await self._call(
            "POST",
            "/api/connections/drop",
            json={"dropBy": {"by": "userIds", "userIds": [int(user_id)]}, "targetNodes": {"target": "allNodes"}},
        )

    # --- 节点、配置模板 ----------------------------------------

    async def nodes(self) -> list[dict]:
        return list(await self._call("GET", "/api/nodes") or [])

    async def config_profiles(self) -> list[dict]:
        data = await self._call("GET", "/api/config-profiles")
        return list((data or {}).get("configProfiles") or [])

    # --- 片段（snippets） ---------------------------------------------

    async def snippets(self) -> dict[str, list]:
        data = await self._call("GET", "/api/snippets")
        return {s["name"]: list(s.get("snippet") or []) for s in (data or {}).get("snippets") or []}

    async def save_snippet(self, name: str, items: list[dict], *, exists: bool) -> None:
        method = "PATCH" if exists else "POST"
        await self._call(method, "/api/snippets", json={"name": name, "snippet": items})

    async def sync_snippet(self, name: str) -> None:
        """让引用这个片段的配置模板下发到节点（3.4.x 起更新片段不会自动下发）。"""
        await self._call("POST", "/api/snippets/actions/sync", json={"name": name})


__all__ = [
    "PanelAuthError",
    "PanelError",
    "PanelNotConfigured",
    "RemnawaveClient",
]
