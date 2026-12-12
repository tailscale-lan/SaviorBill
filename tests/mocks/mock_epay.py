"""易支付网关（V1 MD5 与 V2 RSA）的模拟实现，供集成测试使用。

只用于测试环境：状态保存在内存里，密钥在启动时生成，通过 ``GET /mock/keys``
获取。控制接口：``POST /mock/pay/{out_trade_no}`` 把订单标记为已支付并向
``notify_url`` 发通知（与真实网关一样用 GET 请求）；``?forge=1`` 发伪造签名的通知。

    python -m uvicorn mock_epay:app --host 0.0.0.0 --port 8443 \
        --ssl-keyfile key.pem --ssl-certfile cert.pem
"""

from __future__ import annotations

import hashlib
import os
import secrets
import sys
import time
from pathlib import Path
from typing import Any

import httpx
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.asymmetric import rsa
from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import HTMLResponse, JSONResponse

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "examples" / "plugins"))

from epay.protocol import php_str, rsa_sign, rsa_verify, sign_content

PID = os.getenv("MOCK_EPAY_PID", "1001")
V1_KEY = os.getenv("MOCK_EPAY_KEY", "mock-merchant-key")


def _pem_pair() -> tuple[str, str]:
    key = rsa.generate_private_key(public_exponent=65537, key_size=2048)
    priv = key.private_bytes(
        serialization.Encoding.PEM, serialization.PrivateFormat.PKCS8, serialization.NoEncryption()
    ).decode()
    pub = key.public_key().public_bytes(
        serialization.Encoding.PEM, serialization.PublicFormat.SubjectPublicKeyInfo
    ).decode()
    return priv, pub


MERCHANT_PRIV, MERCHANT_PUB = _pem_pair()
PLATFORM_PRIV, PLATFORM_PUB = _pem_pair()

orders: dict[str, dict[str, Any]] = {}
refunds: dict[str, dict[str, Any]] = {}
complaints: list[dict[str, Any]] = []
notifications: list[dict[str, Any]] = []

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)


def md5_sign(params: dict[str, Any]) -> str:
    return hashlib.md5((sign_content(params) + V1_KEY).encode()).hexdigest()


async def _params(request: Request) -> dict[str, str]:
    data = dict(request.query_params)
    if request.method == "POST":
        form = await request.form()
        data.update({k: str(v) for k, v in form.items()})
    return data


def _check_v1(p: dict[str, str]) -> None:
    if p.get("pid") != PID or p.get("sign") != md5_sign(p):
        raise HTTPException(400, "签名错误")


def _check_v2(p: dict[str, str]) -> None:
    if p.get("pid") != PID or not rsa_verify(MERCHANT_PUB, p):
        raise HTTPException(400, "签名错误")
    if abs(int(p.get("timestamp") or 0) - int(time.time())) > 300:
        raise HTTPException(400, "时间戳错误")


def _store(p: dict[str, str], version: str) -> dict[str, Any]:
    out = p["out_trade_no"]
    existing = orders.get(out)
    if existing and existing["money"] != p["money"]:
        raise HTTPException(400, "订单号重复")
    order = existing or {
        "out_trade_no": out,
        "trade_no": "T" + secrets.token_hex(6),
        "money": p["money"],
        "type": p.get("type"),
        "notify_url": p["notify_url"],
        "return_url": p.get("return_url"),
        "name": p.get("name"),
        "status": 0,
        "version": version,
        "clientip": p.get("clientip"),
    }
    orders[out] = order
    return order


def _v2(data: dict[str, Any]) -> JSONResponse:
    return JSONResponse(rsa_sign(PLATFORM_PRIV, {**data, "timestamp": str(int(time.time()))}))


@app.get("/mock/keys")
async def keys() -> dict[str, str]:
    return {
        "pid": PID,
        "merchant_key": V1_KEY,
        "merchant_private_key": MERCHANT_PRIV,
        "platform_public_key": PLATFORM_PUB,
    }


@app.get("/mock/orders")
async def list_orders() -> list[dict[str, Any]]:
    return list(orders.values())


@app.get("/mock/orders/{out_trade_no}")
async def get_order(out_trade_no: str) -> dict[str, Any]:
    if out_trade_no not in orders:
        raise HTTPException(404)
    return orders[out_trade_no]


@app.get("/mock/notifications")
async def get_notifications() -> list[dict[str, Any]]:
    return notifications


@app.post("/mock/pay/{out_trade_no}")
async def pay(out_trade_no: str, forge: int = 0, money: str | None = None) -> dict[str, Any]:
    order = orders.get(out_trade_no)
    if order is None:
        raise HTTPException(404)
    if not forge:
        order["status"] = 1
    params = {
        "pid": PID,
        "trade_no": order["trade_no"],
        "out_trade_no": out_trade_no,
        "type": order["type"],
        "name": order["name"],
        "money": money or order["money"],
        "trade_status": "TRADE_SUCCESS",
    }
    if order["version"] == "v2":
        params["api_trade_no"] = "A" + order["trade_no"]
        params["timestamp"] = str(int(time.time()))
        signed = rsa_sign(PLATFORM_PRIV if not forge else MERCHANT_PRIV, params)
    else:
        signed = {**params, "sign": md5_sign(params) if not forge else "0" * 32, "sign_type": "MD5"}
    async with httpx.AsyncClient(timeout=30) as client:
        resp = await client.get(order["notify_url"], params=signed)
    result = {"status": resp.status_code, "body": resp.text, "trace": resp.headers.get("x-trace-id")}
    notifications.append({"out_trade_no": out_trade_no, "forge": bool(forge), **result})
    return result


