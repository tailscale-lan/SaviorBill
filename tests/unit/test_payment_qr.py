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
