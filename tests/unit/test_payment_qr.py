"""支付二维码字段、取消账单和“查单”接口。"""

from __future__ import annotations

import json
from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from api.v1.user.purchases import get_my_purchase
from models.user_payments import UserPaymentsModel

pytestmark = pytest.mark.unit


def _payment(account_id: int, public_data: dict) -> UserPaymentsModel:
    return UserPaymentsModel(
        id=7,
        account_id=account_id,
        provider="epay",
        amount=Decimal("10.00"),
        currency="CNY",
        status="pending",
        target="balance",
        public_data=public_data,
        created_at=datetime(2026, 12, 11, tzinfo=timezone.utc),
    )


@pytest.fixture
def no_operation(monkeypatch):
    monkeypatch.setattr(
        "api.v1.user.purchases.latest_operation_for_target", AsyncMock(return_value=None)
    )


@pytest.mark.asyncio
async def test_own_payment_exposes_qr_code(no_operation):
    pay = _payment(5, {"qr_code": "weixin://wxpay/bizpayurl?pr=x"})
    session = SimpleNamespace(scalar=AsyncMock(return_value=pay))
    res = await get_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert res.payment_qr == "weixin://wxpay/bizpayurl?pr=x"
    assert res.payment_url is None


@pytest.mark.asyncio
async def test_pay_url_is_kept_without_qr(no_operation):
    pay = _payment(5, {"pay_url": "https://pay.example.com/x"})
    session = SimpleNamespace(scalar=AsyncMock(return_value=pay))
    res = await get_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert res.payment_url == "https://pay.example.com/x" and res.payment_qr is None


@pytest.mark.asyncio
async def test_someone_elses_payment_is_not_found(no_operation):
    session = SimpleNamespace(scalar=AsyncMock(return_value=None))
    with pytest.raises(HTTPException) as exc:
        await get_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_cancel_pending_payment():
    from api.v1.user.purchases import cancel_my_purchase

    pay = _payment(5, {"qr_code": "x"})
    pay.status = "cancelled"
    mngr = SimpleNamespace(cancel_pending=AsyncMock(return_value=pay), s=SimpleNamespace(commit=AsyncMock()))
    vk = SimpleNamespace(publish=AsyncMock())
    res = await cancel_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr, vk=vk)
    assert res.status == "cancelled"
    mngr.cancel_pending.assert_awaited_once_with(7, 5)
    mngr.s.commit.assert_awaited_once()
    # 其他标签页里开着的支付窗口靠这条事件立即关掉。
    channel, raw = vk.publish.await_args.args
    assert channel == "sse:account:5"
    assert json.loads(raw)["event"] == "payment.updated"
    assert json.loads(raw)["data"]["status"] == "cancelled"


@pytest.mark.asyncio
@pytest.mark.parametrize("owner,code", [(5, 409), (6, 404)])
async def test_cancel_refuses_paid_or_foreign(owner, code):
    from api.v1.user.purchases import cancel_my_purchase

    pay = _payment(owner, {})
    pay.status = "paid"
    mngr = SimpleNamespace(
        cancel_pending=AsyncMock(return_value=None),
        s=SimpleNamespace(get=AsyncMock(return_value=pay), commit=AsyncMock()),
    )
    with pytest.raises(HTTPException) as exc:
        await cancel_my_purchase(
            payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr, vk=SimpleNamespace(publish=AsyncMock())
        )
    assert exc.value.status_code == code
    mngr.s.commit.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("hide", [True, False])
async def test_purchases_list_can_hide_cancelled(monkeypatch, hide):
    from api.v1.user import purchases

    seen = {}

    async def fake_paginate(session, stmt, mapper, limit, offset):
        seen["sql"] = str(stmt.compile(compile_kwargs={"literal_binds": True}))
        return [], 0, False

    monkeypatch.setattr(purchases, "paginate", fake_paginate)
    await purchases.my_purchases(
        pp=SimpleNamespace(limit=10, offset=0), hide_cancelled=hide, acc=SimpleNamespace(id=5), session=None
    )
    assert ("'cancelled'" in seen["sql"]) is hide


def test_payment_create_accepts_only_known_devices():
    """``device`` 只接受 pc / mobile，缺省为空。"""
    from pydantic import ValidationError

    from schemas.payments import PaymentCreate

    assert PaymentCreate(amount=1, provider="alipay").device is None
    assert PaymentCreate(amount=1, provider="alipay", device="mobile").device == "mobile"
    with pytest.raises(ValidationError):
        PaymentCreate(amount=1, provider="alipay", device="tablet")


def _check_mngr(pay):
    return SimpleNamespace(s=SimpleNamespace(get=AsyncMock(return_value=pay), commit=AsyncMock()))


@pytest.fixture
def ops(monkeypatch):
    """查单接口用到的操作函数：默认没有进行中的操作。"""
    created = SimpleNamespace(id=91, status="pending", kind="payment.recheck")
    mocks = SimpleNamespace(
        latest=AsyncMock(return_value=None),
        create=AsyncMock(return_value=(created, True)),
        enqueue=AsyncMock(),
        publish=AsyncMock(),
    )
    monkeypatch.setattr("api.v1.user.purchases.latest_operation_for_target", mocks.latest)
    monkeypatch.setattr("api.v1.user.purchases.create_operation", mocks.create)
    monkeypatch.setattr("api.v1.user.purchases.enqueue_operation_task", mocks.enqueue)
    monkeypatch.setattr("api.v1.user.purchases.publish_operation_updated", mocks.publish)
    return mocks


@pytest.mark.asyncio
async def test_check_queues_recheck_operation_instead_of_calling_provider(ops):
    from api.v1.user.purchases import check_my_purchase

    pay = _payment(5, {})
    mngr = _check_mngr(pay)
    vk = SimpleNamespace(set=AsyncMock(return_value=True))
    res = await check_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr, vk=vk)
    assert res.status == "pending" and res.operation_id == 91
    assert ops.create.await_args.kwargs["kind"] == "payment.recheck"
    ops.enqueue.assert_awaited_once()
    mngr.s.commit.assert_awaited_once()
    ops.publish.assert_awaited_once()


@pytest.mark.asyncio
async def test_check_skips_while_another_operation_runs(ops):
    from api.v1.user.purchases import check_my_purchase

    ops.latest.return_value = SimpleNamespace(id=90, status="processing")
    vk = SimpleNamespace(set=AsyncMock(return_value=True))
    res = await check_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=_check_mngr(_payment(5, {})), vk=vk)
    assert res.operation_id == 90
    ops.create.assert_not_awaited()
    vk.set.assert_not_awaited()


@pytest.mark.asyncio
async def test_check_is_throttled_and_skips_closed_payments(ops):
    from api.v1.user.purchases import check_my_purchase

    pay = _payment(5, {})
    mngr = _check_mngr(pay)
    throttled = SimpleNamespace(set=AsyncMock(return_value=None))
    await check_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr, vk=throttled)
    pay.status = "paid"
    await check_my_purchase(
        payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr, vk=SimpleNamespace(set=AsyncMock(return_value=True))
    )
    ops.create.assert_not_awaited()


@pytest.mark.asyncio
async def test_check_foreign_payment_is_not_found(ops):
    from api.v1.user.purchases import check_my_purchase

    with pytest.raises(HTTPException) as exc:
        await check_my_purchase(
            payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=_check_mngr(_payment(6, {})), vk=SimpleNamespace(set=AsyncMock())
        )
    assert exc.value.status_code == 404
