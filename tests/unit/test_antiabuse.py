"""antiabuse 插件：ALTCHA 题目校验、Turnstile 令牌校验、注册/登录/下单的检查。"""

import base64
import hashlib
import json
from types import SimpleNamespace

import pytest
from antiabuse import altcha, turnstile
from antiabuse import guards as guards_mod
from antiabuse.emails import normalize_email
from antiabuse.settings import Settings

from dependencies.guards import GuardContext, GuardDenied

pytestmark = pytest.mark.unit

KEY = b"k" * 32


def _solve(ch: dict) -> str:
    for n in range(ch["maxnumber"] + 1):
        if hashlib.sha256(f"{ch['salt']}{n}".encode()).hexdigest() == ch["challenge"]:
            data = {k: ch[k] for k in ("algorithm", "challenge", "salt", "signature")}
            return base64.b64encode(json.dumps({**data, "number": n}).encode()).decode()
    raise AssertionError("unsolvable")


def _repack(payload: str, **changes) -> str:
    data = json.loads(base64.b64decode(payload))
    data.update(changes)
    return base64.b64encode(json.dumps(data).encode()).decode()


def test_altcha_roundtrip_and_tampering():
    ch = altcha.create_challenge(KEY, 500, 60)
    payload = _solve(ch)
    assert altcha.check_solution(KEY, payload) == ch["challenge"]
    with pytest.raises(altcha.CaptchaError):
        altcha.check_solution(b"x" * 32, payload)
    with pytest.raises(altcha.CaptchaError):
        altcha.check_solution(KEY, _repack(payload, number=json.loads(base64.b64decode(payload))["number"] + 1))
    with pytest.raises(altcha.CaptchaError):
        altcha.check_solution(KEY, payload, now=10**12)
    for bad in ("", "!!!", base64.b64encode(b"[]").decode(), "A" * 2000):
        with pytest.raises(altcha.CaptchaError):
            altcha.check_solution(KEY, bad)


class _Valkey:
    def __init__(self):
        self.data = {}

    async def set(self, key, value, nx=False, ex=None):
        if nx and key in self.data:
            return None
        self.data[key] = value
        return True

    async def get(self, key):
        return self.data.get(key)

    async def eval(self, script, numkeys, key, ttl):
        self.data[key] = int(self.data.get(key) or 0) + 1
        return self.data[key]


class _Session:
    async def __aenter__(self):
        return self

    async def __aexit__(self, *exc):
        return False

    async def commit(self):
        pass


def _plugin(monkeypatch, *, same_inbox=(), linked=(), **cfg):
    """假插件：数据库访问换成内存记录，``same_inbox``、``linked`` 是查询结果。"""
    plugin = SimpleNamespace(
        ctx=SimpleNamespace(valkey=_Valkey(), config=SimpleNamespace(SECRETS_KEY="m")),
        get_db_session=_Session,
        hits=[],
        signals=[],
    )

    async def load(_):
        return Settings(**cfg)

    async def same_inbox_accounts(session, email, exclude_id=None):
        return list(same_inbox)

    async def linked_accounts(session, account_id, kinds):
        return [i for i, k in linked if k in kinds]

    async def record_signals(session, account_id, signals):
        plugin.signals.append((account_id, signals))

    async def record_hit(session, **kw):
        plugin.hits.append(kw)

    monkeypatch.setattr(guards_mod, "load_settings", load)
    monkeypatch.setattr(guards_mod, "hmac_key", lambda _: KEY)
    monkeypatch.setattr(guards_mod, "same_inbox_accounts", same_inbox_accounts)
    monkeypatch.setattr(guards_mod, "linked_accounts", linked_accounts)
    monkeypatch.setattr(guards_mod, "record_signals", record_signals)
    monkeypatch.setattr(guards_mod, "record_hit", record_hit)
    return plugin, guards_mod.build_guards(plugin)


def _ctx(point, payload=None, **kw):
    fields = {"altcha": payload} if payload else {}
    return GuardContext(point=point, ip="1.1.1.1", plugin_fields=fields, **kw)


async def test_register_requires_captcha_once(monkeypatch):
    _, g = _plugin(monkeypatch, register_per_ip=0, rule_dup_email="off")
    with pytest.raises(GuardDenied, match="captcha required"):
        await g["auth.register"](_ctx("auth.register"))
    payload = _solve(altcha.create_challenge(KEY, 200, 60))
    await g["auth.register"](_ctx("auth.register", payload))
    with pytest.raises(GuardDenied, match="captcha failed"):
        await g["auth.register"](_ctx("auth.register", payload))


