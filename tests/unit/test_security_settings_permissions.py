"""Права security-настроек, raw-lock и кэш секретов."""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from api.v1.admin.settings.raw import _is_locked
from dependencies.twofa import require_2fa
from models.system_settings import SystemSettingsMngr

pytestmark = pytest.mark.unit


def test_raw_settings_locks_security_keys():
    assert _is_locked(None, "auth.2fa.required_for_admin") is True
    assert _is_locked(None, "security.autoban.enabled") is True
    assert _is_locked(None, "catalog.limit_max_guest") is False


@pytest.mark.asyncio
async def test_require_2fa_blocks_role_without_admin_login():
    request = SimpleNamespace(
        url=SimpleNamespace(path="/api/v1/admin/users"),
        state=SimpleNamespace(app_token=None),
    )
    acc = SimpleNamespace(
        totp_enabled=False,
        role=SimpleNamespace(admin_login_allowed=False, key="manager"),
    )
    settings = SimpleNamespace(get_bool=AsyncMock(return_value=True))

    with pytest.raises(HTTPException) as exc:
        await require_2fa(request, acc, settings)

    assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_secret_setting_is_not_cached_in_valkey():
    row = SimpleNamespace(is_secret=True, value="enc:secret")
    session = AsyncMock()
    session.get = AsyncMock(return_value=row)
    vk = AsyncMock()
    box = SimpleNamespace(open=lambda value: "plain-secret")
    mngr = SystemSettingsMngr(session, vk, box, cache_ttl=300)

    value = await mngr.get("smtp.pass")

    assert value == "plain-secret"
    vk.get.assert_not_awaited()
    vk.set.assert_not_awaited()


@pytest.mark.asyncio
async def test_secret_setting_set_removes_cache_instead_of_writing_plaintext():
    session = AsyncMock()
    session.get = AsyncMock(return_value=None)
    session.add = MagicMock()
    session.flush = AsyncMock()
    vk = AsyncMock()
    box = SimpleNamespace(seal=lambda value: "enc:secret")
    mngr = SystemSettingsMngr(session, vk, box, cache_ttl=300)

    await mngr.set("smtp.pass", "plain-secret", is_secret=True)

    vk.set.assert_not_awaited()
    vk.delete.assert_awaited_once_with("settings:smtp.pass")


def _security_call(perms: dict, settings_patch: dict):
    from api.v1.admin.settings import security

    request = SimpleNamespace(state=SimpleNamespace(app_token=None), client=None)
    acc = SimpleNamespace(id=1, role=SimpleNamespace(key="admin", name="admin", perms=perms))
    mngr = SimpleNamespace(set=AsyncMock(), s=AsyncMock())
    patch = security.SecuritySettingsPatch(settings=settings_patch)
    return security, request, acc, mngr, patch


@pytest.mark.asyncio
async def test_security_endpoint_saves_auth_settings(monkeypatch):
    security, request, acc, mngr, patch = _security_call(
        {"settings": True}, {"auth.registration.email_required": "1"}
    )
    monkeypatch.setattr(security, "audit", AsyncMock())
    monkeypatch.setattr(security, "get_security_settings", AsyncMock(return_value="ok"))

    assert await security.update_security_settings(patch, request, mngr, AsyncMock(), acc) == "ok"
    mngr.set.assert_awaited_once_with("auth.registration.email_required", "1")


@pytest.mark.asyncio
async def test_security_endpoint_rejects_other_keys():
    security, request, acc, mngr, patch = _security_call(
        {"settings": True}, {"catalog.limit_max_guest": "10"}
    )
    with pytest.raises(HTTPException) as exc:
        await security.update_security_settings(patch, request, mngr, AsyncMock(), acc)
    assert exc.value.status_code == 400
    mngr.set.assert_not_awaited()


@pytest.mark.asyncio
async def test_security_endpoint_requires_security_edit():
    security, request, acc, mngr, patch = _security_call(
        {"settings": {"security": {"autoban": {"edit": True}}}}, {"auth.registration_enabled": "0"}
    )
    with pytest.raises(HTTPException) as exc:
        await security.update_security_settings(patch, request, mngr, AsyncMock(), acc)
    assert exc.value.status_code == 403
    mngr.set.assert_not_awaited()
