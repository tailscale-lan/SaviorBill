"""前置检查：人机验证、同一 IP 的注册数上限，以及按关联账号判断的一人多号规则。"""

from __future__ import annotations

import json
import re
from typing import TYPE_CHECKING, Any

from fastapi import status
from sqlalchemy import distinct, func, select

from dependencies.guards import GuardContext, GuardDenied
from models.promo_catalogs import PromoCatalogsModel
from models.promo_codes import PromoCodesModel
from models.promo_use import PromoUseModel

from . import turnstile
from .altcha import CaptchaError, check_solution, consume
from .emails import normalize_email, same_inbox_accounts
from .links import linked_accounts, record_hit, record_signals
from .settings import Settings, hmac_key, load_settings

if TYPE_CHECKING:
    from .plugin import AntiabusePlugin

REG_PREFIX = "plugin:antiabuse:reg:"
# 注册时还没有账号 id：先按归一化邮箱暂存 IP 和指纹，user.registered 事件里再落库。
PENDING_PREFIX = "plugin:antiabuse:pending:"
PENDING_TTL = 3600
_FP_RE = re.compile(r"^[0-9a-f]{64}$")
# 原子地加一并在第一次时设置过期，窗口从该 IP 第一次注册开始算。
_INCR_WITH_TTL = """
local n = redis.call('INCR', KEYS[1])
if n == 1 then redis.call('EXPIRE', KEYS[1], tonumber(ARGV[1])) end
return n
"""


def fingerprint(ctx: GuardContext) -> str | None:
    fp = ctx.plugin_fields.get("fp")
    return fp if isinstance(fp, str) and _FP_RE.match(fp) else None


# Turnstile 小组件的 action：与个人中心表单（client_embed.slots）同名。
_TURNSTILE_ACTIONS = {"auth.register": "register", "auth.login": "login", "order.create": "checkout"}


async def _require_captcha(plugin: AntiabusePlugin, cfg: Settings, ctx: GuardContext) -> None:
    if cfg.captcha_provider == "turnstile":
        await _require_turnstile(cfg, ctx)
        return
    payload = ctx.plugin_fields.get("altcha")
    if not isinstance(payload, str) or not payload:
        raise GuardDenied("captcha required")
    try:
        challenge = check_solution(hmac_key(plugin), payload)
        await consume(plugin.ctx.valkey, challenge, cfg.captcha_ttl_minutes * 60)
    except CaptchaError as exc:
        raise GuardDenied("captcha failed, please try again") from exc


async def _require_turnstile(cfg: Settings, ctx: GuardContext) -> None:
    if not cfg.turnstile_site_key or not cfg.turnstile_secret_key:
        # 配置错误不是用户的问题：按插件故障处理，由 plugins.guards.fail_closed 决定放行还是拒绝。
        raise RuntimeError("Turnstile site key or secret key is not set")
    token = ctx.plugin_fields.get("turnstile")
    if not isinstance(token, str) or not token:
        raise GuardDenied("captcha required")
    try:
        await turnstile.verify(
            cfg.turnstile_secret_key, token, action=_TURNSTILE_ACTIONS[ctx.point], remote_ip=ctx.ip
        )
    except turnstile.TurnstileError as exc:
        raise GuardDenied("captcha failed, please try again") from exc


async def _count_registration(plugin: AntiabusePlugin, cfg: Settings, ip: str | None) -> None:
    if cfg.register_per_ip <= 0 or not ip:
        return
    key = REG_PREFIX + ip
    vk = plugin.ctx.valkey
    if int(await vk.get(key) or 0) >= cfg.register_per_ip:
        raise GuardDenied(
            "too many registrations from this network, try again later",
            status.HTTP_429_TOO_MANY_REQUESTS,
        )
    await vk.eval(_INCR_WITH_TTL, 1, key, cfg.register_window_hours * 3600)


async def _apply_rule(
    plugin: AntiabusePlugin,
    mode: str,
    *,
    rule: str,
    ctx: GuardContext,
    related: list[int],
    detail: dict[str, Any],
    code: str,
) -> None:
    """规则命中：记下来；处理方式为 deny 时拒绝。"""
    async with plugin.get_db_session() as session:
        await record_hit(
            session,
            rule=rule,
            point=ctx.point,
            action=mode,
            account_id=ctx.account_id,
            related_ids=related,
            ip=ctx.ip,
            detail=detail,
        )
        await session.commit()
    if mode == "deny":
        raise GuardDenied(code)


