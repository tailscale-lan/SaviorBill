"""脚本必填设置（manifest.required_settings）：未配置时服务不能上架。"""

from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from enums import Delivery
from models.service import ServiceMngr
from schemas.manifest import script_missing_settings

pytestmark = pytest.mark.unit

MANIFEST = {"required_settings": ["panel_url", "panel_token"]}


def test_missing_settings_are_empty_required_keys():
    assert script_missing_settings({"panel_url": " ", "manifest": MANIFEST}) == ["panel_url", "panel_token"]
    assert script_missing_settings({"panel_url": "https://p", "panel_token": "t", "manifest": MANIFEST}) == []
    assert script_missing_settings({"panel_url": ""}) == []
    assert script_missing_settings(None) == []


class FakeSession:
    def __init__(self, settings):
        self.script = SimpleNamespace(id=5, is_active=True, settings=settings)

    async def get(self, model, key):
        return self.script


async def test_unconfigured_script_blocks_activation():
    mngr = ServiceMngr(FakeSession({"panel_url": "", "manifest": MANIFEST}))
    with pytest.raises(HTTPException) as exc:
        await mngr._require_configured_script(Delivery.LUA, 5)
    assert exc.value.status_code == 409
    assert exc.value.detail.endswith("panel_url, panel_token")

    configured = ServiceMngr(FakeSession({"panel_url": "https://p", "panel_token": "t", "manifest": MANIFEST}))
    await configured._require_configured_script(Delivery.LUA, 5)
    await mngr._require_configured_script(Delivery.KEY, None)
