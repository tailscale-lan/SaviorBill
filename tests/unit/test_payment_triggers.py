"""支付触发器：账单取消后才到账的付款标记为迟到付款。"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from dependencies.payment import PayMngr
from enums import PayStatus, PayTarget
from lifecycle.triggers import TriggerEvent
from lua.schemas import LuaRequest

pytestmark = pytest.mark.unit


def _payment(status):
    return SimpleNamespace(
        id=5, account_id=1, status=status, target=PayTarget.BALANCE, user_svc_id=None,
        amount=Decimal("10.00"), currency="CNY", provider="alipay", external_id=None,
        public_data={}, private_data={}, lua_script_version=1,
        created_at=datetime(2026, 12, 12, tzinfo=timezone.utc),
    )


def _mngr(payment, private, monkeypatch):
    session = MagicMock(
        get=AsyncMock(side_effect=lambda model, pk, **kw: payment if pk == 5 else None),
        flush=AsyncMock(),
        commit=AsyncMock(),
    )
    outbox = AsyncMock()
    monkeypatch.setattr("services.trigger_events.enqueue_trigger_event", outbox)
    mngr = PayMngr(session, bus=MagicMock(), box=MagicMock())
    mngr._provider = AsyncMock(return_value=SimpleNamespace(slug="alipay", script_version=1))
    mngr._script = AsyncMock(return_value=(SimpleNamespace(), "pay.lua", 1, None))
    mngr._secrets = MagicMock(return_value={})
    mngr.runner = SimpleNamespace(run_payment=AsyncMock(return_value={"private": private}))
    mngr._locate = AsyncMock(return_value=payment)

    async def settle(p, priv, commit=True):
        if p.status == PayStatus.CANCELLED:
            priv["late_paid"] = True
        p.status = PayStatus.PAID

    mngr._settle = AsyncMock(side_effect=settle)
    return mngr, outbox


def _events(outbox):
    return [c.args[1] for c in outbox.await_args_list]


@pytest.mark.asyncio
async def test_callback_on_cancelled_payment_is_flagged_late(monkeypatch):
    payment = _payment(PayStatus.CANCELLED)
    mngr, dispatcher = _mngr(payment, {"ok": True, "paid": True}, monkeypatch)
    await mngr.callback("alipay", LuaRequest(method="POST", ip="1.1.1.1", headers={}, query={}, body={}))
    assert payment.status == PayStatus.PAID
    assert payment.private_data["late_paid"] is True
    assert TriggerEvent.PAYMENT_LATE_PAID in _events(dispatcher)


@pytest.mark.asyncio
async def test_callback_on_pending_payment_is_not_late(monkeypatch):
    payment = _payment(PayStatus.PENDING)
    mngr, dispatcher = _mngr(payment, {"ok": True, "paid": True}, monkeypatch)
    await mngr.callback("alipay", LuaRequest(method="POST", ip="1.1.1.1", headers={}, query={}, body={}))
    assert "late_paid" not in payment.private_data
    assert TriggerEvent.PAYMENT_LATE_PAID not in _events(dispatcher)