@app.post("/mock/complaints")
async def add_complaint(body: dict[str, Any]) -> dict[str, Any]:
    row = {
        # 随机编号：模型重启后不会与库里已记录的投诉重号。
        "id": secrets.token_hex(6),
        "trade_no": body.get("trade_no", ""),
        "out_trade_no": body.get("out_trade_no", ""),
        "type": body.get("type", "wxpay"),
        "title": body.get("title", "未收到商品"),
        "content": body.get("content", "付款后没有收到"),
        "status": "0",
        "addtime": time.strftime("%Y-%m-%d %H:%M:%S"),
    }
    complaints.append(row)
    return row


# --- V1 ---------------------------------------------------------------------


@app.api_route("/submit.php", methods=["GET", "POST"])
async def submit_v1(request: Request) -> HTMLResponse:
    p = await _params(request)
    _check_v1(p)
    order = _store(p, "v1")
    return HTMLResponse(f"<html><body>模拟收银台 {order['out_trade_no']} ¥{order['money']}</body></html>")


@app.post("/mapi.php")
async def mapi(request: Request) -> dict[str, Any]:
    p = await _params(request)
    _check_v1(p)
    if not p.get("clientip"):
        return {"code": -1, "msg": "clientip 不能为空"}
    order = _store(p, "v1")
    return {"code": 1, "msg": "succ", "trade_no": order["trade_no"],
            "payurl": f"{os.getenv('MOCK_EPAY_PUBLIC', 'https://mock-epay:8443')}/pay/{order['trade_no']}"}


@app.api_route("/api.php", methods=["GET", "POST"])
async def api_v1(request: Request) -> dict[str, Any]:
    p = await _params(request)
    if p.get("pid") != PID or p.get("key") != V1_KEY:
        return {"code": -3, "msg": "KEY校验失败"}
    order = orders.get(p.get("out_trade_no", ""))
    if p.get("act") == "order":
        if order is None:
            return {"code": -1, "msg": "订单号不存在"}
        return {"code": 1, "msg": "查询订单号成功！", "pid": PID, "trade_no": order["trade_no"],
                "out_trade_no": order["out_trade_no"], "type": order["type"], "name": order["name"],
                "money": order["money"], "status": order["status"]}
    if p.get("act") == "refund":
        if order is None or order["status"] != 1:
            return {"code": -1, "msg": "订单状态不正确"}
        order["status"] = 2
        return {"code": 0, "msg": "退款成功"}
    return {"code": -5, "msg": "No Act!"}


# --- V2 ---------------------------------------------------------------------


@app.post("/api/pay/submit")
async def submit_v2(request: Request) -> HTMLResponse:
    p = await _params(request)
    _check_v2(p)
    order = _store(p, "v2")
    return HTMLResponse(f"<html><body>模拟收银台 {order['out_trade_no']} ¥{order['money']}</body></html>")


@app.post("/api/pay/create")
async def create_v2(request: Request) -> JSONResponse:
    p = await _params(request)
    _check_v2(p)
    order = _store(p, "v2")
    return _v2({"code": 0, "trade_no": order["trade_no"], "pay_type": "jump",
                "pay_info": f"https://mock-epay:8443/pay/{order['trade_no']}"})


@app.post("/api/pay/query")
async def query_v2(request: Request) -> JSONResponse:
    p = await _params(request)
    _check_v2(p)
    order = orders.get(p.get("out_trade_no", ""))
    if order is None:
        return JSONResponse({"code": -1, "msg": "订单不存在"})
    return _v2({"code": 0, "pid": PID, "trade_no": order["trade_no"], "out_trade_no": order["out_trade_no"],
                "type": order["type"], "money": order["money"], "status": order["status"]})


@app.post("/api/pay/refund")
async def refund_v2(request: Request) -> JSONResponse:
    p = await _params(request)
    _check_v2(p)
    rid = p.get("out_refund_no", "")
    if rid in refunds:
        return _v2({"code": 0, **refunds[rid]})
    order = orders.get(p.get("out_trade_no", ""))
    if order is None or order["status"] != 1:
        return JSONResponse({"code": -1, "msg": "订单状态不正确"})
    order["status"] = 2
    refunds[rid] = {"refund_no": "RF" + secrets.token_hex(4), "out_refund_no": rid, "money": p["money"]}
    return _v2({"code": 0, **refunds[rid]})


@app.post("/api/complain/list")
async def complain_list(request: Request) -> JSONResponse:
    p = await _params(request)
    _check_v2(p)
    return _v2({"code": 0, "data": {"total": len(complaints), "rows": complaints}})


@app.get("/health")
async def health() -> dict[str, Any]:
    return {"ok": True, "php_str": php_str(1.0)}
