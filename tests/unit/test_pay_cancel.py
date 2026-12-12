"""买家取消未付款账单，以及支付窗口倒计时的时长。"""

from __future__ import annotations

from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest

from api.v1.branding import _unpaid_close_min
from dependencies.payment import PayMngr
from enums import PayStatus

pytestmark = pytest.mark.unit


def _mngr(payment):
    session = MagicMock()
    session.get = AsyncMock(return_value=payment)
    mngr = PayMngr(session, bus=MagicMock(), box=MagicMock())
    mngr.cancel_unpaid = AsyncMock(side_effect=lambda p, *, reason: p)
    return mngr


@pytest.mark.asyncio
async def test_cancel_pending_releases_like_unpaid_close():
    pay = SimpleNamespace(id=9, account_id=7, status=PayStatus.PENDING)
    mngr = _mngr(pay)

    assert await mngr.cancel_pending(9, 7) is pay
    mngr.cancel_unpaid.assert_awaited_once_with(pay, reason="user_cancelled")


@pytest.mark.asyncio
@pytest.mark.parametrize(
    "pay",
    [
        None,
        SimpleNamespace(id=9, account_id=8, status=PayStatus.PENDING),
        SimpleNamespace(id=9, account_id=7, status=PayStatus.PAID),
    ],
)
async def test_cancel_pending_ignores_foreign_or_closed(pay):
    mngr = _mngr(pay)

    assert await mngr.cancel_pending(9, 7) is None
    mngr.cancel_unpaid.assert_not_awaited()


class _Settings:
    def __init__(self, values: dict[str, int | None]) -> None:
        self.values = values

    async def get_int(self, key: str, default: int | None = None) -> int | None:
        return self.values.get(key, default)


_CFG = SimpleNamespace(
    BILLING_PAY_RECHECK_AFTER=900,
    BILLING_PAY_RECHECK_INTERVAL=300,
    BILLING_PAY_RECHECK_MAX=5,
)


@pytest.mark.asyncio
async def test_countdown_follows_recheck_policy():
    assert await _unpaid_close_min(_Settings({}), _CFG) == 35
    custom = {
        "billing.pay_recheck.after_sec": 600,
        "billing.pay_recheck.interval_sec": 90,
        "billing.pay_recheck.max_attempts": 3,
    }
    assert await _unpaid_close_min(_Settings(custom), _CFG) == 13
