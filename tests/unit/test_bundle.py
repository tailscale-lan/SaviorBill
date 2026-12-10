import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

from bootstrap.bundle import (
    BUNDLE_COMMIT,
    fill_service_settings,
    fill_settings,
    sync_plugin,
    sync_script,
)

pytestmark = pytest.mark.unit

ROOT = Path(__file__).resolve().parents[2]


class FakeScripts:
    """只实现 sync_script 用到的 SystemScriptsMngr 方法。"""

    def __init__(self, code: str | None = None, commit: str | None = BUNDLE_COMMIT):
        self.row = None
        self.version = None
        self.created = None
        self.patched = None
        if code is not None:
            self.row = SimpleNamespace(
                id=7, current_version=2, sha256=hashlib.sha256(code.encode()).hexdigest(), settings={"panel_url": ""}
            )
            self.version = SimpleNamespace(commit_message=commit)

    async def by_slug(self, slug):
        return self.row

    async def get_version(self, script_id, version):
        return self.version

    async def create(self, data):
        self.created = data

    async def patch(self, script_id, data):
        self.patched = (script_id, data)


ITEM = {"slug": "remnawave_vpn", "kind": "service", "actions": ["create"], "settings": {"panel_url": ""}}


@pytest.mark.asyncio
async def test_script_created_with_settings():
    mngr = FakeScripts()
    assert await sync_script(mngr, ITEM, "return {}") == "created"
    assert mngr.created.settings == {"panel_url": ""}
    assert mngr.created.commit_message == BUNDLE_COMMIT


@pytest.mark.asyncio
async def test_same_code_untouched():
    mngr = FakeScripts("return {}")
    assert await sync_script(mngr, ITEM, "return {}") == "unchanged"
    assert mngr.patched is None


@pytest.mark.asyncio
async def test_bundled_version_updated_without_settings():
    mngr = FakeScripts("return {}")
    assert await sync_script(mngr, ITEM, "return { v = 2 }") == "updated"
    script_id, data = mngr.patched
    assert script_id == 7
    assert data.code == "return { v = 2 }"
    # 脚本设置由管理员维护，升级不能覆盖。
    assert data.settings is None


@pytest.mark.asyncio
async def test_admin_edit_kept():
    mngr = FakeScripts("return { mine = true }", commit="своя правка")
    assert await sync_script(mngr, ITEM, "return { v = 2 }") == "kept"
    assert mngr.patched is None


def test_plugin_replaced(tmp_path):
    src = tmp_path / "src"
    (src / "__pycache__").mkdir(parents=True)
    (src / "manifest.json").write_text("{}")
    (src / "__pycache__" / "x.pyc").write_text("")
    dst = tmp_path / "plugins" / "demo"
    dst.mkdir(parents=True)
    (dst / "stale.py").write_text("")

    sync_plugin(src, dst)

    assert sorted(p.name for p in dst.iterdir()) == ["manifest.json"]
    assert not (tmp_path / "plugins" / ".demo.new").exists()


def test_bundle_manifest_points_to_files():
    spec = json.loads((ROOT / "examples" / "bundle.json").read_text(encoding="utf-8"))
    for slug in spec["plugins"]:
        manifest = json.loads((ROOT / "examples" / "plugins" / slug / "manifest.json").read_text(encoding="utf-8"))
        assert manifest["slug"] == slug
    for item in spec["scripts"]:
        assert (ROOT / "examples" / item["file"]).is_file()


class FakeSettings:
    def __init__(self, settings):
        self.row = SimpleNamespace(id=3, settings=settings)
        self.patched = None

    async def patch(self, script_id, data):
        self.patched = data.settings


@pytest.mark.asyncio
async def test_fill_settings_adds_only_missing_keys():
    mngr = FakeSettings({"panel_url": "https://p", "manifest": {"custom_actions": []}})
    await fill_settings(mngr, mngr.row, {"panel_url": "", "panel_token": "", "manifest": {"x": 1}})
    # manifest 里的新键（如 view_layout）也补上，已有的键不动。
    assert mngr.patched == {"panel_url": "https://p", "manifest": {"custom_actions": [], "x": 1}, "panel_token": ""}

    mngr = FakeSettings({"manifest": {"x": 2}})
    await fill_settings(mngr, mngr.row, {"manifest": {"x": 1}})
    assert mngr.patched is None

    mngr = FakeSettings({"panel_url": "", "panel_token": ""})
    await fill_settings(mngr, mngr.row, {"panel_url": "x"})
    assert mngr.patched is None


class FakeSession:
    def __init__(self, svc):
        self.svc = svc

    async def scalar(self, _query):
        return self.svc


async def test_fill_service_settings_adds_only_missing_keys():
    svc = SimpleNamespace(settings={"traffic_gb": 50, "rules_snippet": "Routing Users"})
    item = {"slug": "vpn", "settings": {"traffic_gb": 100, "routing_snippet": "Routing Users", "external_squad": ""}}
    assert await fill_service_settings(FakeSession(svc), item) is True
    assert svc.settings == {
        "traffic_gb": 50, "rules_snippet": "Routing Users", "routing_snippet": "Routing Users", "external_squad": "",
    }
    assert await fill_service_settings(FakeSession(svc), item) is False
    assert await fill_service_settings(FakeSession(None), item) is False


async def test_fill_service_settings_adds_manifest_keys_to_pricing_config():
    svc = SimpleNamespace(settings={}, pricing_config={"tiers": [], "manifest": {"custom_actions": []}})
    manifest = {"custom_actions": [{"key": "custom.x"}], "view_layout": {"type": "column"}}
    assert await fill_service_settings(FakeSession(svc), {"slug": "vpn"}, manifest) is True
    assert svc.pricing_config == {"tiers": [], "manifest": {"custom_actions": [], "view_layout": {"type": "column"}}}
    assert await fill_service_settings(FakeSession(svc), {"slug": "vpn"}, manifest) is False

    svc = SimpleNamespace(settings={}, pricing_config={"tiers": []})
    assert await fill_service_settings(FakeSession(svc), {"slug": "vpn"}, manifest) is True
    assert svc.pricing_config["manifest"] == manifest
