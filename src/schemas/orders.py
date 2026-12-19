"""Контракты заказов (выданных услуг)."""

from __future__ import annotations

import re
from datetime import datetime
from decimal import Decimal
from typing import Any
from urllib.parse import quote, urlsplit

from pydantic import BaseModel, ConfigDict, Field, field_validator

from schemas.types import PluginFields


_PUBLIC_REF = re.compile(r"\{\{\s*public\.([A-Za-z0-9_]+)\s*\}\}")


def resolve_instructions_url(settings: Any, public_data: Any) -> str | None:
    """服务设置 ``instructions_url`` 换成订单自己的链接，填了就让“使用说明”按钮直接打开它。

    模板里用 ``{{public.<字段>}}`` 引用订单的 public_data，写法与清单的数据绑定一致。
    整个模板只有一个引用时原样代入（如订阅链接本身就是教程页），嵌在其他文字里时按
    URL 编码代入。引用的字段为空、结果不是 http/https 地址时返回 None，不显示坏链接。
    """
    template = settings.get("instructions_url") if isinstance(settings, dict) else None
    if not isinstance(template, str) or not template.strip():
        return None
    template = template.strip()
    public = public_data if isinstance(public_data, dict) else {}
    whole = _PUBLIC_REF.fullmatch(template) is not None
    missing = False

    def _value(m: re.Match[str]) -> str:
        nonlocal missing
        value = public.get(m.group(1))
        if value is None or isinstance(value, (dict, list)) or str(value) == "":
            missing = True
            return ""
        return str(value) if whole else quote(str(value), safe="")

    url = _PUBLIC_REF.sub(_value, template)
    if missing:
        return None
    parts = urlsplit(url)
    if parts.scheme not in ("http", "https") or not parts.netloc:
        return None
    return url


class OrderCreate(BaseModel):
    """Create service order."""

    service_id: int = Field(description="Service ID")
    promocode: str | None = Field(
        default=None, max_length=64, description="Discount promo code (optional)"
    )
    custom_amount: Decimal | None = Field(
        default=None, gt=0, description="Arbitrary sum for price_type=custom"
    )
    tier_code: str | None = Field(
        default=None, max_length=64, description="Subtier code for price_type=tiered"
    )
    components: dict[str, Any] | None = Field(
        default=None, description="Component quantities for price_type=configurable"
    )
    form: dict[str, Any] | None = Field(
        default=None, description="Client form values (e.g. steam_login) for price_type=custom"
    )
    plugin_fields: PluginFields


class Order(BaseModel):
    """Public order."""

    model_config = ConfigDict(from_attributes=True)

    id: int
    service_id: int
    payment_id: int | None = None
    operation_id: int | None = None
    status: str = Field(description="Service status")
    price: Decimal
    discount: Decimal
    order_config: dict = Field(
        default_factory=dict,
        description="Snapshot of user selection (tier, components, form)",
    )
    pending_order_config: dict | None = Field(
        default=None,
        description="Scheduled config for next billing period",
    )
    pending_apply_at: datetime | None = Field(
        default=None,
        description="Timestamp when pending_order_config will be applied",
    )
    auto_renew: bool = Field(
        default=False,
        description="Whether automatic balance renewal is enabled",
    )
    auto_renew_last_error: str | None = Field(
        default=None,
        description="Last auto-renewal error if any",
    )
    public_data: dict
    product_key: str | None = Field(
        default=None,
        description="public_data key for issued product",
    )
    product_kind: str | None = Field(
        default=None,
        description="Product display type",
    )
    custom_actions: list[dict] = Field(
        default_factory=list,
        description="Custom service actions from catalog service settings",
    )
    instructions_md: str | None = Field(
        default=None,
        description="Service usage instructions in Markdown (service settings instructions_md)",
    )
    instructions_url: str | None = Field(
        default=None,
        description=(
            "Usage instructions link resolved from service settings instructions_url "
            "({{public.<field>}} placeholders); when set the client opens it instead of instructions_md"
        ),
    )
    allow_early_renew: bool = Field(
        default=False,
        description="Whether early balance renewal is enabled for this service",
    )
    allow_auto_renew: bool = Field(
        default=False,
        description="Whether auto-renewal from balance is enabled for this service",
    )
    allow_renew_config_change: bool = Field(
        default=False,
        description="Whether tier/config change on renewal is enabled",
    )
    allow_instant_upgrade: bool = Field(
        default=False,
        description="Whether instant proration upgrade is enabled",
    )
    allow_freeze: bool = Field(
        default=False,
        description="Whether the customer may freeze the service",
    )
    expires_at: datetime | None = Field(
        default=None, description="Expiration time; null = no expiry"
    )
    note: str | None = Field(default=None, description="Customer's own note for this service")
    error: str | None = None
    created_at: datetime
    delivered_at: datetime | None = None

    @classmethod
    def from_model(cls, m) -> "Order":  # noqa: ANN001 — UserServicesModel
        """Явное преобразование ORM-заказа в публичную схему.

        :arg m: модель выданной услуги.
        :return: схема ответа.
        """
        obj = cls.model_validate(m)
        op_id = getattr(m, "_operation_id", None)
        if op_id is not None:
            obj.operation_id = int(op_id)
        svc = getattr(m, "service", None)
        if svc is not None and isinstance(getattr(svc, "settings", None), dict):
            raw_ca = svc.settings.get("custom_actions")
            if isinstance(raw_ca, list):
                obj.custom_actions = raw_ca
            instructions = svc.settings.get("instructions_md")
            obj.instructions_md = instructions if isinstance(instructions, str) and instructions.strip() else None
            obj.instructions_url = resolve_instructions_url(svc.settings, m.public_data)
            obj.allow_early_renew = bool(svc.settings.get("allow_early_renew", False))
            obj.allow_auto_renew = bool(svc.settings.get("allow_auto_renew", False))
            obj.allow_renew_config_change = bool(svc.settings.get("allow_renew_config_change", False))
            obj.allow_instant_upgrade = bool(svc.settings.get("allow_instant_upgrade", False))
            obj.allow_freeze = bool(svc.settings.get("allow_freeze", False))
        return obj


