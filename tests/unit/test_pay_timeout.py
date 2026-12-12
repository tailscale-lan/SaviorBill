"""未付款账单超时自动取消。"""

from __future__ import annotations

from datetime import timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest

import services.billing_executor as be
from enums import PayStatus
from services.billing_executor import BillingExecutor
from utils.datetime_utils import utc_now

pytestmark = pytest.mark.unit


def _executor(monkeypatch, *, timeout: int, age_min: int):
    cfg = SimpleNamespace(
        BILLING_CONCURRENCY=1,
        BILLING_ATTEMPTS_KEY="billing:pay_attempts",
        BILLING_PAY_RECHECK_INTERVAL=300,
        BILLING_PAY_RECHECK_MAX=5,
        SETTINGS_CACHE_TTL=1,
        SECRETS_KEY=None,
    )
    ex = BillingExecutor(AsyncMock(), cfg)
    pay = SimpleNamespace(
        id=9, account_id=7, status=PayStatus.PENDING, user_svc_id=None,
        created_at=utc_now() - timedelta(minutes=age_min),
    )
    session = SimpleNamespace(get=AsyncMock(return_value=pay))
    mngr = SimpleNamespace(recheck=AsyncMock(return_value=pay), cancel_pending=AsyncMock())
    monkeypatch.setattr(ex, "_pay_mngr", AsyncMock(return_value=mngr))
    monkeypatch.setattr(ex, "_pay_timeout", AsyncMock(return_value=timeout))
    scheduled = AsyncMock()
    monkeypatch.setattr(be, "schedule_payment_recheck", scheduled)
    ex.vk.hincrby = AsyncMock(return_value=1)
    return ex, session, pay, mngr, scheduled


@pytest.mark.asyncio
async def test_unpaid_payment_is_cancelled_after_timeout(monkeypatch):
    ex, session, pay, mngr, scheduled = _executor(monkeypatch, timeout=30, age_min=31)
    await ex.exec_pay_recheck(session, pay.id)
    mngr.cancel_pending.assert_awaited_once_with(9, 7)
    scheduled.assert_not_awaited()


@pytest.mark.asyncio
async def test_recheck_before_timeout_is_capped_at_deadline(monkeypatch):
    ex, session, pay, mngr, scheduled = _executor(monkeypatch, timeout=30, age_min=28)
    await ex.exec_pay_recheck(session, pay.id)
    mngr.cancel_pending.assert_not_awaited()
    nxt = scheduled.await_args.args[2]
    assert nxt == pay.created_at + timedelta(minutes=30)
    assert pay.status == PayStatus.PENDING


@pytest.mark.asyncio
async def test_zero_timeout_keeps_wait_after_max_rechecks(monkeypatch):
    ex, session, pay, mngr, scheduled = _executor(monkeypatch, timeout=0, age_min=120)
    ex.vk.hincrby = AsyncMock(return_value=5)
    await ex.exec_pay_recheck(session, pay.id)
    mngr.cancel_pending.assert_not_awaited()
    assert pay.status == PayStatus.WAIT
