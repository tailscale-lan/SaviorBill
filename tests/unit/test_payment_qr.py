"""支付二维码字段和“查询单个支付”接口。"""

from __future__ import annotations

from datetime import datetime, timezone
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from fastapi import HTTPException

from api.v1.user.purchases import my_purchase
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


@pytest.mark.asyncio
async def test_own_payment_exposes_qr_code():
    pay = _payment(5, {"qr_code": "weixin://wxpay/bizpayurl?pr=x"})
    session = SimpleNamespace(get=AsyncMock(return_value=pay))
    res = await my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert res.payment_qr == "weixin://wxpay/bizpayurl?pr=x"
    assert res.payment_url is None


@pytest.mark.asyncio
async def test_pay_url_is_kept_without_qr():
    pay = _payment(5, {"pay_url": "https://pay.example.com/x"})
    session = SimpleNamespace(get=AsyncMock(return_value=pay))
    res = await my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert res.payment_url == "https://pay.example.com/x" and res.payment_qr is None


@pytest.mark.asyncio
async def test_someone_elses_payment_is_not_found():
    session = SimpleNamespace(get=AsyncMock(return_value=_payment(6, {})))
    with pytest.raises(HTTPException) as exc:
        await my_purchase(payment_id=7, acc=SimpleNamespace(id=5), session=session)
    assert exc.value.status_code == 404


@pytest.mark.asyncio
async def test_cancel_pending_payment():
    from api.v1.user.purchases import cancel_my_purchase

    pay = _payment(5, {"qr_code": "x"})
    pay.status = "cancelled"
    mngr = SimpleNamespace(cancel_pending=AsyncMock(return_value=pay), s=SimpleNamespace(commit=AsyncMock()))
    res = await cancel_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr)
    assert res.status == "cancelled"
    mngr.cancel_pending.assert_awaited_once_with(7, 5)
    mngr.s.commit.assert_awaited_once()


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
        await cancel_my_purchase(payment_id=7, acc=SimpleNamespace(id=5), pay_mngr=mngr)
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