class OrderAdmin(Order):
    """Order with private data."""

    account_id: int
    private_data: dict
    admin_note: str | None = Field(default=None, description="Internal note visible to admins only")


class OrderGrant(BaseModel):
    """Grant service manually."""

    account_id: int = Field(description="Recipient account ID")
    service_id: int = Field(description="Service ID")
    params: dict | None = Field(default=None, description="Service params (optional)")
    charge: bool = Field(
        default=False,
        description="Charge user balance (optional)",
    )
    custom_amount: Decimal | None = Field(
        default=None, gt=0, description="Arbitrary sum for price_type=custom"
    )
    tier_code: str | None = Field(
        default=None, max_length=64, description="Subtier code for price_type=tiered"
    )
    components: dict[str, Any] | None = Field(
        default=None, description="Component quantities for price_type=configurable"
    )
    form: dict[str, Any] | None = Field(
        default=None, description="Client form values"
    )


class OrderActionRequest(BaseModel):
    """Execute action on service order."""

    action: str = Field(
        min_length=1,
        max_length=64,
        description="Action: stop, start, freeze, unfreeze, delete, or custom.<action>",
    )
    verify_code: str | None = Field(
        default=None,
        max_length=32,
        description="Optional 2FA TOTP or emailed verification code for step-up actions",
    )


class OrderActionChallengeRequest(BaseModel):
    """Request an email verification code for a custom service action."""

    action: str = Field(min_length=8, max_length=64, pattern=r"^custom\.[a-z][a-z0-9_]{1,31}$")


class OrderRenewRequest(BaseModel):
    """Renew an existing user service from balance."""

    tier_code: str | None = Field(
        default=None, max_length=64, description="Optional new tier code (when config change on renew is allowed)"
    )
    components: dict[str, Any] | None = Field(
        default=None, description="Optional new components (when config change on renew is allowed)"
    )
    promocode: str | None = Field(
        default=None, max_length=64, description="Optional discount promo code"
    )


class OrderUpgradeRequest(BaseModel):
    """Instant upgrade of an active user service from balance (prorated)."""

    tier_code: str | None = Field(default=None, max_length=64)
    components: dict[str, Any] | None = Field(default=None)
    promocode: str | None = Field(default=None, max_length=64)


class OrderAutoRenewRequest(BaseModel):
    """Toggle auto-renewal from balance for a user service."""

    enabled: bool


def _blank_to_none(value: Any) -> Any:
    """去掉首尾空白，空串当作清除；长度校验在这之后进行。"""
    if isinstance(value, str):
        return value.strip() or None
    return value


class OrderNoteRequest(BaseModel):
    """Set or clear the customer's note; blank clears it."""

    note: str | None = Field(default=None, max_length=60)

    _clean = field_validator("note", mode="before")(_blank_to_none)


class OrderAdminNoteRequest(BaseModel):
    """Set or clear the internal admin note; blank clears it."""

    admin_note: str | None = Field(default=None, max_length=500)

    _clean = field_validator("admin_note", mode="before")(_blank_to_none)


__all__ = [
    "OrderCreate",
    "Order",
    "OrderAdmin",
    "OrderGrant",
    "OrderActionRequest",
    "OrderActionChallengeRequest",
    "OrderRenewRequest",
    "OrderUpgradeRequest",
    "OrderAutoRenewRequest",
    "OrderNoteRequest",
    "OrderAdminNoteRequest",
]
