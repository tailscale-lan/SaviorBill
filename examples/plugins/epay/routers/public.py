"""易支付的 HTTP 接口：异步通知和跳转支付的中转页。

* ``GET|POST /notify/{provider}``：易支付用 GET 请求发送通知，并要求返回文本
  ``success``。处理流程与核心的 ``/api/v1/callback/payment/{slug}`` 相同（渠道
  脚本、幂等、审计、触发器），只有响应格式不同。
* ``GET /go/{payment_id}?t=…``：用 POST 表单把已签名的字段提交到
  ``submit.php`` / ``api/pay/submit``。V2 签名里有 ``+ / =``，放在 GET 链接里会被
  部分网关的 rewrite 规则改坏。
"""

from __future__ import annotations

import hmac
import html
import logging
import secrets
from urllib.parse import urlsplit

import valkey.asyncio as valkey
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import HTMLResponse, PlainTextResponse
from sqlalchemy.ext.asyncio import AsyncSession

from api.v1.callback.payment import payment_callback
from dependencies.db import get_db_session
from dependencies.payment import PayMngr, get_pay_mngr
from dependencies.ratelimit import LimitKind, rate_limit
from dependencies.triggers import get_dispatcher
from dependencies.valkey import get_valkey_client
from enums import PayStatus
from i18n.catalog import default_locale, translate
from lifecycle.triggers import TriggerDispatcher
from models.user_payments import UserPaymentsModel

COMPONENT = "epay.notify"
TITLE = "Уведомления 易支付"
log = logging.getLogger("saviorbill.plugins.epay")

public_router = APIRouter(include_in_schema=False)

_PAGE = """<!doctype html>
<html lang="{lang}"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>{title}</title>
<style nonce="{nonce}">
body{{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;
background:#09090b;color:#e4e4e7;font:15px/1.6 system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif}}
.box{{text-align:center;padding:32px}}
button{{margin-top:16px;padding:10px 24px;border:0;border-radius:8px;background:#009080;color:#fff;font-size:15px;cursor:pointer}}
</style></head>
<body><div class="box"><p>{text}</p>{form}</div>{script}</body></html>"""


def _page(request: Request, title: str, text: str, form: str = "", script: str = "", nonce: str = "") -> HTMLResponse:
    loc = getattr(request.state, "locale", None) or default_locale()
    body = _PAGE.format(
        lang=loc,
        title=html.escape(translate(title, loc)),
        text=html.escape(translate(text, loc)),
        form=form,
        script=script,
        nonce=nonce,
    )
    return HTMLResponse(
        body,
        headers={
            "Cache-Control": "no-store",
            "Content-Security-Policy": (
                f"default-src 'none'; script-src 'nonce-{nonce}'; style-src 'nonce-{nonce}'; "
                "form-action https:; base-uri 'none'; frame-ancestors 'none'"
            ),
        },
    )


def _expired(request: Request) -> HTMLResponse:
    resp = _page(
        request,
        "Ссылка на оплату недействительна",
        "Ссылка на оплату устарела. Вернитесь и оформите заказ заново.",
        nonce=secrets.token_hex(8),
    )
    resp.status_code = 404
    return resp


@public_router.api_route(
    "/notify/{provider}",
    methods=["GET", "POST"],
    dependencies=[Depends(rate_limit("payment.callback", LimitKind.CRITICAL))],
)
async def notify(
    provider: str,
    request: Request,
    svc: PayMngr = Depends(get_pay_mngr),
    triggers: TriggerDispatcher = Depends(get_dispatcher),
    vk: valkey.Valkey = Depends(get_valkey_client),
) -> PlainTextResponse:
    alerts = request.app.state.alerts
    ip = request.client.host if request.client else "-"
    log.info(
        "epay notify provider=%s out_trade_no=%s trade_status=%s ip=%s",
        provider,
        request.query_params.get("out_trade_no"),
        request.query_params.get("trade_status"),
        ip,
    )
    try:
        payment = await payment_callback(provider, request, svc, triggers, vk)
    except HTTPException as exc:
        log.warning("epay notify provider=%s rejected: %s %s", provider, exc.status_code, exc.detail)
        if exc.status_code == 401:
            await alerts.raise_alert(
                "epay.signature",
                COMPONENT,
                "Уведомление об оплате не прошло проверку",
                f"Канал {provider} получил уведомление, не прошедшее проверку подписи или запрос статуса (IP {ip}). "
                "Если это повторяется, кто-то подделывает уведомления или ключи канала настроены неверно.",
                key=provider,
                details={"provider": provider, "ip": ip},
            )
            await alerts.set_status(COMPONENT, TITLE, False, f"{provider}: уведомление не прошло проверку", {"ip": ip})
        elif exc.status_code == 404:
            await alerts.raise_alert(
                "epay.unknown_payment",
                COMPONENT,
                "Уведомление об оплате без платежа",
                f"Уведомление канала {provider} прошло проверку подписи, но такого платежа на сайте нет.",
                key=provider,
            )
        return PlainTextResponse("fail", status_code=exc.status_code)
    log.info("epay notify provider=%s payment=%s status=%s", provider, payment.id, payment.status)
    await alerts.set_status(
        COMPONENT,
        TITLE,
        True,
        f"{provider}: последнее уведомление обработано",
        {"payment_id": payment.id, "status": str(payment.status)},
    )
    return PlainTextResponse("success")


@public_router.get("/go/{payment_id}")
async def go(
    payment_id: int,
    request: Request,
    t: str = "",
    session: AsyncSession = Depends(get_db_session),
) -> HTMLResponse:
    pay = await session.get(UserPaymentsModel, payment_id)
    priv = (pay.private_data or {}) if pay else {}
    token = str(priv.get("go_token") or "")
    submit = priv.get("submit") if isinstance(priv.get("submit"), dict) else None
    if (
        pay is None
        or pay.status != PayStatus.PENDING
        or not token
        or not t
        or not hmac.compare_digest(token.encode(), t.encode())
        or submit is None
    ):
        return _expired(request)
    action = str(submit.get("action") or "")
    fields = submit.get("fields") if isinstance(submit.get("fields"), dict) else {}
    if urlsplit(action).scheme != "https" or not fields:
        return _expired(request)
    nonce = secrets.token_hex(16)
    loc = getattr(request.state, "locale", None) or default_locale()
    inputs = "".join(
        f'<input type="hidden" name="{html.escape(str(k))}" value="{html.escape(str(v))}">' for k, v in fields.items()
    )
    form = (
        f'<form id="f" method="post" action="{html.escape(action)}" accept-charset="utf-8">'
        f'{inputs}<button type="submit">{html.escape(translate("Перейти к оплате", loc))}</button></form>'
    )
    script = f'<script nonce="{nonce}">document.getElementById("f").submit()</script>'
    return _page(request, "Переход к оплате", "Переход на страницу оплаты…", form, script, nonce)


__all__ = ["public_router"]