async def _promo_used_on_device(plugin: AntiabusePlugin, code: str, linked: list[int]) -> dict | None:
    """同设备的其他账号是否已经用过这个优惠码，或用满了同一目录的“每人次数”。"""
    async with plugin.get_db_session() as session:
        promo = (
            await session.execute(
                select(PromoCodesModel.id, PromoCodesModel.catalog_id, PromoCatalogsModel.per_user)
                .join(PromoCatalogsModel, PromoCatalogsModel.id == PromoCodesModel.catalog_id)
                .where(PromoCodesModel.code == code)
            )
        ).first()
        if promo is None:
            return None
        same_code = await session.scalar(
            select(func.count())
            .select_from(PromoUseModel)
            .where(PromoUseModel.promocode_id == promo.id, PromoUseModel.account_id.in_(linked))
        )
        if same_code:
            return {"promocode": code, "reason": "same_code"}
        if promo.per_user is None:
            return None
        catalog_codes = await session.scalar(
            select(func.count(distinct(PromoUseModel.promocode_id)))
            .join(PromoCodesModel, PromoCodesModel.id == PromoUseModel.promocode_id)
            .where(PromoCodesModel.catalog_id == promo.catalog_id, PromoUseModel.account_id.in_(linked))
        )
        if catalog_codes >= promo.per_user:
            return {"promocode": code, "reason": "catalog_limit", "per_user": promo.per_user}
    return None


def build_guards(plugin: AntiabusePlugin):
    async def on_register(ctx: GuardContext) -> None:
        cfg = await load_settings(plugin)
        # 先验人机验证再计数：机器人的请求不占正常用户的名额。
        if cfg.register_captcha:
            await _require_captcha(plugin, cfg, ctx)
        if ctx.email and cfg.rule_dup_email != "off":
            async with plugin.get_db_session() as session:
                same = await same_inbox_accounts(session, ctx.email)
            if same:
                await _apply_rule(
                    plugin,
                    cfg.rule_dup_email,
                    rule="dup_email",
                    ctx=ctx,
                    related=same,
                    detail={"email": ctx.email},
                    code="this email is already registered",
                )
        await _count_registration(plugin, cfg, ctx.ip)
        if ctx.email:
            await plugin.ctx.valkey.set(
                PENDING_PREFIX + normalize_email(ctx.email),
                json.dumps({"ip": ctx.ip, "fp": fingerprint(ctx)}),
                ex=PENDING_TTL,
            )

    async def on_login(ctx: GuardContext) -> None:
        cfg = await load_settings(plugin)
        if cfg.login_needs_captcha(int(ctx.data.get("failures") or 0)):
            await _require_captcha(plugin, cfg, ctx)

    async def on_order(ctx: GuardContext) -> None:
        # 只管新订单；续费、升级、充值都是已有客户，不打扰。
        if ctx.data.get("target") != "service":
            return
        cfg = await load_settings(plugin)
        if cfg.order_needs_captcha(bool(ctx.data.get("guest"))):
            await _require_captcha(plugin, cfg, ctx)
        if ctx.account_id is None:
            return
        fp = fingerprint(ctx)
        async with plugin.get_db_session() as session:
            await record_signals(session, ctx.account_id, {"ip": ctx.ip, "fp": fp})
            await session.commit()
            linked = await linked_accounts(session, ctx.account_id, ("fp",))
        code = ctx.data.get("promocode")
        if code and linked and cfg.rule_promo_device != "off":
            found = await _promo_used_on_device(plugin, str(code), linked)
            if found:
                await _apply_rule(
                    plugin,
                    cfg.rule_promo_device,
                    rule="promo_device",
                    ctx=ctx,
                    related=linked,
                    detail=found,
                    code="this promo code was already used on this device",
                )

    async def on_referral(ctx: GuardContext) -> None:
        referrer = ctx.data.get("referrer_id")
        if ctx.account_id is None or not referrer:
            return
        cfg = await load_settings(plugin)
        for rule, kind in (("referral_device", "fp"), ("referral_ip", "ip")):
            mode = getattr(cfg, f"rule_{rule}")
            if mode == "off":
                continue
            async with plugin.get_db_session() as session:
                linked = await linked_accounts(session, ctx.account_id, (kind,))
            if int(referrer) in linked:
                await _apply_rule(
                    plugin,
                    mode,
                    rule=rule,
                    ctx=ctx,
                    related=[int(referrer)],
                    detail={"amount": ctx.data.get("amount"), "service_id": ctx.data.get("service_id")},
                    code="referrer and buyer look like the same person",
                )

    return {
        "auth.register": on_register,
        "auth.login": on_login,
        "order.create": on_order,
        "referral.credit": on_referral,
    }


async def on_user_registered(plugin: AntiabusePlugin, payload: dict[str, Any]) -> None:
    """注册成功：把暂存的 IP、指纹和归一化邮箱记到新账号上。"""
    user = payload.get("user") or {}
    account_id, email = user.get("id"), user.get("email")
    if not account_id or not email:
        return
    norm = normalize_email(email)
    raw = await plugin.ctx.valkey.getdel(PENDING_PREFIX + norm)
    pending = json.loads(raw) if raw else {}
    async with plugin.get_db_session() as session:
        await record_signals(
            session, int(account_id), {"email": norm, "ip": pending.get("ip"), "fp": pending.get("fp")}
        )
        await session.commit()


__all__ = ["build_guards", "fingerprint", "on_user_registered"]
