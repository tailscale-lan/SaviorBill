"""Локальная авторизация: регистрация, вход, refresh, профиль, выход."""

from __future__ import annotations

import logging

from fastapi import APIRouter, Depends, HTTPException, Request, Response, status
from sqlalchemy.exc import IntegrityError

from dependencies.auth import (
    UserMngr,
    TokenSvc,
    get_acc_mngr,
    get_banned_domains_mngr,
    get_token_svc,
)
from dependencies.guards import run_guards
from dependencies.login_guard import LoginGuard, client_ip, get_login_guard
from dependencies.mail import VerifySvc, get_verify_svc
from dependencies.ratelimit import LimitKind, rate_limit
from dependencies.sec import make_secbox
from dependencies.settings import SystemSettingsMngr, get_settings_mngr
from dependencies.triggers import get_dispatcher
from errors import AuthSessionLimitError
from lifecycle.triggers import TriggerDispatcher, TriggerEvent
from models.banned_email_domains import BannedEmailDomainsMngr
from schemas.auth import Login, Refresh, Reg, TokenPair
from security.sec import jwt as jwtu
from security.sec.cookies import REFRESH_COOKIE, clear_auth_cookies, set_auth_cookies
from security.sec.pwd import (
    dummy_hash,
    hash_pass_async,
    needs_rehash,
    verify_pass_async,
)
from services.email_policy import check_email_domain
from services.twofa import TotpSvc
from services.trigger_events import enqueue_trigger_event
from utils.degrade import VALKEY_ERRORS, note_degraded


log = logging.getLogger("saviorbill.auth")


def _cfg(request: Request):
    return request.app.state.settings

router = APIRouter()


def _resolve_refresh_token(request: Request, body_token: str | None) -> str:
    """Достать refresh-токен из тела запроса либо из cookie.

    Тело — для обратной совместимости с не-браузерными клиентами; cookie —
    основной путь для adminui (``sb_refresh`` — httpOnly, недоступна JS, см.
    ``security/sec/cookies.py``).
    """
    token = body_token or request.cookies.get(REFRESH_COOKIE)
    if not token:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "refresh_token required")
    return token


@router.post(
    "/register",
    response_model=TokenPair,
    status_code=status.HTTP_201_CREATED,
    summary="Register local account",
    description=(
        "Creates a local account and returns access and refresh tokens. If "
        "`ref_code` matches an existing user, the new account is linked as referred. "
        "Without `login` the login is generated from the email; a verification "
        "code is sent to the email when `auth.verify.send_on_register` is on."
    ),
    dependencies=[Depends(rate_limit("auth.register", LimitKind.AUTH))],
)
async def register(
    body: Reg,
    request: Request,
    response: Response,
    mngr: UserMngr = Depends(get_acc_mngr),
    banned_domains: BannedEmailDomainsMngr = Depends(get_banned_domains_mngr),
    tokens: TokenSvc = Depends(get_token_svc),
    triggers: TriggerDispatcher = Depends(get_dispatcher),
    settings: SystemSettingsMngr = Depends(get_settings_mngr),
    verify: VerifySvc = Depends(get_verify_svc),
) -> TokenPair:
    """Создать локальный аккаунт и сразу выдать токены."""
    if not await settings.get_bool("auth.registration_enabled", default=True):
        raise HTTPException(
            status.HTTP_403_FORBIDDEN, "registration is disabled"
        )
    if not body.email and (
        body.login is None
        or await settings.get_bool("auth.registration.email_required", default=True)
    ):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "email is required")
    if body.email:
        await check_email_domain(body.email, request.app.state.settings, banned_domains)
    # Единое сообщение (не раскрывает, что именно занято — логин или email).
    if (body.login and await mngr.by_login(body.login)) or (
        body.email and await mngr.by_email(body.email)
    ):
        raise HTTPException(status.HTTP_409_CONFLICT, "account already exists")
    # 放在查重之后：插件按“通过检查的注册”计数（如同一 IP 每天的注册数），
    # 之后只剩并发撞库这种极少见的失败。
    await run_guards(
        "auth.register",
        request,
        settings,
        email=body.email,
        plugin_fields=body.plugin_fields,
        data={"login": body.login, "ref_code": body.ref_code},
    )

    login = body.login or await mngr.login_from_email(body.email)
    # Освобождаем соединение до Argon2: хеширование не должно удерживать БД.
    await mngr.s.commit()

    hashed = await hash_pass_async(body.password)
    acc = await mngr.create(login, hashed, body.email, ref_by=body.ref_code)
    try:
        pair = await tokens.issue_tracked(
            acc,
            ip=client_ip(request),
            user_agent=request.headers.get("user-agent"),
            commit_session=False,
        )
        await enqueue_trigger_event(
            mngr.s,
            TriggerEvent.USER_REGISTERED,
            {"user": {"id": acc.id, "login": acc.login, "email": acc.email}},
            event_id=f"user:{acc.id}:registered",
        )
        await mngr.s.commit()
    except IntegrityError:
        # Две параллельные регистрации проходят проверку выше до того, как
        # любая из них закоммитится — уникальный индекс ловит вторую.
        await mngr.s.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "account already exists") from None
    except AuthSessionLimitError:
        await mngr.s.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "active session limit reached") from None

    set_auth_cookies(
        response,
        tokens.cfg,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        request=request,
    )
    pair.verification_sent = await _send_verification(acc, verify, settings)
    return pair


async def _send_verification(
    acc, verify: VerifySvc, settings: SystemSettingsMngr
) -> bool:
    """注册后发邮箱验证码；发不出去不影响注册，用户之后可以在个人中心重发。"""
    if not acc.email or not verify.sender.configured:
        return False
    if not await settings.get_bool("auth.verify.send_on_register", default=True):
        return False
    try:
        await verify.request_email(acc)
    except Exception:  # noqa: BLE001 — 邮件是尽力而为，账号已创建
        log.exception("verification mail after registration failed (acc=%s)", acc.id)
        return False
    return True


