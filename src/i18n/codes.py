"""API 错误的稳定错误码。

上游的错误只有英文 ``detail``，措辞可能随版本变化。这里把面向用户的错误映射到固定的
``code``，前端按 ``code`` 判断和翻译，不依赖原文。模板里的 ``{0}``、``{1}`` 是参数，
匹配后按顺序放进 ``params``。上游改了措辞时 ``test_error_codes_match_backend_strings``
会失败，提醒同步这张表。
"""

from __future__ import annotations

from i18n.catalog import Catalog

ERROR_CODES: dict[str, str] = {
    # 认证与会话
    "invalid login or password": "AUTH_INVALID_CREDENTIALS",
    "authentication required": "AUTH_REQUIRED",
    "totp required": "AUTH_TOTP_REQUIRED",
    "invalid totp": "AUTH_TOTP_INVALID",
    "totp_setup_required": "AUTH_TOTP_SETUP_REQUIRED",
    "registration is disabled": "AUTH_REGISTRATION_DISABLED",
    "email is required": "AUTH_EMAIL_REQUIRED",
    "login not allowed for this role": "AUTH_ROLE_NOT_ALLOWED",
    "active session limit reached": "AUTH_SESSION_LIMIT",
    "too many failed login attempts, try again later": "AUTH_TOO_MANY_ATTEMPTS",
    "too many requests, try again later": "RATE_LIMITED",
    "access denied": "ACCESS_DENIED",
    # 账号资料
    "login already taken": "ACCOUNT_LOGIN_TAKEN",
    "email already taken": "ACCOUNT_EMAIL_TAKEN",
    "login or email already taken": "ACCOUNT_LOGIN_OR_EMAIL_TAKEN",
    "unsupported language": "ACCOUNT_UNSUPPORTED_LANGUAGE",
    "password change is disabled": "ACCOUNT_PASSWORD_CHANGE_DISABLED",
    "invalid current password": "ACCOUNT_INVALID_CURRENT_PASSWORD",
    "invalid password": "ACCOUNT_INVALID_PASSWORD",
    "email already verified": "EMAIL_ALREADY_VERIFIED",
    "email not set": "EMAIL_NOT_SET",
    # 两步验证
    "two-factor is already enabled": "TWOFA_ALREADY_ENABLED",
    "invalid code": "TWOFA_INVALID_CODE",
    "invalid 2FA code": "TWOFA_INVALID_CODE",
    "invalid 2FA or recovery code": "TWOFA_INVALID_CODE",
    "code not requested or expired": "TWOFA_CODE_EXPIRED",
    # 支付
    "payment provider not found": "PAYMENT_PROVIDER_NOT_FOUND",
    "payment is not pending": "PAYMENT_NOT_PENDING",
    "payment amount must be greater than zero": "PAYMENT_AMOUNT_INVALID",
    "invalid payment amount": "PAYMENT_AMOUNT_INVALID",
    "payment amount is below the provider minimum": "PAYMENT_AMOUNT_BELOW_MIN",
    "payment amount is above the provider maximum": "PAYMENT_AMOUNT_ABOVE_MAX",
    "currency '{0}' is not supported by provider '{1}'": "PAYMENT_CURRENCY_UNSUPPORTED",
    "payment service temporarily unavailable": "PAYMENT_UNAVAILABLE",
    # 订单与商品
    "service order not found": "ORDER_NOT_FOUND",
    "catalog service not found": "SERVICE_NOT_FOUND",
    "service is currently provisioning": "ORDER_PROVISIONING",
    "service fulfillment script is not configured": "SERVICE_NOT_CONFIGURED",
    "service script is not configured, fill in its settings first: {0}": "SERVICE_SCRIPT_NOT_CONFIGURED",
    "action '{0}' is not allowed": "ORDER_ACTION_NOT_ALLOWED",
    "action '{0}' is not available in status '{1}'": "ORDER_ACTION_UNAVAILABLE",
    "auto-renewal is not enabled for this service": "ORDER_AUTO_RENEW_DISABLED",
    "another configuration change is already scheduled for the next period": "ORDER_CHANGE_ALREADY_SCHEDULED",
    "tier_code {0} not found in service pricing config": "PRICING_TIER_NOT_FOUND",
    "custom_amount must be between {0} and {1}": "PRICING_AMOUNT_OUT_OF_RANGE",
    "form field {0} ({1}) is required": "PRICING_FORM_FIELD_REQUIRED",
    # 优惠码
    "authentication required to preview promo code": "PROMO_AUTH_REQUIRED",
    "discount promo code must be used when ordering a service": "PROMO_ORDER_ONLY",
    "service does not participate in promotions": "PROMO_SERVICE_EXCLUDED",
}

_codes = Catalog.from_mapping(ERROR_CODES)


def error_code(detail: str) -> tuple[str, list[str]] | None:
    """按原文查错误码，返回 ``(code, params)``；不在表里返回 ``None``。"""
    hit = _codes.match(detail)
    if hit is None:
        return None
    code, args = hit
    return code, [args[i] for i in sorted(args)]
