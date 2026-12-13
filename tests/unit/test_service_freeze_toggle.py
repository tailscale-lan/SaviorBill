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
    service = SimpleNamespace(id=2, settings=settings, delivery="lua")
    session = SimpleNamespace(
        scalar=AsyncMock(return_value=usvc),
        get=AsyncMock(return_value=service),
        commit=AsyncMock(),
    )
    return SimpleNamespace(s=session), SimpleNamespace(s=session)


@pytest.fixture
def ops(monkeypatch):
    """动作改为异步操作：只验证是否排队，不执行。"""
    op = SimpleNamespace(id=5)
    create = AsyncMock(return_value=(op, True))
    monkeypatch.setattr(user_services, "create_operation", create)
    monkeypatch.setattr(user_services, "enqueue_operation_task", AsyncMock())
    monkeypatch.setattr(user_services, "publish_operation_updated", AsyncMock())
    monkeypatch.setattr(user_services.Operation, "from_model", classmethod(lambda cls, m: m))
    return create


async def _call(action: str, usvc_mngr, svc_mngr):
    return await user_services.user_service_action(
        service_id=1,
        body=OrderActionRequest(action=action),
        request=SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(valkey=None))),
        response=SimpleNamespace(headers={}),
        idempotency_key=None,
        acc=SimpleNamespace(id=7),
        usvc_mngr=usvc_mngr,
        svc_mngr=svc_mngr,
        vk=None,
        mail=None,
    )


@pytest.mark.asyncio
async def test_freeze_rejected_when_not_allowed(ops):
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.ACTIVE, {})
    with pytest.raises(HTTPException) as exc:
        await _call("freeze", usvc_mngr, svc_mngr)
    assert exc.value.status_code == 403
    ops.assert_not_awaited()


@pytest.mark.asyncio
async def test_freeze_allowed_when_enabled(ops):
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.ACTIVE, {"allow_freeze": True})
    await _call("freeze", usvc_mngr, svc_mngr)
    assert ops.await_args.kwargs["request_payload"]["action"] == "freeze"


@pytest.mark.asyncio
async def test_unfreeze_allowed_even_when_freeze_disabled(ops):
    usvc_mngr, svc_mngr = _mngrs(UsvcStatus.FROZEN, {})
    await _call("unfreeze", usvc_mngr, svc_mngr)
    assert ops.await_args.kwargs["request_payload"]["action"] == "unfreeze"