@router.post(
    "/login",
    response_model=TokenPair,
    summary="Login with password",
    description=(
        "Checks login and password and returns access and refresh tokens. "
        "Blocked accounts can still log in but remain restricted by RBAC, "
        "unless their role has allow_login=false."
    ),
    dependencies=[Depends(rate_limit("auth.login", LimitKind.AUTH))],
)
async def login(
    body: Login,
    request: Request,
    response: Response,
    mngr: UserMngr = Depends(get_acc_mngr),
    tokens: TokenSvc = Depends(get_token_svc),
    guard: LoginGuard = Depends(get_login_guard),
    settings: SystemSettingsMngr = Depends(get_settings_mngr),
) -> TokenPair:
    """Вход по логину/паролю."""
    ip = client_ip(request)
    # Доп. анти-брутфорс поверх общего rate_limit — блокировка по логину и IP.
    await guard.check(body.login, ip)
    await run_guards(
        "auth.login",
        request,
        settings,
        plugin_fields=body.plugin_fields,
        data={"login": body.login, "failures": await guard.failures(body.login, ip)},
    )

    acc = await mngr.by_login_or_email(body.login)
    # Завершаем read-транзакцию: Argon2 не должен удерживать соединение из пула.
    await mngr.s.commit()
    # Анти-тайминг: путь исполнения (и его длительность) одинаков независимо
    # от существования аккаунта — иначе раннее замыкание раскрывает через
    # разницу во времени ответа, что логин занят (user enumeration).
    pass_hash = acc.pass_hash if (acc is not None and acc.has_pass) else dummy_hash()
    pass_ok = await verify_pass_async(pass_hash, body.password)
    if acc is None or not acc.has_pass or not pass_ok:
        await guard.record_fail(body.login, ip)
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "invalid login or password")

    # is_active (бан) больше не блокирует вход — роль banned и так лишена
    # прав через RBAC; клиент получает токены + флаг is_active=false.
    # Явный allow_login=false на роли — жёсткий запрет (см. Role.allow_login).
    if acc.role is not None and not acc.role.allow_login:
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "login not allowed for this role")
    if acc.totp_enabled:
        # Неверный второй фактор считаем такой же неудачей входа, как и
        # неверный пароль: иначе счётчик блокировки его не видит.
        if not body.totp or not await TotpSvc(
            make_secbox(_cfg(request))
        ).verify_any_async(acc, body.totp, request.app.state.valkey):
            await guard.record_fail(body.login, ip)
            raise HTTPException(
                status.HTTP_401_UNAUTHORIZED,
                "totp required" if not body.totp else "invalid totp",
            )
    if needs_rehash(acc.pass_hash):
        acc.pass_hash = await hash_pass_async(body.password)
    await mngr.touch_login(acc)
    try:
        pair = await tokens.issue_tracked(
            acc,
            ip=ip,
            user_agent=request.headers.get("user-agent"),
            commit_session=False,
        )
        await mngr.s.commit()
    except AuthSessionLimitError:
        await mngr.s.rollback()
        raise HTTPException(status.HTTP_409_CONFLICT, "active session limit reached") from None
    await guard.clear(body.login, ip)
    set_auth_cookies(
        response,
        tokens.cfg,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        request=request,
    )
    return pair


@router.post(
    "/refresh",
    response_model=TokenPair,
    summary="Refresh tokens",
    description="Rotates the refresh token and returns a new token pair.",
    dependencies=[Depends(rate_limit("auth.refresh", LimitKind.AUTH))],
)
async def refresh(
    request: Request,
    response: Response,
    body: Refresh | None = None,
    mngr: UserMngr = Depends(get_acc_mngr),
    tokens: TokenSvc = Depends(get_token_svc),
) -> TokenPair:
    """Ротация пары токенов по refresh-токену."""
    refresh_token = _resolve_refresh_token(request, body.refresh_token if body else None)
    try:
        _, pair = await tokens.rotate(
            refresh_token,
            mngr,
            ip=client_ip(request),
            user_agent=request.headers.get("user-agent"),
        )
    except VALKEY_ERRORS as exc:
        note_degraded("auth_refresh", exc)
        raise HTTPException(
            status.HTTP_503_SERVICE_UNAVAILABLE,
            "session service temporarily unavailable",
            headers={"Retry-After": "5"},
        ) from None
    set_auth_cookies(
        response,
        tokens.cfg,
        access_token=pair.access_token,
        refresh_token=pair.refresh_token,
        request=request,
    )
    return pair


@router.post(
    "/logout",
    status_code=status.HTTP_204_NO_CONTENT,
    summary="Logout",
    description="Revokes the provided refresh token. Returns 204 even if it is already invalid.",
)
async def logout(
    request: Request,
    response: Response,
    body: Refresh | None = None,
    tokens: TokenSvc = Depends(get_token_svc),
) -> None:
    """Отозвать refresh-токен и снять auth-cookie."""
    clear_auth_cookies(response, tokens.cfg, request=request)
    refresh_token = body.refresh_token if body else None
    refresh_token = refresh_token or request.cookies.get(REFRESH_COOKIE)
    if not refresh_token:
        return
    try:
        claims = jwtu.decode_jwt(
            refresh_token,
            tokens.cfg.jwt_public_keys(),
            tokens.cfg.JWT_ALG,
            tokens.cfg.JWT_ISS,
        )
    except jwtu.InvalidJWT:
        return
    if claims.typ == jwtu.REFRESH:
        await tokens.revoke(claims, account_id=int(claims.sub))


__all__ = ["router"]
