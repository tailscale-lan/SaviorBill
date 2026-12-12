"""Проверки при каждом старте сервиса (вызывается из ``lifespan``)."""

from __future__ import annotations

import logging

import valkey.asyncio as valkey
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from dependencies.sec import make_secbox
from dependencies.settings import SystemSettingsMngr
from bootstrap.access import check_access
from bootstrap.integrity_check import check_integrity
from core.config import AppConfig
from i18n.catalog import default_locale, translate

log = logging.getLogger("saviorbill.bootstrap")

KEY_MISMATCH = (
    "Запуск остановлен: мастер-ключ шифрования не подходит к данным в базе. "
    "Ключ потерян (и был создан новый) или подменён. Восстановите прежний файл "
    "ключа (по умолчанию data-private/secret.key) из резервной копии и запустите "
    "сервис снова. Данные в базе не изменены; не удаляйте их и не создавайте "
    "ключ заново."
)


def _mngr(
    cfg: AppConfig, session: AsyncSession, vk: valkey.Valkey
) -> SystemSettingsMngr:
    return SystemSettingsMngr(session, vk, make_secbox(cfg), cfg.SETTINGS_CACHE_TTL)


async def bootstrap(
    cfg: AppConfig,
    sessionmaker: async_sessionmaker[AsyncSession],
    vk: valkey.Valkey,
) -> None:
    """Выполнить проверки, требуемые на каждый запуск приложения."""
    async with sessionmaker() as session:
        mngr = _mngr(cfg, session, vk)
        await check_access(mngr, cfg)
        ok = await check_integrity(session, make_secbox(cfg))
        await session.commit()
        if not ok:
            log.critical(
                "encryption integrity check failed - " "secrets can be unreadable"
            )
            if cfg.SECRETS_STRICT:
                raise SystemExit(translate(KEY_MISMATCH, default_locale()))


__all__ = ["bootstrap"]
