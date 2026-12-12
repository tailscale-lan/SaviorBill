"""管理员给用户设置新密码：越权防护、注销会话、审计。"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from api.v1.admin.users import admin_set_user_password
from schemas.user import UserPasswordSet
from security.sec.pwd import verify_pass

pytestmark = pytest.mark.unit


def _role(key: str, *, protected: bool = False, admin_login: bool = False, perms: dict | None = None):
    return SimpleNamespace(
        id={"owner": 1, "support": 3}.get(key, 2),
        key=key,
        name=key,
        is_protected=protected,
        admin_login_allowed=admin_login,
        perms=perms or {},
    )


OWNER = _role("owner", protected=True, admin_login=True, perms={"*": True})
SUPPORT = _role("support", admin_login=True, perms={"privacy": {"user": {"password": {"set": True}}}})
USER = _role("user", perms={"user": {"*": True}})


def _acc(id_: int, role):
    return SimpleNamespace(id=id_, role=role, pass_hash=None, last_security_change_at=None)


async def _call(caller, target, password="NewPass123"):
    session = SimpleNamespace(get=AsyncMock(return_value=target), add=MagicMock(), commit=AsyncMock())
    tokens = SimpleNamespace(revoke_all_sessions=AsyncMock())
    request = SimpleNamespace(client=SimpleNamespace(host="127.0.0.1"))
    await admin_set_user_password(
        request=request,
        user_id=target.id,
        body=UserPasswordSet(password=password),
        session=session,
        caller=caller,
        tokens=tokens,
    )
    return session, tokens


@pytest.mark.asyncio
async def test_support_sets_password_for_regular_user(monkeypatch):
    audit = AsyncMock()
    monkeypatch.setattr("api.v1.admin.users.audit", audit)
    target = _acc(10, USER)

    session, tokens = await _call(_acc(2, SUPPORT), target)

    assert verify_pass(target.pass_hash, "NewPass123")
    assert target.last_security_change_at is not None
    assert audit.await_args.kwargs["action"] == "privacy.user.password.set"
    # 哈希前提交一次释放连接，写入新密码后再提交一次。
    assert session.commit.await_count == 2
    tokens.revoke_all_sessions.assert_awaited_once_with(10)


@pytest.mark.asyncio
async def test_support_cannot_set_password_for_staff(monkeypatch):
    monkeypatch.setattr("api.v1.admin.users.audit", AsyncMock())
    target = _acc(11, SUPPORT)

    with pytest.raises(HTTPException) as exc:
        await _call(_acc(2, SUPPORT), target)
    assert exc.value.status_code == 403
    assert target.pass_hash is None


@pytest.mark.asyncio
async def test_nobody_but_owner_touches_owner(monkeypatch):
    monkeypatch.setattr("api.v1.admin.users.audit", AsyncMock())
    with pytest.raises(HTTPException) as exc:
        await _call(_acc(2, SUPPORT), _acc(1, OWNER))
    assert exc.value.status_code == 403


@pytest.mark.asyncio
async def test_owner_sets_password_for_staff(monkeypatch):
    monkeypatch.setattr("api.v1.admin.users.audit", AsyncMock())
    target = _acc(11, SUPPORT)
    _, tokens = await _call(_acc(1, OWNER), target)
    assert verify_pass(target.pass_hash, "NewPass123")
    tokens.revoke_all_sessions.assert_awaited_once_with(11)


@pytest.mark.asyncio
async def test_own_account_goes_through_profile(monkeypatch):
    monkeypatch.setattr("api.v1.admin.users.audit", AsyncMock())
    me = _acc(2, SUPPORT)
    with pytest.raises(HTTPException) as exc:
        await _call(me, me)
    assert exc.value.status_code == 409


def test_password_length_is_validated():
    with pytest.raises(ValueError):
        UserPasswordSet(password="short")
