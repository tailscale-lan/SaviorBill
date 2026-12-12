"""Remnawave 面板 API（3.4.x，remnawave_vpn.lua 和 remnawave 插件用到的部分）的模拟实现，
供集成测试使用。状态保存在内存里；``GET /mock/state`` 用于断言，``PATCH /mock/users/{id}``
模拟“在面板上”修改用户，``/mock/*.dat`` 是测试用的 geo 文件。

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
from fastapi.responses import JSONResponse, Response

TOKEN = os.getenv(
    "MOCK_PANEL_TOKEN",
    "x." + base64.urlsafe_b64encode(json.dumps({"exp": int(time.time()) + 90 * 86400}).encode()).decode().rstrip("=")
    + ".sig",
)
PUBLIC = os.getenv("MOCK_PANEL_PUBLIC", "http://mock-panel:3000")

users: dict[int, dict[str, Any]] = {}
profiles: dict[str, dict[str, Any]] = {
    "11111111-1111-1111-1111-111111111111": {
        "uuid": "11111111-1111-1111-1111-111111111111",
        "name": "Default-Profile",
        "config": {
            "log": {"loglevel": "warning"},
            "geodata": {
                "assets": [
                    {"file": "extra.dat", "url": f"{PUBLIC}/mock/extra.dat"},
                    {"file": "extraip.dat", "url": f"{PUBLIC}/mock/extraip.dat"},
                ]
            },
            "inbounds": [{"tag": "VLESS_REALITY", "protocol": "vless", "port": 443, "settings": {"clients": []}}],
            "outbounds": [{"tag": "DIRECT", "protocol": "freedom"}, {"snippet": "Out Users"}],
            "routing": {"rules": [{"snippet": "Routing Users"}, {"ip": ["geoip:private"], "outboundTag": "BLOCK"}]},
        },
    }
}
# 管理员在面板里手写的条目，插件写入时必须保留。
snippets: dict[str, list[dict[str, Any]]] = {
    "Out Users": [{"tag": "WARP", "protocol": "wireguard"}],
    "Routing Users": [{"domain": ["geosite:netflix"], "outboundTag": "WARP"}],
}
nodes: list[dict[str, Any]] = [
    {"uuid": "n1", "name": "HK-1", "isConnected": True, "isDisabled": False, "lastStatusMessage": None},
    {"uuid": "n2", "name": "JP-1", "isConnected": True, "isDisabled": False, "lastStatusMessage": None},
]
devices: dict[int, list[dict[str, Any]]] = {}
connections: dict[int, list[str]] = {}
jobs: dict[str, int] = {}
counter = {"id": 0, "snippet_syncs": 0, "drops": 0}

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def err(status: int, code: str, message: str) -> JSONResponse:
    return JSONResponse({"message": message, "errorCode": code, "statusCode": status}, status_code=status)


def ok(data: Any, status: int = 200) -> JSONResponse:
    return JSONResponse({"response": data}, status_code=status)


@app.middleware("http")
async def auth(request: Request, call_next):
    path = request.url.path
    if path.startswith("/mock/") or path == "/health":
        return await call_next(request)
    if request.headers.get("authorization") != f"Bearer {TOKEN}":
        return err(401, "A001", "Unauthorized")
    if request.headers.get("x-forwarded-proto") != "https":
        return err(400, "A002", "Reverse proxy and HTTPS are required")
    return await call_next(request)


def _user_view(u: dict[str, Any]) -> dict[str, Any]:
    return {**u, "userTraffic": dict(u["userTraffic"]), "subscriptionUrl": f"{PUBLIC}/api/sub/{u['shortUuid']}"}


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
        "externalSquadUuid": body.get("externalSquadUuid"),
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


@app.get("/api/snippets")
async def list_snippets() -> JSONResponse:
    return ok({"total": len(snippets), "snippets": [{"name": k, "snippet": v} for k, v in snippets.items()]})


def _check_snippet(body: dict[str, Any]) -> JSONResponse | None:
    items = body.get("snippet")
    if not isinstance(items, list) or not items or any(not isinstance(i, dict) or not i for i in items):
        return err(400, "A400", "Snippet must be a non-empty array of objects")
    return None


@app.post("/api/snippets")
async def create_snippet(body: dict[str, Any]) -> JSONResponse:
    if body.get("name") in snippets:
        return err(400, "A160", "Snippet already exists")
    if bad := _check_snippet(body):
        return bad
    snippets[body["name"]] = body["snippet"]
    return ok({"total": len(snippets), "snippets": []}, 201)


@app.patch("/api/snippets")
async def update_snippet(body: dict[str, Any]) -> JSONResponse:
    if body.get("name") not in snippets:
        return err(404, "A163", "Snippet not found")
    if bad := _check_snippet(body):
        return bad
    snippets[body["name"]] = body["snippet"]
    return ok({"total": len(snippets), "snippets": []})


@app.post("/api/snippets/actions/sync")
async def sync_snippet(body: dict[str, Any]) -> JSONResponse:
    counter["snippet_syncs"] += 1
    return ok({"eventSent": True})


@app.get("/api/nodes")
async def list_nodes() -> JSONResponse:
    return ok(nodes)


@app.get("/api/internal-squads")
async def internal_squads() -> JSONResponse:
    return ok({"total": 1, "internalSquads": [{"uuid": "22222222-2222-2222-2222-222222222222", "name": "Default-Squad"}]})


@app.get("/api/external-squads")
async def external_squads() -> JSONResponse:
    return ok({"total": 1, "externalSquads": [{"uuid": "33333333-3333-3333-3333-333333333333", "name": "Default-Template"}]})


@app.get("/api/hwid/devices/{uid}")
async def user_devices(uid: int) -> JSONResponse:
    items = devices.get(uid, [])
    return ok({"total": len(items), "devices": items})


@app.post("/api/hwid/devices/delete")
async def delete_device(body: dict[str, Any]) -> JSONResponse:
    uid = int(body["userId"])
    devices[uid] = [d for d in devices.get(uid, []) if d["hwid"] != body["hwid"]]
    return ok({"total": len(devices[uid]), "devices": devices[uid]})


@app.post("/api/hwid/devices/delete-all")
async def delete_all_devices(body: dict[str, Any]) -> JSONResponse:
    devices[int(body["userId"])] = []
    return ok({"total": 0, "devices": []})


@app.post("/api/connections/by-user/{uid}")
async def connections_job(uid: int) -> JSONResponse:
    job = secrets.token_hex(6)
    jobs[job] = uid
    return ok({"jobId": job})


@app.get("/api/connections/by-user/{job}")
async def connections_result(job: str) -> JSONResponse:
    uid = jobs.get(job)
    if uid is None:
        return err(404, "A404", "Job not found")
    ips = [{"ip": ip, "lastSeen": "2026-12-01T00:00:00.000Z"} for ip in connections.get(uid, [])]
    result = {"nodes": [{"nodeUuid": "n1", "nodeName": "HK-1", "countryCode": "HK", "ips": ips}]}
    return ok({"isCompleted": True, "isFailed": False, "result": result})


@app.post("/api/connections/drop")
async def drop_connections(body: dict[str, Any]) -> JSONResponse:
    for uid in body["dropBy"]["userIds"]:
        connections[int(uid)] = []
    counter["drops"] += 1
    return ok({"eventSent": True})


# --- geo 文件（protobuf，与 v2fly 的 geosite.dat / geoip.dat 结构相同） ---------------


def _varint(n: int) -> bytes:
    out = bytearray()
    while True:
        b, n = n & 0x7F, n >> 7
        out.append(b | (0x80 if n else 0))
        if not n:
            return bytes(out)


def _field(num: int, payload: bytes | int) -> bytes:
    if isinstance(payload, int):
        return _varint(num << 3) + _varint(payload)
    return _varint(num << 3 | 2) + _varint(len(payload)) + payload


def _geosite(entries: dict[str, list[str]]) -> bytes:
    out = b""
    for code, domains in entries.items():
        body = _field(1, code.upper().encode())
        for d in domains:
            body += _field(2, _field(1, 2) + _field(2, d.encode()))
        out += _field(1, body)
    return out


def _geoip(entries: dict[str, list[tuple[bytes, int]]]) -> bytes:
    out = b""
    for code, cidrs in entries.items():
        body = _field(1, code.upper().encode())
        for ip, prefix in cidrs:
            body += _field(2, _field(1, ip) + _field(2, prefix))
        out += _field(1, body)
    return out


DAT = {
    "geosite.dat": _geosite({"google": ["google.com"], "openai": ["openai.com"], "netflix": ["netflix.com"]}),
    "extraip.dat": _geoip({"us": [(bytes([8, 8, 8, 0]), 24)]}),
    "extra.dat": _geosite({"streaming": ["example-stream.com"]}),
}


@app.get("/mock/{name}.dat")
async def dat_file(name: str) -> Response:
    data = DAT.get(f"{name}.dat")
    return Response(data, media_type="application/octet-stream") if data else Response(status_code=404)


@app.put("/mock/nodes/{node_uuid}")
async def mock_node(node_uuid: str, body: dict[str, Any]) -> dict[str, Any]:
    node = next(n for n in nodes if n["uuid"] == node_uuid)
    node.update(body)
    return node


@app.put("/mock/users/{uid}/devices")
async def mock_devices(uid: int, body: list[dict[str, Any]]) -> list[dict[str, Any]]:
    devices[uid] = [
        {"hwid": d["hwid"], "userId": uid, "platform": d.get("platform"), "osVersion": None, "deviceModel": d.get("model"),
         "userAgent": None, "requestIp": None, "createdAt": "2026-12-01T00:00:00.000Z", "updatedAt": "2026-12-01T00:00:00.000Z"}
        for d in body
    ]
    return devices[uid]


@app.put("/mock/users/{uid}/connections")
async def mock_connections(uid: int, body: list[str]) -> list[str]:
    connections[uid] = body
    return body


@app.get("/mock/state")
async def state() -> dict[str, Any]:
    return {"users": list(users.values()), "snippets": snippets, "counter": counter, "token": TOKEN}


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
