"""Начисление реферальных бонусов пригласившему (ReferralMngr)."""

from __future__ import annotations

import logging
from decimal import Decimal, ROUND_HALF_UP

from sqlalchemy.ext.asyncio import AsyncSession

from core.settings_def import by_key
from dependencies.guards import FAIL_CLOSED_KEY, check_guards, has_guards
from models.system_settings import SystemSettingsModel
from models.user import UserModel
from services.account import lock_account
from utils.datetime_utils import utc_now

log = logging.getLogger("saviorbill.referral")

_CENT = Decimal("0.01")
_HUNDRED = Decimal("100")


class ReferralMngr:
    """Начисляет бонус рефереру за покупку приглашённого пользователя."""

    def __init__(self, session: AsyncSession) -> None:
        self.s = session

    async def _global_percent(self) -> Decimal:
        row = await self.s.get(SystemSettingsModel, "referral.percent")
        if row is None or not row.value:
            return Decimal("0")
        try:
            return Decimal(str(row.value))
        except (ArithmeticError, ValueError):
            return Decimal("0")

    async def _flag(self, key: str) -> bool:
        row = await self.s.get(SystemSettingsModel, key)
        return bool(row and row.value and by_key(key).cast(row.value))

    async def _guard_denied(self, buyer: UserModel, service, amount: Decimal) -> bool:
        """插件的 ``referral.credit`` 检查（如同一人邀请自己的小号）。"""
        if not has_guards("referral.credit"):
            return False
        denied = await check_guards(
            "referral.credit",
            {
                "account_id": buyer.id,
                "email": buyer.email,
                "data": {
                    "referrer_id": buyer.referred_by,
                    "service_id": getattr(service, "id", None),
                    "amount": str(amount),
                },
            },
            fail_closed=await self._flag(FAIL_CLOSED_KEY),
        )
        if denied is None:
            return False
        log.info(
            "referral bonus for account %s withheld by plugin guard: %s",
            buyer.id,
            denied.code,
        )
        return True

    @staticmethod
    def _from_settings(settings: dict, amount: Decimal) -> Decimal | None:
        """Вычислить бонус по настройкам услуги (или ``None``, если их нет)."""
        raw_amount = settings.get("referral_amount")
        if raw_amount not in (None, ""):
            try:
                return Decimal(str(raw_amount))
            except (ArithmeticError, ValueError):
                return None
        raw_percent = settings.get("referral_percent")
        if raw_percent not in (None, ""):
            try:
                return amount * Decimal(str(raw_percent)) / _HUNDRED
            except (ArithmeticError, ValueError):
                return None
        return None

    async def credit(
        self, buyer: UserModel, service, amount: Decimal
    ) -> Decimal | None:
        """Начислить бонус рефереру за покупку.

        :arg buyer: покупатель (приглашённый пользователь).
        :arg service: эталонная услуга (для per-service переопределения); может
            быть ``None``.
        :arg amount: сумма покупки, от которой считается процент.
        :return: начисленный бонус или ``None``, если начисления не было.
        """
        if buyer is None or buyer.referred_by is None or amount <= 0:
            return None
        if buyer.referred_by == buyer.id:
            return None
        # 开启后被邀请人验证邮箱前不返佣：每个小号都得有一个能收信的邮箱。
        if not buyer.is_verified and await self._flag("referral.require_verified"):
            return None
        if await self._guard_denied(buyer, service, amount):
            return None

        settings = (getattr(service, "settings", None) or {}) if service else {}
        bonus = self._from_settings(settings, amount)
        if bonus is None:
            bonus = amount * (await self._global_percent()) / _HUNDRED

        bonus = bonus.quantize(_CENT, rounding=ROUND_HALF_UP)
        if bonus <= 0:
            return None

        referrer = await lock_account(self.s, buyer.referred_by)
        if referrer is None:
            return None
        referrer.bonus_balance += bonus
        referrer.referral_bonus_earned += bonus
        await self.s.flush()
        return bonus

    async def revoke(self, usvc) -> dict | None:
        """退款时收回这笔订单发出的返利（``private_data.referral_credit``）。

        只扣邀请人现有的抵扣金，不扣成负数；没扣够的部分记为 ``shortfall``，
        与 ``PayMngr._apply_refund`` 对余额的处理一致。已收回过的不再重复处理。

        :return: 收回情况 ``{referrer_id, amount, revoked, shortfall}``，没有返利时 ``None``。
        """
        credit = (usvc.private_data or {}).get("referral_credit") or {}
        if not credit or credit.get("revoked_at"):
            return None
        amount = Decimal(str(credit.get("amount") or "0"))
        if amount <= 0 or not credit.get("referrer_id"):
            return None
        referrer = await lock_account(self.s, int(credit["referrer_id"]))
        if referrer is None:
            return None
        revoked = min(referrer.bonus_balance, amount)
        referrer.bonus_balance -= revoked
        referrer.referral_bonus_earned = max(referrer.referral_bonus_earned - amount, Decimal("0"))
        usvc.private_data = {
            **(usvc.private_data or {}),
            "referral_credit": {**credit, "revoked": str(revoked), "revoked_at": utc_now().isoformat()},
        }
        await self.s.flush()
        return {
            "referrer_id": referrer.id,
            "amount": str(amount),
            "revoked": str(revoked),
            "shortfall": str(amount - revoked),
        }


__all__ = ["ReferralMngr"]
