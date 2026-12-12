"""插件设置里 ``type: password`` 的字段：加密保存、不返回明文、留空不修改。"""

import json
from types import SimpleNamespace

import pytest

from api.v1.admin.plugins import PluginSettingsPatchRequest, get_plugin_settings, update_plugin_settings

pytestmark = pytest.mark.unit


class _Sm:
    def __init__(self, data: dict[str, str]) -> None:
        self.data = data
        self.secret: set[str] = set()
        self.s = SimpleNamespace(commit=self._commit)

    async def _commit(self) -> None:
        pass

    async def get_group(self, prefix: str) -> dict[str, str]:
        return {k: v for k, v in self.data.items() if k.startswith(prefix)}

    async def set(self, key: str, value: str, is_secret: bool | None = None) -> None:
        self.data[key] = value
        if is_secret:
            self.secret.add(key)


def _request() -> SimpleNamespace:
    manifest = SimpleNamespace(
        name="Demo",
        settings_schema={
            "fields": [
                {"key": "site_key", "type": "text"},
                {"key": "secret_key", "type": "password"},
            ]
        },
    )
    mngr = SimpleNamespace(manifests={"demo": manifest})
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(plugin_mngr=mngr)))


async def test_password_field_is_hidden_encrypted_and_kept_when_empty():
    sm = _Sm({"plugin.demo.site_key": "site", "plugin.demo.secret_key": "old"})
    got = await get_plugin_settings("demo", _request(), sm)
    assert got["values"] == {"site_key": "site"}

    body = PluginSettingsPatchRequest(settings={"site_key": "site2", "secret_key": ""})
    await update_plugin_settings("demo", body, _request(), sm)
    assert sm.data["plugin.demo.secret_key"] == "old"
    assert sm.data["plugin.demo.site_key"] == "site2"

    body = PluginSettingsPatchRequest(settings={"secret_key": "new"})
    await update_plugin_settings("demo", body, _request(), sm)
    assert sm.data["plugin.demo.secret_key"] == "new"
    assert sm.secret == {"plugin.demo.secret_key"}
    assert json.dumps(got).find("old") == -1
