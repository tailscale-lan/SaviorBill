"""Реестр способов выдачи услуг."""

from __future__ import annotations

from sqlalchemy.ext.asyncio import AsyncSession

from enums import Delivery
from lifecycle.delivery.base import BaseIssuer
from lifecycle.delivery.provider.key_service import KeyService
from lua.bus import LuaBus
from security.sec.box import SecBox

# Нативные (не-lua) способы доставки. Lua — не здесь: модуль
# ``lua.integrations.delivery`` импортирует ``lifecycle.delivery.base``
# напрямую (сам issuer — lua-адаптер к этому реестру), поэтому импорт
# LuaService на уровне модуля здесь дал бы цикл
# lifecycle.delivery -> lua.integrations.delivery -> lifecycle.delivery;
# получаем его лениво в get_issuer().
_NATIVE_ISSUERS: dict[str, type[BaseIssuer]] = {
    Delivery.KEY: KeyService,
}


def register_issuer(kind: str, cls: type[BaseIssuer]) -> None:
    """注册一种原生交付方式（供插件使用）。

    :arg kind: 交付方式标识（``services.delivery``，最多 8 个字符）。
    :arg cls: issuer；如果它负责续费和升级，设置 ``cls.lifecycle=True``。
    """
    if kind == Delivery.LUA or len(kind) > 8:
        raise ValueError(f"invalid delivery kind: {kind!r}")
    _NATIVE_ISSUERS[kind] = cls


def unregister_issuer(kind: str) -> None:
    """注销交付方式（卸载插件时）。"""
    if kind != Delivery.KEY:
        _NATIVE_ISSUERS.pop(kind, None)


def issuer_class(delivery: str) -> type[BaseIssuer]:
    """交付方式对应的 issuer 类（默认是 Lua）。"""
    cls = _NATIVE_ISSUERS.get(delivery)
    if cls is None:
        from lua.integrations.delivery import LuaService

        cls = LuaService
    return cls


def has_lifecycle(delivery: str) -> bool:
    """该交付方式是否负责续费、升级和修改配置。"""
    return issuer_class(delivery).lifecycle


def delivery_kinds() -> list[dict[str, str]]:
    """带名称的交付方式列表（供后台使用）。"""
    return [{"kind": k, "title": issuer_class(k).title or k} for k in known_delivery_kinds()]


def known_delivery_kinds() -> tuple[str, ...]:
    """Зарегистрированные способы доставки (для валидации схем услуг).

    Тот же набор ключей, что понимает :func:`get_issuer` — новый нативный
    способ доставки добавляется регистрацией issuer'а в ``_NATIVE_ISSUERS``;
    lua уже покрыт дефолтом ``get_issuer``.
    """
    return (*_NATIVE_ISSUERS.keys(), Delivery.LUA)


def get_issuer(
    delivery: str,
    session: AsyncSession,
    bus: LuaBus | None = None,
    box: SecBox | None = None,
    dispatcher = None,  # noqa: ANN001 — TriggerDispatcher | None
) -> BaseIssuer:
    """Вернуть issuer под способ доставки (по умолчанию — Lua)."""
    return issuer_class(delivery)(session, bus, box, dispatcher=dispatcher)


__all__ = [
    "BaseIssuer",
    "KeyService",
    "delivery_kinds",
    "get_issuer",
    "has_lifecycle",
    "issuer_class",
    "known_delivery_kinds",
    "register_issuer",
    "unregister_issuer",
]
