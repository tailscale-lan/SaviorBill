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
    # 成功响应里只翻译俄语：英文的用户数据即使和目录键相同也保持原样。
    assert c.get("/ok").json() == {
        "desc": "SMTP 服务器", "name": "SMTP сервер мой", "login": "invalid login or password",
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
