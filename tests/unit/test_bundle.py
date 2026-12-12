import hashlib
import json
from pathlib import Path
from types import SimpleNamespace

import pytest

import bootstrap.bundle as bundle_mod
from bootstrap.bundle import (
    BUNDLE_COMMIT,
    fill_service_settings,
    fill_settings,
    install_bundle,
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


async def test_fill_service_settings_refreshes_manifest_snapshot():
    manifest = {"custom_actions": [{"key": "custom.x"}], "view_layout": {"type": "column"}}
    svc = SimpleNamespace(settings={"traffic_gb": 50, "manifest": {"custom_actions": []}}, pricing_config={"tiers": []})
    assert await fill_service_settings(FakeSession(svc), {"slug": "vpn"}, manifest) is True
    assert svc.settings == {"traffic_gb": 50, "manifest": manifest}
    assert svc.pricing_config == {"tiers": []}
    assert await fill_service_settings(FakeSession(svc), {"slug": "vpn"}, manifest) is False


@pytest.mark.asyncio
async def test_only_the_lock_holder_installs_scripts_and_presets(tmp_path, monkeypatch):
    (tmp_path / "bundle.json").write_text(json.dumps({"plugins": [], "scripts": []}), encoding="utf-8")
    cfg = SimpleNamespace(BUNDLE_FILE=str(tmp_path / "bundle.json"), plugins_dir=tmp_path / "plugins")
    installed = []

    async def fake_install(*args):
        installed.append(args)
        return False

    monkeypatch.setattr(bundle_mod, "_install_scripts_and_presets", fake_install)

    class FakeValkey:
        def __init__(self, free):
            self.free = free
            self.released = False

        async def set(self, key, value, nx, ex):
            assert key == bundle_mod.BUNDLE_LOCK and nx
            return self.free

        async def eval(self, script, nkeys, key, token):
            self.released = True

    busy = FakeValkey(free=False)
    await install_bundle(cfg, None, busy)
    assert installed == [] and not busy.released

    free = FakeValkey(free=True)
    await install_bundle(cfg, None, free)
    assert len(installed) == 1 and free.released


def test_bundle_services_are_valid():
    from schemas.service import ServiceCreate

    spec = json.loads((ROOT / "examples" / "bundle.json").read_text(encoding="utf-8"))
    for item in spec["services"]:
        ServiceCreate(
            slug=item["slug"], name=item["name"], translations=item.get("translations", {}),
            currency=item["currency"], price_type=item["price_type"], pricing_config=item["pricing_config"],
            delivery="lua", lua_script_id=1, settings=item["settings"],
        )


class SeedSession:
    """只实现 _seed 用到的会话方法：系统设置行和按 slug 查已有记录。"""

    def __init__(self, seeded: list[str]):
        self.row = SimpleNamespace(value=json.dumps(seeded))

    async def get(self, model, key):
        return self.row

    async def scalar(self, _query):
        return None


@pytest.mark.parametrize(("seeded", "created"), [([], ["a", "b"]), (["service:a"], [])])
async def test_services_seeded_only_on_first_deploy(monkeypatch, seeded, created):
    made = []

    async def fake_seed_service(session, item, script):
        made.append(item["slug"])

    async def fake_fill(*args):
        return False

    monkeypatch.setattr(bundle_mod, "seed_service", fake_seed_service)
    monkeypatch.setattr(bundle_mod, "fill_service_settings", fake_fill)
    session = SeedSession(seeded)
    spec = {"services": [{"slug": "a", "script": "s"}, {"slug": "b", "script": "s"}]}
    await bundle_mod._seed(session, None, spec, FakeScripts())
    assert made == created
    assert set(json.loads(session.row.value)) == {"service:a", "service:b"}


def test_bundled_script_manifests_are_valid_and_originals_free_of_cyrillic():
    from i18n.catalog import CYRILLIC_RE
    from schemas.manifest import CustomActionDef, FieldDefinition, SchemaNode

    spec = json.loads((ROOT / "examples" / "bundle.json").read_text(encoding="utf-8"))

    # 原文写中文，俄文只能出现在译文里。
    def originals(node):
        if isinstance(node, dict):
            return {k: originals(v) for k, v in node.items() if k not in ("i18n", "translations")}
        if isinstance(node, list):
            return [originals(v) for v in node]
        return node

    assert not CYRILLIC_RE.search(json.dumps(originals(spec), ensure_ascii=False))

    def translations(node):
        if isinstance(node, dict):
            for key, value in node.items():
                if key == "i18n":
                    yield from value.values()
                elif key == "translations":
                    yield value
                else:
                    yield from translations(value)
        elif isinstance(node, list):
            for value in node:
                yield from translations(value)

    found = list(translations(spec))
    assert found and all({"en", "ru"} <= set(by_lang) for by_lang in found)
    for item in spec["scripts"]:
        manifest = item.get("settings", {}).get("manifest", {})
        for field in manifest.get("settings_form", []) + manifest.get("extra_form", []):
            assert FieldDefinition.model_validate(field).i18n
        for action in manifest.get("custom_actions", []):
            assert CustomActionDef.model_validate(action).i18n
        if "view_layout" in manifest:
            SchemaNode.model_validate(manifest["view_layout"])


def test_resolve_env_reads_placeholders(monkeypatch):
    from bootstrap.bundle import resolve_env

    monkeypatch.setenv("REMNAWAVE_PANEL_URL", " https://panel.example ")
    monkeypatch.delenv("REMNAWAVE_PANEL_TOKEN", raising=False)
    settings = {"panel_url": "${REMNAWAVE_PANEL_URL}", "panel_token": "${REMNAWAVE_PANEL_TOKEN}", "x": "a ${B}"}
    assert resolve_env(settings) == {"panel_url": "https://panel.example", "panel_token": "", "x": "a ${B}"}


def test_env_values_fill_only_blank_settings(monkeypatch):
    from bootstrap.bundle import with_defaults

    monkeypatch.setenv("PANEL_URL_T", "https://env")
    defaults = {"panel_url": "${PANEL_URL_T}", "panel_token": "${PANEL_TOKEN_T}", "other": "x"}
    assert with_defaults({"panel_url": ""}, defaults) == {"panel_url": "https://env", "panel_token": "", "other": "x"}
    assert with_defaults({"panel_url": "https://admin", "panel_token": "", "other": ""}, defaults) is None


def test_bundled_services_have_stable_slugs():
    spec = json.loads((ROOT / "examples" / "bundle.json").read_text(encoding="utf-8"))
    assert [s["slug"] for s in spec["services"]] == ["personal", "family"]
    remnawave = next(s for s in spec["scripts"] if s["slug"] == "remnawave_vpn")
    assert remnawave["settings"]["manifest"]["required_settings"] == ["panel_url", "panel_token"]
