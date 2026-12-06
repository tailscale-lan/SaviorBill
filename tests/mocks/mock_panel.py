"""订阅面板 API（Remnawave 3.4.3，计费系统用到的部分）的模拟实现，供集成测试使用。
状态保存在内存里；``GET /mock/state`` 用于断言，``PATCH /mock/users/{id}`` 模拟
“在面板上”修改用户。

    python -m uvicorn mock_panel:app --host 0.0.0.0 --port 3000
"""

from __future__ import annotations

import base64
import json
import os
import secrets
import time
import uuid
from typing import Any

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse, PlainTextResponse

TOKEN = os.getenv(
    "MOCK_PANEL_TOKEN",
    "x." + base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 90 * 86400}).encode()).decode().rstrip("=")
    + ".sig",
)
# 模拟配置校验失败：带这些标签的 outbound“校验不通过”。
REJECT_TAGS = set(filter(None, os.getenv("MOCK_PANEL_REJECT_TAGS", "").split(",")))

users: dict[int, dict[str, Any]] = {}
profiles: dict[str, dict[str, Any]] = {
    "11111111-1111-1111-1111-111111111111": {
        "uuid": "11111111-1111-1111-1111-111111111111",
        "name": "Default-Profile",
        "config": {
            "log": {"loglevel": "warning"},
            "inbounds": [{"tag": "VLESS_REALITY", "protocol": "vless", "port": 443, "settings": {"clients": []}}],
            "outbounds": [{"tag": "DIRECT", "protocol": "freedom"}, {"tag": "BLOCK", "protocol": "blackhole"}],
            "routing": {"rules": [{"type": "field", "ip": ["geoip:private"], "outboundTag": "BLOCK"}]},
        },
    }
}
counter = {"id": 0, "profile_updates": 0}

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"message": message, "errorCode": code, "statusCode": status}, status_code=status)


def ok(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse({"response": data}, status_code=status)


@app.middleware("http")
async def auth(request: Request, call_next):
    path = request.url.path
    if path.startswith(("/api/sub/", "/mock/")) or path == "/health":
        return await call_next(request)
    if request.headers.get("authorization") != f"Bearer {TOKEN}":
        return err(401, "A001", "Unauthorized")
    if request.headers.get("x-forwarded-proto") != "https":
        return err(400, "A002", "Reverse proxy and HTTPS are required")
    return await call_next(request)


def _user_view(u: dict[str, Any]) -> dict[str, Any]:
    return {**u, "userTraffic": dict(u["userTraffic"])}


@app.post("/api/users")
async def create_user(body: dict[str, Any]) -> JSONResponse:
    if any(u["username"] == body["username"] for u in users.values()):
        return err(400, "A019", "User username already exists")
    counter["id"] += 1
    uid = counter["id"]
    users[uid] = {
        "id": uid,
        "uuid": str(uuid.uuid4()),
        "shortUuid": secrets.token_urlsafe(12),
        "username": body["username"],
        "status": body.get("status", "ACTIVE"),
        "trafficLimitBytes": body.get("trafficLimitBytes", 0),
        "trafficLimitStrategy": body.get("trafficLimitStrategy", "NO_RESET"),
        "expireAt": body.get("expireAt"),
        "hwidDeviceLimit": body.get("hwidDeviceLimit"),
        "activeInternalSquads": body.get("activeInternalSquads", []),
        "lastTrafficResetAt": None,
        "createdAt": time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime()),
        "userTraffic": {"usedTrafficBytes": 0, "onlineAt": None},
    }
    return ok(_user_view(users[uid]), 201)


@app.patch("/api/users")
async def update_user(body: dict[str, Any]) -> JSONResponse:
    u = users.get(int(body.get("id", 0)))
    if u is None:
        return err(404, "A025", "User not found")
    for k, v in body.items():
        if k != "id":
            u[k] = v
    return ok(_user_view(u))


@app.get("/api/users")
async def list_users(start: int = 0, size: int = 25) -> JSONResponse:
    rows = list(users.values())[start : start + min(size, 1000)]
    return ok({"users": [_user_view(u) for u in rows], "total": len(users)})