async def test_register_per_ip_limit(monkeypatch):
    _, g = _plugin(monkeypatch, register_captcha=False, register_per_ip=2)
    await g["auth.register"](_ctx("auth.register"))
    await g["auth.register"](_ctx("auth.register"))
    with pytest.raises(GuardDenied) as exc:
        await g["auth.register"](_ctx("auth.register"))
    assert exc.value.status_code == 429
    # 其他 IP 不受影响
    await g["auth.register"](GuardContext(point="auth.register", ip="2.2.2.2"))


async def test_register_bot_without_captcha_does_not_use_quota(monkeypatch):
    plugin, g = _plugin(monkeypatch, register_per_ip=1)
    with pytest.raises(GuardDenied, match="captcha required"):
        await g["auth.register"](_ctx("auth.register"))
    assert not plugin.ctx.valkey.data


def test_normalize_email():
    assert normalize_email("Zhang.San+vpn@GoogleMail.com") == "zhangsan@gmail.com"
    assert normalize_email("li.si+1@qq.com") == "li.si@qq.com"


async def test_register_same_inbox(monkeypatch):
    plugin, g = _plugin(monkeypatch, register_captcha=False, same_inbox=[5])
    with pytest.raises(GuardDenied, match="already registered"):
        await g["auth.register"](_ctx("auth.register", email="z.s+1@gmail.com"))
    assert plugin.hits[0]["rule"] == "dup_email" and plugin.hits[0]["action"] == "deny"
    # 只记录时放行，并为注册成功后的落库暂存 IP 和指纹
    plugin, g = _plugin(monkeypatch, register_captcha=False, same_inbox=[5], rule_dup_email="log")
    fp = "a" * 64
    await g["auth.register"](
        GuardContext(point="auth.register", ip="1.1.1.1", email="z.s+1@gmail.com", plugin_fields={"fp": fp})
    )
    assert plugin.hits[0]["action"] == "log"
    pending = json.loads(plugin.ctx.valkey.data[guards_mod.PENDING_PREFIX + "zs@gmail.com"])
    assert pending == {"ip": "1.1.1.1", "fp": fp}


async def test_user_registered_records_signals(monkeypatch):
    plugin, _ = _plugin(monkeypatch)
    plugin.ctx.valkey.data[guards_mod.PENDING_PREFIX + "zs@gmail.com"] = json.dumps({"ip": "1.1.1.1", "fp": None})

    async def getdel(key):
        return plugin.ctx.valkey.data.pop(key, None)

    plugin.ctx.valkey.getdel = getdel
    await guards_mod.on_user_registered(plugin, {"user": {"id": 9, "email": "Z.S@gmail.com"}})
    assert plugin.signals == [(9, {"email": "zs@gmail.com", "ip": "1.1.1.1", "fp": None})]


async def test_referral_same_device(monkeypatch):
    ctx = GuardContext(point="referral.credit", account_id=9, data={"referrer_id": 3, "amount": "5"})
    plugin, g = _plugin(monkeypatch, linked=[(3, "fp")], rule_referral_device="deny")
    with pytest.raises(GuardDenied):
        await g["referral.credit"](ctx)
    assert plugin.hits[0]["rule"] == "referral_device"
    # 只同 IP、IP 规则只记录：放行
    plugin, g = _plugin(monkeypatch, linked=[(3, "ip")], rule_referral_device="deny", rule_referral_ip="log")
    await g["referral.credit"](ctx)
    assert [h["rule"] for h in plugin.hits] == ["referral_ip"]


async def test_order_records_signals_and_promo_rule(monkeypatch):
    plugin, g = _plugin(monkeypatch, order_captcha="off", linked=[(4, "fp")], rule_promo_device="deny")

    async def used(_plugin, code, linked):
        return {"promocode": code, "reason": "same_code"} if linked == [4] else None

    monkeypatch.setattr(guards_mod, "_promo_used_on_device", used)
    fp = "b" * 64
    ctx = GuardContext(
        point="order.create", ip="2.2.2.2", account_id=9, plugin_fields={"fp": fp},
        data={"target": "service", "guest": False, "promocode": "NEW10"},
    )
    with pytest.raises(GuardDenied, match="promo code"):
        await g["order.create"](ctx)
    assert plugin.signals == [(9, {"ip": "2.2.2.2", "fp": fp})]
    # 指纹格式不对就不记
    bad = GuardContext(point="order.create", account_id=9, plugin_fields={"fp": "x"}, data={"target": "service"})
    await g["order.create"](bad)
    assert plugin.signals[-1] == (9, {"ip": None, "fp": None})


