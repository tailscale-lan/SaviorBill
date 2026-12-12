"""邮箱注册：后缀白名单、按邮箱生成登录名、注册接口、未验证不返佣。"""

from __future__ import annotations

from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock

import pytest
from fastapi import HTTPException

from models.user import UserMngr
from schemas.auth import Reg
from services.email_policy import check_email_domain, is_domain_allowed, parse_domains
from services.referral import ReferralMngr

pytestmark = pytest.mark.unit


def _settings(values: dict) -> SimpleNamespace:
    async def get(key, default=None):
        return values.get(key, default)

    async def get_bool(key, default=False):
        return bool(values.get(key, default))

    return SimpleNamespace(get=get, get_bool=get_bool)


def _cfg(allowed: str | None = None) -> SimpleNamespace:
    return SimpleNamespace(AUTH_EMAIL_DOMAINS_ALLOWED=allowed)


def _banned(result: bool = False) -> SimpleNamespace:
    return SimpleNamespace(is_banned=AsyncMock(return_value=result))


class TestEmailPolicy:
    def test_parse_keeps_order_and_dedupes(self) -> None:
        raw = "QQ.com, @163.com\n126.com qq.com,,"
        assert parse_domains(raw) == ["qq.com", "163.com", "126.com"]

    def test_parse_empty(self) -> None:
        assert parse_domains(None) == []
        assert parse_domains("  ") == []

    def test_empty_list_allows_any(self) -> None:
        assert is_domain_allowed("a@any.org", _cfg())

    def test_whitelist(self) -> None:
        cfg = _cfg("qq.com,163.com")
        assert is_domain_allowed("a@qq.com", cfg)
        assert not is_domain_allowed("a@mail.ru", cfg)

    async def test_check_rejects_banned_first(self) -> None:
        with pytest.raises(HTTPException) as exc:
            await check_email_domain("a@qq.com", _cfg(), _banned(True))
        assert exc.value.detail == "registration from this email domain is not allowed"

    async def test_check_rejects_outside_whitelist(self) -> None:
        with pytest.raises(HTTPException) as exc:
            await check_email_domain("a@gmail.com", _cfg("qq.com"), _banned())
        assert exc.value.status_code == 400
        assert exc.value.detail == "email domain is not in the allowed list"


class TestLoginFromEmail:
    @staticmethod
    def _mngr(taken: set[str]) -> UserMngr:
        mngr = UserMngr(SimpleNamespace(scalars=AsyncMock(return_value=list(taken))))
        mngr.by_login = AsyncMock(side_effect=lambda login: object() if login in taken else None)
        return mngr

    async def test_uses_local_part(self) -> None:
        assert await self._mngr(set()).login_from_email("Zhang.San@qq.com") == "Zhang.San"

    async def test_strips_invalid_chars(self) -> None:
        assert await self._mngr(set()).login_from_email("li+vpn@qq.com") == "livpn"

    async def test_pads_short_base(self) -> None:
        assert await self._mngr(set()).login_from_email("a@qq.com") == "a00"

    async def test_only_invalid_chars(self) -> None:
        assert await self._mngr(set()).login_from_email("++@qq.com") == "user"

    async def test_adds_number_when_taken(self) -> None:
        taken = {"ivan", "ivan2", "ivan3"}
        assert await self._mngr(taken).login_from_email("ivan@qq.com") == "ivan4"


class TestRegisterSchema:
    def test_login_optional(self) -> None:
        body = Reg(email="a@qq.com", password="password123")
        assert body.login is None


class TestRegister:
    @staticmethod
    async def _call(body: Reg, values: dict, mngr, allowed: str | None = None) -> object:
        from api.v1.auth.local import register

        return await register(
            body=body,
            request=SimpleNamespace(
                client=None,
                headers={},
                app=SimpleNamespace(state=SimpleNamespace(settings=_cfg(allowed))),
            ),
            response=MagicMock(),
            mngr=mngr,
            banned_domains=_banned(),
            tokens=AsyncMock(),
            triggers=AsyncMock(),
            settings=_settings(values),
            verify=SimpleNamespace(sender=SimpleNamespace(configured=False)),
        )

    async def test_requires_email_without_login(self) -> None:
        with pytest.raises(HTTPException) as exc:
            await self._call(
                Reg(password="password123"), {"auth.registration_enabled": True}, AsyncMock()
            )
        assert exc.value.detail == "email is required"

    async def test_email_required_setting(self) -> None:
        values = {"auth.registration_enabled": True, "auth.registration.email_required": True}
        with pytest.raises(HTTPException) as exc:
            await self._call(Reg(login="ivan", password="password123"), values, AsyncMock())
        assert exc.value.detail == "email is required"

    async def test_outside_whitelist_rejected(self) -> None:
        values = {"auth.registration_enabled": True}
        with pytest.raises(HTTPException) as exc:
            await self._call(
                Reg(email="a@gmail.com", password="password123"), values, AsyncMock(), "qq.com"
            )
        assert exc.value.detail == "email domain is not in the allowed list"


class TestReferralRequiresVerified:
    @staticmethod
    def _session(require: str | None) -> SimpleNamespace:
        rows = {
            "referral.require_verified": SimpleNamespace(value=require) if require else None,
            "referral.percent": SimpleNamespace(value="10"),
        }
        return SimpleNamespace(get=AsyncMock(side_effect=lambda _m, key: rows.get(key)))

    @staticmethod
    def _buyer(verified: bool) -> SimpleNamespace:
        return SimpleNamespace(id=2, referred_by=1, is_verified=verified)

    async def test_unverified_buyer_gets_no_bonus_when_required(self) -> None:
        mngr = ReferralMngr(self._session("true"))
        assert await mngr.credit(self._buyer(False), None, Decimal("100")) is None

    async def test_verified_buyer_passes_the_check(self) -> None:
        mngr = ReferralMngr(self._session("true"))
        mngr._global_percent = AsyncMock(return_value=Decimal("0"))
        # 百分比为 0 时不返佣，但能走到计算这一步说明没被验证条件拦下。
        assert await mngr.credit(self._buyer(True), None, Decimal("100")) is None
        mngr._global_percent.assert_awaited_once()

    async def test_setting_off_keeps_old_behaviour(self) -> None:
        mngr = ReferralMngr(self._session(None))
        mngr._global_percent = AsyncMock(return_value=Decimal("0"))
        await mngr.credit(self._buyer(False), None, Decimal("100"))
        mngr._global_percent.assert_awaited_once()