@app.get("/api/users/by-username/{username}")
async def by_username(username: str) -> JSONResponse:
    for u in users.values():
        if u["username"] == username:
            return ok(_user_view(u))
    return err(404, "A025", "User not found")


@app.get("/api/users/{uid}")
async def get_user(uid: int) -> JSONResponse:
    u = users.get(uid)
    return ok(_user_view(u)) if u else err(404, "A025", "User not found")


@app.delete("/api/users/{uid}")
async def delete_user(uid: int) -> JSONResponse:
    if users.pop(uid, None) is None:
        return err(404, "A025", "User not found")
    return ok({"isDeleted": True})


@app.post("/api/users/{uid}/actions/{action}")
async def user_action(uid: int, action: str) -> JSONResponse:
    u = users.get(uid)
    if u is None:
        return err(404, "A025", "User not found")
    if action == "disable":
        if u["status"] == "DISABLED":
            return err(400, "A029", "User already disabled")
        u["status"] = "DISABLED"
    elif action == "enable":
        if u["status"] == "ACTIVE":
            return err(400, "A030", "User already enabled")
        u["status"] = "ACTIVE"
    elif action == "reset-traffic":
        u["userTraffic"]["usedTrafficBytes"] = 0
        u["lastTrafficResetAt"] = time.strftime("%Y-%m-%dT%H:%M:%S.000Z", time.gmtime())
    elif action == "revoke":
        u["shortUuid"] = secrets.token_urlsafe(12)
    return ok(_user_view(u))


@app.get("/api/config-profiles")
async def list_profiles() -> JSONResponse:
    return ok({"total": len(profiles), "configProfiles": list(profiles.values())})


@app.get("/api/config-profiles/{puid}")
async def get_profile(puid: str) -> JSONResponse:
    p = profiles.get(puid)
    return ok(p) if p else err(404, "A100", "Config profile not found")


@app.patch("/api/config-profiles")
async def update_profile(body: dict[str, Any]) -> JSONResponse:
    p = profiles.get(body.get("uuid", ""))
    if p is None:
        return err(404, "A100", "Config profile not found")
    config = body["config"]
    if any(o.get("tag") in REJECT_TAGS for o in config.get("outbounds") or []):
        return err(400, "A101", "Config validation error")
    p["config"] = config
    counter["profile_updates"] += 1
    return ok(p)


@app.get("/api/sub/{short_uuid}")
@app.get("/api/sub/{short_uuid}/{client_type}")
async def subscription(short_uuid: str, request: Request, client_type: str | None = None):
    for u in users.values():
        if u["shortUuid"] == short_uuid:
            if u["status"] != "ACTIVE":
                return PlainTextResponse("", status_code=404)
            body = base64.b64encode(f"vless://{u['uuid']}@node.example.net:443#node-1".encode())
            return PlainTextResponse(
                body.decode(),
                headers={
                    "subscription-userinfo": f"upload=0; download={u['userTraffic']['usedTrafficBytes']}; "
                    f"total={u['trafficLimitBytes']}; expire=0",
                    "profile-title": "base64:" + base64.b64encode("订阅".encode()).decode(),
                    "support-url": "https://panel.internal.example/support",
                    "x-powered-by": "Remnawave",
                    "x-seen-hwid": request.headers.get("x-hwid", ""),
                },
            )
    return PlainTextResponse("", status_code=404)


@app.put("/mock/reject-tags")
async def set_reject_tags(body: list[str]) -> list[str]:
    """设置会让“面板”拒绝配置的出口标签（模拟 xray 校验出错）。"""
    REJECT_TAGS.clear()
    REJECT_TAGS.update(body)
    return sorted(REJECT_TAGS)


@app.get("/mock/state")
async def state() -> dict[str, Any]:
    return {"users": list(users.values()), "profiles": list(profiles.values()), "counter": counter, "token": TOKEN}


@app.patch("/mock/users/{uid}")
async def mock_patch_user(uid: int, body: dict[str, Any]) -> dict[str, Any]:
    u = users[uid]
    traffic = body.pop("usedTrafficBytes", None)
    if traffic is not None:
        u["userTraffic"]["usedTrafficBytes"] = traffic
    u.update(body)
    return u


@app.get("/health")
async def health() -> dict[str, bool]:
    return {"ok": True}
