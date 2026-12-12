"""支付渠道单笔金额上下限。"""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from api.v1.admin.purchases import _check_amount_limits
from dependencies.payment import PayMngr

pytestmark = pytest.mark.unit


def _mngr(min_amount=None, max_amount=None) -> PayMngr:
    session = MagicMock(flush=AsyncMock())
    mngr = PayMngr(session, bus=MagicMock(), box=MagicMock(), recheck_after_sec=900)
    prov = SimpleNamespace(
        slug="alipay", currency="RUB", currencies=[], fee_enabled=False,
        min_amount=min_amount, max_amount=max_amount, script_version=None,
    )
    mngr._provider = AsyncMock(return_value=prov)
    mngr._script = AsyncMock(return_value=(MagicMock(), "x.lua", 1))
    mngr._secrets = MagicMock(return_value={})
    mngr.runner = SimpleNamespace(run_payment=AsyncMock(return_value={"public": {"pay_url": "https://p"}}))
    return mngr


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "amount,detail",
    [("4.99", "payment amount is below the provider minimum"), ("500.01", "payment amount is above the provider maximum")],
)
async def test_amount_outside_limits_is_refused(amount, detail):
    mngr = _mngr(Decimal("5"), Decimal("500"))
    with pytest.raises(HTTPException) as exc:
        await mngr.create(SimpleNamespace(id=1), Decimal(amount), "alipay")
    assert exc.value.status_code == 400 and exc.value.detail == detail
    mngr.runner.run_payment.assert_not_awaited()


@pytest.mark.asyncio
async def test_amount_on_the_limit_is_accepted(monkeypatch):
    monkeypatch.setattr("dependencies.payment.schedule_payment_recheck", AsyncMock())
    mngr = _mngr(Decimal("5"), Decimal("500"))
    payment = await mngr.create(SimpleNamespace(id=1), Decimal("500"), "alipay")
    assert payment.amount == Decimal("500.00")


def test_min_above_max_is_rejected():
    _check_amount_limits(Decimal("1"), None)
    with pytest.raises(HTTPException) as exc:
        _check_amount_limits(Decimal("10"), Decimal("5"))
    assert exc.value.status_code == 422
