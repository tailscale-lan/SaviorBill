"""后端翻译目录与响应本地化中间件。"""

from __future__ import annotations

import json

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient
from pydantic import BaseModel, Field

from i18n.catalog import CYRILLIC_RE, LOCALES_DIR, Catalog, translate_detail
from i18n.extract import collect
from i18n.middleware import LocalizeMiddleware

pytestmark = pytest.mark.unit


def test_catalog_covers_backend_strings():
    catalog = json.loads((LOCALES_DIR / "zh-CN.json").read_text(encoding="utf-8"))
    missing = sorted(k for k in collect() if k not in catalog)
    assert not missing, f"untranslated: {missing[:20]}"
    assert not [k for k, v in catalog.items() if CYRILLIC_RE.search(v)]


def test_patterns_keep_arguments():
    cat = Catalog.from_mapping({"role is assigned to {0} account(s); reassign them first": "已分配给 {0} 个账号"})
    assert cat.lookup("role is assigned to 3 account(s); reassign them first") == "已分配给 3 个账号"
    assert cat.lookup("something else") is None


def test_pydantic_errors_are_translated():
    detail = [{"loc": ["body", "x"], "msg": "Field required", "type": "missing"}]
    assert translate_detail(detail, "zh-CN")[0]["msg"] == "必填字段"
    assert translate_detail(detail, "ru")[0]["msg"] == "Field required"


class Body(BaseModel):
    name: str = Field(min_length=3)


def _app() -> FastAPI:
    app = FastAPI()

    @app.get("/err")
    async def err():
        raise HTTPException(400, "invalid login or password")

    @app.get("/code")
    async def code():
        raise HTTPException(401, "totp required")

    @app.post("/body")
    async def body(b: Body):
        return b

    @app.get("/ok")
    async def ok():
        return {"desc": "SMTP сервер", "name": "SMTP сервер мой", "login": "invalid login or password"}

    app.add_middleware(LocalizeMiddleware, default_locale="ru")
    return app


def test_middleware_translates_by_cookie():
    c = TestClient(_app())
    assert c.get("/err").json()["detail"] == "invalid login or password"
    c.cookies.set("sb_locale", "zh-CN")
    assert c.get("/err").json()["detail"] == "用户名或密码错误"
    # 前端逻辑依赖的机器码不翻译。
    assert c.get("/code").json()["detail"] == "totp required"
    assert c.post("/body", json={"name": "ab"}).json()["detail"][0]["msg"] == "至少需要 3 个字符"
    # Even an exact match on a catalog key must survive a read/edit cycle.
    assert c.get("/ok").json() == {
        "desc": "SMTP сервер", "name": "SMTP сервер мой", "login": "invalid login or password",
    }


def test_middleware_header_and_default():
    c = TestClient(_app())
    assert c.get("/err", headers={"X-SB-Locale": "zh-CN"}).json()["detail"] == "用户名或密码错误"


def test_default_email_templates_have_translations():
    from bootstrap.init.email_templates import _DEFAULTS
    from i18n.catalog import get_catalog

    cat = get_catalog("zh-CN")
    for _slug, *texts in _DEFAULTS:
        for text in texts:
            assert cat.lookup(text) is not None, text


def test_request_header_wins_and_codes_survive_localization():
    client = TestClient(_app())
    client.cookies.set("sb_locale", "zh-CN")
    response = client.get("/err", headers={"X-SB-Locale": "en-GB"})
    assert response.json() == {
        "code": "AUTH_INVALID_CREDENTIALS", "detail": "invalid login or password"
    }
    assert client.get("/err").json() == {
        "code": "AUTH_INVALID_CREDENTIALS", "detail": "用户名或密码错误"
    }
    assert client.get("/code").json()["code"] == "AUTH_TOTP_REQUIRED"
    # Canonical data in a 200 response must remain editable even on an exact key match.
    assert client.post("/body", json={"name": "SMTP сервер"}).json()["name"] == "SMTP сервер"


def test_sdui_localized_options_preserve_field_ids_and_prices():
    from pydantic import ValidationError

    from schemas.manifest import FieldDefinition, SchemaNode

    option = {"label": "Month", "value": "mo", "price_delta": 7, "i18n": {"label": {"zh-CN": "月"}}}
    field = FieldDefinition(id="duration", type="select", label="Duration", options=[option])
    payload = field.model_dump()
    assert "i18n" not in payload
    assert payload["options"] == [option]
    with pytest.raises(ValidationError):
        SchemaNode(type="button", i18n={"action": {"zh-CN": "delete"}})


@pytest.mark.asyncio
async def test_mail_uses_request_locale_before_rendering_and_keeps_custom_text():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    from bootstrap.init.email_templates import _DEFAULTS
    from i18n.catalog import request_language, translate
    from i18n.mail import LocalizedMail
    from lifecycle.notifications.sender import EmailSender

    slug, _, subject, body, _ = _DEFAULTS[0]
    templates = AsyncMock()
    templates.by_slug.return_value = tpl = SimpleNamespace(
        slug=slug, subject=translate(subject, "en"), is_html=False, is_active=True,
    )
    transport = AsyncMock()
    mail = LocalizedMail(transport)
    token = request_language.set("zh-CN")
    try:
        assert mail.template(tpl, translate(body, "en")) == (
            translate(subject, "zh-CN"), translate(body, "zh-CN")
        )
        tpl.subject = "Order {{ order }}"
        templates.read_body.return_value = "{{ name }}"
        assert await EmailSender(mail, templates).send_template(
            slug, "u@example.test", {"order": 3, "name": "SMTP сервер"}
        )
        assert transport.send.await_args.args == ("u@example.test", "Order 3", "SMTP сервер")
    finally:
        request_language.reset(token)


def test_notices_are_scoped_and_keep_original_text():
    from api.v1.branding import _build_body

    raw = {
        "ui.admin.login_notice": "Original",
        "ui.admin.login_notice.zh-CN": "公告",
        "ui.client.login_notice.en": "Customer only",
    }
    body = _build_body("admin", raw)
    assert body["login_notice"] == "Original"
    assert body["login_notices"] == {"zh-CN": "公告"}


def test_error_codes_match_backend_strings():
    from i18n.codes import ERROR_CODES

    found = collect()
    # TOTP_SETUP_REQUIRED 是常量，collect 只收集直接写在调用里的字符串。
    stale = sorted(k for k in ERROR_CODES if k not in found and k != "totp_setup_required")
    assert not stale, f"error codes for strings no longer in the code: {stale}"
    assert all(code.isupper() for code in ERROR_CODES.values())


def test_error_code_with_params():
    from i18n.codes import error_code

    assert error_code("payment is not pending") == ("PAYMENT_NOT_PENDING", [])
    assert error_code("currency 'USD' is not supported by provider 'alipay'") == (
        "PAYMENT_CURRENCY_UNSUPPORTED", ["USD", "alipay"],
    )
    assert error_code("something else") is None
