"""用户冻结服务：要服务设置开启 ``allow_freeze``，已冻结的服务始终可以解冻。"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from api.v1.user import services as user_services
from enums import UsvcStatus
from schemas.orders import OrderActionRequest

pytestmark = pytest.mark.unit


def _mngrs(status: str, settings: dict):
    usvc = SimpleNamespace(id=1, service_id=2, status=status, expires_at=None)
    service = SimpleNamespace(id=2, settings=settings)
    session = SimpleNamespace(
        scalar=AsyncMock(return_value=usvc),
        get=AsyncMock(return_value=service),
        commit=AsyncMock(),
    )
    usvc_mngr = SimpleNamespace(s=session, run_action=AsyncMock(return_value=usvc))
    return usvc_mngr, SimpleNamespace(s=session)


async def _call(action: str, usvc_mngr, svc_mngr):
    return await user_services.user_service_action(
        service_id=1,
        body=OrderActionRequest(action=action),
        request=SimpleNamespace(),
        acc=SimpleNamespace(id=7),
        usvc_mngr=usvc_mngr,
        svc_mngr=svc_mngr,
        vk=None,
        mail=None,
        triggers=None,
    )


@pytest.mark.asyncio
async def test_freeze_rejected_when_not_allowed():
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.ACTIVE, {})
    with pytest.raises(HTTPException) as exc:
        await _call("freeze", usvc_mngr, svc_mngr)
    assert exc.value.status_code == 403
    usvc_mngr.run_action.assert_not_awaited()


@pytest.mark.asyncio
async def test_freeze_allowed_when_enabled(monkeypatch):
    monkeypatch.setattr(user_services, "cancel_service_expire", AsyncMock())
    monkeypatch.setattr(user_services, "cancel_auto_renew", AsyncMock())
    monkeypatch.setattr(user_services.Order, "from_model", classmethod(lambda cls, m: m))
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.ACTIVE, {"allow_freeze": True})
    await _call("freeze", usvc_mngr, svc_mngr)
    usvc_mngr.run_action.assert_awaited_once()


@pytest.mark.asyncio
async def test_unfreeze_allowed_even_when_freeze_disabled(monkeypatch):
    monkeypatch.setattr(user_services.Order, "from_model", classmethod(lambda cls, m: m))
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.FROZEN, {})
    await _call("unfreeze", usvc_mngr, svc_mngr)
    usvc_mngr.run_action.assert_awaited_once()
