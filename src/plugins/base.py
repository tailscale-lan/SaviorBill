"""Базовый класс и контекст для плагинов ядра SaviorBill (Core Plugins Engine)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import TYPE_CHECKING, Any, Awaitable, Callable, Coroutine
from fastapi import APIRouter
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
import valkey.asyncio as valkey

if TYPE_CHECKING:
    from fastapi import FastAPI
    from core.config import AppConfig


@dataclass(frozen=True)
class PluginContext:
    """Контекст исполнения плагина ядра."""

    slug: str
    manifest: dict[str, Any]
    app: FastAPI
    config: AppConfig
    db_sessionmaker: async_sessionmaker[AsyncSession]
    valkey: valkey.Valkey


class BasePlugin:
    """Базовый абстрактный класс плагина SaviorBill.
    
    Каждый плагин ядра наследует этот класс и реализует `on_load()` и `on_unload()`.
    """

    def __init__(self, ctx: PluginContext) -> None:
        self.ctx = ctx
        self.slug: str = ctx.slug
        self.manifest: dict[str, Any] = ctx.manifest
        self._routers: list[tuple[APIRouter, str, list[str] | None]] = []
        self._subscriptions: list[tuple[str, Callable[..., Coroutine[Any, Any, None]]]] = []
        self._jobs: list[tuple[str, Callable[[], Awaitable[float]], Callable[[], Awaitable[None]]]] = []
        self._guards: list[tuple[str, Callable[[Any], Awaitable[None]]]] = []

    # ==================== Жизненный цикл ====================

    async def on_load(self) -> None:
        """Вызывается при загрузке/активации плагина в ядро."""
        pass

    async def on_unload(self) -> None:
        """Вызывается при выгрузке/деактивации плагина (очистка таймеров, подписок)."""
        pass

    # ==================== Регистрация роутеров и событий ====================

    def include_router(
        self,
        router: APIRouter,
        prefix: str = "",
        tags: list[str] | None = None,
    ) -> None:
        """Зарегистрировать FastAPI роутер плагина.
        
        Роутер автоматически монтируется с базовым префиксом `/api/v1/plugin/{slug}{prefix}`.
        """
        self._routers.append((router, prefix, tags))

    def subscribe(
        self,
        event_name: str,
        handler: Callable[[dict[str, Any]], Coroutine[Any, Any, None]],
    ) -> None:
        """Подписаться на доменное событие системной шины Triggers."""
        self._subscriptions.append((event_name, handler))

    def add_job(
        self,
        name: str,
        interval: Callable[[], Awaitable[float]],
        run: Callable[[], Awaitable[None]],
    ) -> None:
        """注册周期性后台任务（见 ``plugins.jobs``）。

        ``interval`` 每次检查时调用，返回间隔秒数，<= 0 表示暂停；任务全名为
        ``{slug}.{name}``，在后台“系统 → 任务与日志”里可以手动运行。
        """
        self._jobs.append((name, interval, run))

    def add_guard(
        self,
        point: str,
        handler: Callable[[Any], Awaitable[None]],
    ) -> None:
        """注册前置检查（见 ``dependencies.guards``）。

        ``handler(ctx: GuardContext)`` 放行时返回，拒绝时抛 ``GuardDenied(code)``；
        检查点：``auth.register``、``auth.oauth_register``、``auth.login``、
        ``order.create``、``referral.credit``。
        """
        from dependencies.guards import GUARD_POINTS

        if point not in GUARD_POINTS:
            raise ValueError(f"unknown guard point: {point}")
        self._guards.append((point, handler))

    # ==================== Доступ к ресурсам ====================

    def get_db_session(self) -> AsyncSession:
        """Получить асинхронную сессию БД."""
        return self.ctx.db_sessionmaker()

    async def get_setting(self, key: str, default: Any = None) -> Any:
        """Получить значение настройки плагина из system_settings."""
        from models.system_settings import SystemSettingsMngr
        from dependencies.sec import make_secbox

        full_key = f"plugin.{self.slug}.{key}"
        async with self.get_db_session() as session:
            secbox = make_secbox(self.ctx.config)
            mngr = SystemSettingsMngr(
                session,
                self.ctx.valkey,
                secbox,
                self.ctx.config.SETTINGS_CACHE_TTL,
            )
            return await mngr.get(full_key, default)

    async def set_setting(self, key: str, value: Any) -> None:
        """Сохранить значение настройки плагина в system_settings."""
        from models.system_settings import SystemSettingsMngr
        from dependencies.sec import make_secbox

        full_key = f"plugin.{self.slug}.{key}"
        async with self.get_db_session() as session:
            secbox = make_secbox(self.ctx.config)
            mngr = SystemSettingsMngr(
                session,
                self.ctx.valkey,
                secbox,
                self.ctx.config.SETTINGS_CACHE_TTL,
            )
            await mngr.set(full_key, value)
            await session.commit()


__all__ = ["BasePlugin", "PluginContext"]
