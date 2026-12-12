"""启动时的主密钥检查：金丝雀、加密列、注册表。"""

from __future__ import annotations

from types import SimpleNamespace

import pytest

from bootstrap.integrity_check import CANARY_KEY, check_integrity
from security.sec.box import SecBox
from security.sec import rotate
from security.sec.rotate import encrypted_columns, register_encrypted_column

pytestmark = pytest.mark.unit


class FakeSession:
    def __init__(self, settings, columns=None):
        self.settings = settings
        self.columns = columns or {}
        self.added = []

    async def scalars(self, _stmt):
        return self.settings

    async def execute(self, stmt, *_a):
        sql = str(stmt)
        for (table, _pk, column), values in self.columns.items():
            if f"FROM {table} " in sql and f"{column} AS value" in sql:
                return [SimpleNamespace(pk=i, value=v) for i, v in enumerate(values)]
        return []

    def add(self, obj):
        self.added.append(obj)


def _setting(key, value):
    return SimpleNamespace(key=key, value=value, is_secret=True)


async def test_creates_canary_on_first_start():
    box = SecBox(SecBox.new_versioned_key())
    session = FakeSession([])
    assert await check_integrity(session, box)
    assert [s.key for s in session.added] == [CANARY_KEY]
    assert box.open(session.added[0].value)


async def test_new_key_does_not_open_old_canary():
    old = SecBox(SecBox.new_versioned_key())
    new = SecBox(SecBox.new_versioned_key())
    session = FakeSession([_setting(CANARY_KEY, old.seal("x"))])
    assert not await check_integrity(session, new)
    assert session.added == []


async def test_unreadable_totp_secret_fails_check():
    old = SecBox(SecBox.new_versioned_key())
    new = SecBox(SecBox.new_versioned_key())
    session = FakeSession(
        [_setting(CANARY_KEY, new.seal("x"))],
        {("accounts", "id", "totp_secret"): [old.seal("JBSWY3DPEHPK3PXP")]},
    )
    assert not await check_integrity(session, new)


def test_plugin_columns_join_registry_and_reject_bad_names(monkeypatch):
    monkeypatch.setattr(rotate, "_EXTRA_COLUMNS", {})
    register_encrypted_column("plugin_test.routes", "usvc_id", "outbound_enc")
    assert ("plugin_test.routes", "usvc_id", "outbound_enc") in encrypted_columns()
    with pytest.raises(ValueError):
        register_encrypted_column("routes; DROP TABLE x", "id", "v")
