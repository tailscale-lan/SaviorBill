"""Plugin labels are local to the requested plugin and language."""

import json
from copy import deepcopy
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

from api.v1.admin.plugins import get_plugin_settings, list_plugins
from i18n.catalog import register_locales_dir, request_language, unregister_locales_dir

pytestmark = pytest.mark.unit


async def test_plugin_admin_labels_and_settings_are_isolated(tmp_path):
    original = "Example"
    field = {
        "key": original,
        "label": original,
        "description": "Untranslated",
        "placeholder": original,
        "default": original,
        "options": [{"label": original, "value": original}],
    }
    schema = {"title": original, "description": original, "fields": [field]}
    item = {
        "slug": "sample",
        "name": original,
        "description": original,
        "admin_ui": {"entry": original, "nav": {"title": original, "required_perm": original}},
        "permissions": [{"key": original, "name": original}],
    }
    before = deepcopy((item, schema))
    manifest = SimpleNamespace(name=original, settings_schema=schema)
    manager = SimpleNamespace(manifests={"sample": manifest}, list_plugins=AsyncMock(return_value=[item]))
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(plugin_mngr=manager)))
    sm = SimpleNamespace(get_group=AsyncMock(return_value={"plugin.sample.Example": json.dumps(original)}))

    token = request_language.set("zh-CN")
    try:
        for slug, label in [("sample", "示例"), ("other", "其他")]:
            path = tmp_path / slug
            path.mkdir()
            (path / "zh-CN.json").write_text(json.dumps({original: label}))
            register_locales_dir(f"plugin:{slug}", path)

        plugin, = await list_plugins(request)
        assert plugin["name"] == plugin["description"] == "示例"
        assert plugin["admin_ui"] == {"entry": original, "nav": {"title": "示例", "required_perm": original}}
        assert plugin["permissions"] == [{"key": original, "name": "示例"}]
        settings = await get_plugin_settings("sample", request, sm)
        assert settings["name"] == settings["settings_schema"]["title"] == "示例"
        assert settings["settings_schema"]["fields"] == [{
            **field, "label": "示例", "placeholder": "示例", "options": [{"label": "示例", "value": original}],
        }]
        assert settings["values"] == {original: original}
        assert (item, schema) == before

        request_language.set("ru")
        assert (await get_plugin_settings("sample", request, sm))["settings_schema"] == schema
        request_language.set("zh-CN")
        unregister_locales_dir("plugin:sample")
        assert await list_plugins(request) == [item]
    finally:
        request_language.reset(token)
        unregister_locales_dir("plugin:sample")
        unregister_locales_dir("plugin:other")
