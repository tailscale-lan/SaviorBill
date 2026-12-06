"""交付方式注册表的单元测试：插件注册原生 issuer。"""

from __future__ import annotations

import pytest

from enums import Delivery
from lifecycle.delivery import (
    BaseIssuer,
    delivery_kinds,
    has_lifecycle,
    known_delivery_kinds,
    register_issuer,
    unregister_issuer,
)
from schemas.service import ServicePatch

pytestmark = pytest.mark.unit


class _PanelIssuer(BaseIssuer):
    lifecycle = True
    title = "Панель"


def test_lua_has_lifecycle_key_does_not():
    assert has_lifecycle(Delivery.LUA)
    assert not has_lifecycle(Delivery.KEY)


def test_registered_issuer_is_valid_delivery_and_listed():
    register_issuer("panel", _PanelIssuer)
    try:
        assert "panel" in known_delivery_kinds()
        assert has_lifecycle("panel")
        assert {"kind": "panel", "title": "Панель"} in delivery_kinds()
        assert ServicePatch(delivery="panel").delivery == "panel"
    finally:
        unregister_issuer("panel")
    assert "panel" not in known_delivery_kinds()


def test_register_rejects_lua_and_long_kinds():
    with pytest.raises(ValueError):
        register_issuer(Delivery.LUA, _PanelIssuer)
    with pytest.raises(ValueError):
        register_issuer("toolongkind", _PanelIssuer)