async def test_login_after_failures(monkeypatch):
    _, g = _plugin(monkeypatch, login_captcha="failures", login_failures=3)
    await g["auth.login"](_ctx("auth.login", data={"failures": 2}))
    with pytest.raises(GuardDenied):
        await g["auth.login"](_ctx("auth.login", data={"failures": 3}))
    _, g = _plugin(monkeypatch, login_captcha="off")
    await g["auth.login"](_ctx("auth.login", data={"failures": 99}))


async def test_order_guest_only(monkeypatch):
    _, g = _plugin(monkeypatch, order_captcha="guest")
    await g["order.create"](_ctx("order.create", data={"guest": False, "target": "service"}))
    with pytest.raises(GuardDenied):
        await g["order.create"](_ctx("order.create", data={"guest": True, "target": "service"}))
    _, g = _plugin(monkeypatch, order_captcha="all")
    await g["order.create"](_ctx("order.create", data={"guest": False, "target": "renew"}))


def test_public_config():
    assert Settings().public() == {
        "provider": "altcha",
        "site_key": "",
        "register": True,
        "login": False,
        "checkout": "guest",
        "fingerprint": True,
    }
    assert Settings(captcha_provider="turnstile", turnstile_site_key="0xSITE").public()["site_key"] == "0xSITE"
    assert Settings(login_captcha="always", order_captcha="all").public()["login"] is True


class _CfResponse:
    def __init__(self, body: dict) -> None:
        self.body = body

    def raise_for_status(self) -> None:
        pass

    def json(self) -> dict:
        return self.body


def _siteverify(monkeypatch, body: dict) -> list[dict]:
    """把 siteverify 换成固定回答，返回发出的请求。"""
    sent: list[dict] = []

    class Client:
        def __init__(self, timeout):
            pass

        async def __aenter__(self):
            return self

        async def __aexit__(self, *exc):
            return False

        async def post(self, url, data):
            sent.append({"url": url, **data})
            return _CfResponse(body)

    monkeypatch.setattr(turnstile.httpx, "AsyncClient", Client)
    return sent


_TURNSTILE = {
    "captcha_provider": "turnstile",
    "turnstile_site_key": "0xSITE",
    "turnstile_secret_key": "0xSECRET",
    "register_per_ip": 0,
    "rule_dup_email": "off",
}


async def test_turnstile_register(monkeypatch):
    _, g = _plugin(monkeypatch, **_TURNSTILE)
    sent = _siteverify(monkeypatch, {"success": True, "action": "register"})
    with pytest.raises(GuardDenied, match="captcha required"):
        await g["auth.register"](_ctx("auth.register"))
    ctx = GuardContext(point="auth.register", ip="1.1.1.1", plugin_fields={"turnstile": "tok"})
    await g["auth.register"](ctx)
    assert sent == [
        {"url": turnstile.SITEVERIFY_URL, "secret": "0xSECRET", "response": "tok", "remoteip": "1.1.1.1"}
    ]


@pytest.mark.parametrize(
    "body",
    [
        {"success": False, "error-codes": ["timeout-or-duplicate"]},
        # 注册页拿到的令牌不能用来登录
        {"success": True, "action": "register"},
    ],
)
async def test_turnstile_rejected(monkeypatch, body):
    _, g = _plugin(monkeypatch, login_captcha="always", **_TURNSTILE)
    _siteverify(monkeypatch, body)
    ctx = GuardContext(point="auth.login", ip="1.1.1.1", plugin_fields={"turnstile": "tok"}, data={"failures": 0})
    with pytest.raises(GuardDenied, match="captcha failed"):
        await g["auth.login"](ctx)


async def test_turnstile_without_keys_is_a_plugin_error(monkeypatch):
    _, g = _plugin(monkeypatch, **{**_TURNSTILE, "turnstile_secret_key": ""})
    ctx = GuardContext(point="auth.register", ip="1.1.1.1", plugin_fields={"turnstile": "tok"})
    with pytest.raises(RuntimeError):
        await g["auth.register"](ctx)
