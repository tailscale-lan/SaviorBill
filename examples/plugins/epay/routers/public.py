"""易支付跳转支付的中转页。

``GET /go/{payment_id}?t=…``：用 POST 表单把已签名的字段提交到
``submit.php`` / ``api/pay/submit``。V2 签名里有 ``+ / =``，放在 GET 链接里会被
部分网关的 rewrite 规则改坏。

异步通知走核心的 ``/api/v1/callback/payment/{slug}``：脚本在回调结果里返回
``private.ack = "success"``，核心按易支付的要求回复纯文本。
"""

from __future__ import annotations

import hmac
import html
import secrets
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, Request
from fastapi.responses import HTMLResponse
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies.db import get_db_session
from enums import PayStatus
from i18n.catalog import default_locale, translate
from models.user_payments import UserPaymentsModel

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
button{{margin-top:16px;padding:10px 24px;border:0;border-radius:8px;
background:#009080;color:#fff;font-size:15px;cursor:pointer}}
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
