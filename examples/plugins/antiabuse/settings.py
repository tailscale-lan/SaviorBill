"""插件设置（后台“插件 → antiabuse → 设置”，存在 ``plugin.antiabuse.*``）。"""

from __future__ import annotations

import hashlib
import hmac
import json
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from dependencies.sec import make_secbox
from models.system_settings import SystemSettingsMngr

if TYPE_CHECKING:
    from sqlalchemy.ext.asyncio import AsyncSession

    from .plugin import AntiabusePlugin

PREFIX = "plugin.antiabuse."
LOGIN_MODES = ("off", "always", "failures")
ORDER_MODES = ("off", "guest", "all")
# 关联规则的处理方式：off 不检查，log 只记录命中，deny 拒绝。
RULE_MODES = ("off", "log", "deny")
# 人机验证方式：altcha 是浏览器里的计算题，不依赖第三方；turnstile 是 Cloudflare Turnstile。
CAPTCHA_PROVIDERS = ("altcha", "turnstile")
RULES = ("rule_dup_email", "rule_referral_device", "rule_referral_ip", "rule_promo_device")


@dataclass
class Settings:
    captcha_provider: str = "altcha"
    # Cloudflare 后台 Turnstile 里创建小组件后得到；Secret Key 加密保存（manifest 里是 password 字段）。
    turnstile_site_key: str = ""
    turnstile_secret_key: str = ""
    # 注册是否要人机验证。
    register_captcha: bool = True
    # 登录：off 不要求，always 每次都要，failures 连续失败 login_failures 次后才要。
    login_captcha: str = "failures"
    login_failures: int = 3
    # 下单：off 不要求，guest 只对免登录下单，all 全部。
    order_captcha: str = "guest"
    # 题目难度：浏览器平均要算 difficulty / 2 次 SHA-256。
    difficulty: int = 50000
    captcha_ttl_minutes: int = 10
    # 同一 IP 在 register_window_hours 小时内最多注册几个账号，0 表示不限。
    register_per_ip: int = 3
    register_window_hours: int = 24
    # 表单里收集设备指纹（浏览器特征的哈希），用来关联账号。
    collect_fingerprint: bool = True
    # 归一化后邮箱相同（大小写、+标签、Gmail 的点）：精确，默认拒绝。
    rule_dup_email: str = "deny"
    # 邀请人和被邀请人用同一台设备 / 同一个 IP：不发返利。IP 误伤多（同一 Wi-Fi、运营商共享 IP）。
    rule_referral_device: str = "log"
    rule_referral_ip: str = "log"
    # 同一台设备上的其他账号用过的优惠码，按同一个人算“每人次数”。
    rule_promo_device: str = "log"
    # 信号保留天数；命中记录保留 90 天。
    retention_days: int = 180

    def login_needs_captcha(self, failures: int) -> bool:
        if self.login_captcha == "always":
            return True
        return self.login_captcha == "failures" and failures >= max(self.login_failures, 0)

    def order_needs_captcha(self, guest: bool) -> bool:
        return self.order_captcha == "all" or (self.order_captcha == "guest" and guest)

    def public(self) -> dict[str, Any]:
        """个人中心小组件需要的部分：哪些表单要显示人机验证。"""
        return {
            "provider": self.captcha_provider,
            "site_key": self.turnstile_site_key if self.captcha_provider == "turnstile" else "",
            "register": self.register_captcha,
            "login": self.login_captcha == "always",
            "checkout": self.order_captcha,
            "fingerprint": self.collect_fingerprint,
        }


def _value(raw: str | None) -> Any:
    if raw in (None, ""):
        return None
    try:
        return json.loads(raw)
    except (TypeError, ValueError):
        return raw


def _cast(default: Any, val: Any) -> Any:
    if isinstance(default, bool):
        return val if isinstance(val, bool) else str(val).lower() in ("1", "true", "yes", "on")
    return type(default)(val)


def settings_mngr(plugin: AntiabusePlugin, session: AsyncSession) -> SystemSettingsMngr:
    cfg = plugin.ctx.config
    return SystemSettingsMngr(session, plugin.ctx.valkey, make_secbox(cfg), cfg.SETTINGS_CACHE_TTL)


async def load_settings(plugin: AntiabusePlugin) -> Settings:
    async with plugin.get_db_session() as session:
        raw = await settings_mngr(plugin, session).get_group(PREFIX)
    vals = {k[len(PREFIX):]: _value(v) for k, v in raw.items() if k.startswith(PREFIX)}
    out = Settings()
    for key, default in vars(Settings()).items():
        val = vals.get(key)
        if val is None or val == "":
            continue
        setattr(out, key, _cast(default, val))
    if out.captcha_provider not in CAPTCHA_PROVIDERS:
        out.captcha_provider = Settings.captcha_provider
    if out.login_captcha not in LOGIN_MODES:
        out.login_captcha = Settings.login_captcha
    if out.order_captcha not in ORDER_MODES:
        out.order_captcha = Settings.order_captcha
    for rule in RULES:
        if getattr(out, rule) not in RULE_MODES:
            setattr(out, rule, getattr(Settings, rule))
    out.retention_days = max(out.retention_days, 1)
    out.difficulty = min(max(out.difficulty, 1000), 1_000_000)
    out.captcha_ttl_minutes = max(out.captcha_ttl_minutes, 1)
    return out


def hmac_key(plugin: AntiabusePlugin) -> bytes:
    """出题签名用的密钥，由主密钥派生，不单独保存。"""
    master = plugin.ctx.config.SECRETS_KEY
    if not master:
        raise RuntimeError("SECRETS_KEY is not configured")
    return hmac.new(master.encode(), b"saviorbill:plugin:antiabuse:altcha", hashlib.sha256).digest()


__all__ = ["Settings", "hmac_key", "load_settings"]
