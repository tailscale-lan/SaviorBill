"""Проверка целостности шифрования (на каждом запуске)."""

from __future__ import annotations

import logging

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from models.system_settings import SystemSettingsModel
from security.sec.box import SecBox
from security.sec.rotate import encrypted_columns

log = logging.getLogger("saviorbill.bootstrap")

Setting = SystemSettingsModel

_CANARY = "saviorbill-integrity-canary"
# 数据库里的加密金丝雀：没有它的话，在 settings 里还没有其他密钥的实例上，
# 主密钥丢失要等到第一次读不出数据时才会发现。
CANARY_KEY = "security.key_canary"
# 启动时每个加密列尝试解密的行数。
_SAMPLE = 20


async def _unreadable_columns(session: AsyncSession, box: SecBox) -> list[str]:
    bad: list[str] = []
    for table, pk, column in encrypted_columns():
        rows = await session.execute(
            text(
                f"SELECT {pk} AS pk, {column} AS value FROM {table} "  # noqa: S608 — 名称来自注册表
                f"WHERE {column} IS NOT NULL AND {column} <> '' ORDER BY {pk} DESC LIMIT {_SAMPLE}"
            )
        )
        for row in rows:
            try:
                box.open(row.value)
            except Exception:  # noqa: BLE001 - 损坏或不属于本实例的密文
                bad.append(f"{table}.{column}")
                break
    return bad


async def check_integrity(session: AsyncSession, box: SecBox) -> bool:
    """Проверить валидность ключа и читаемость сохранённых секретов."""
    # 1. Round-trip канарейки.
    try:
        if box.open(box.seal(_CANARY)) != _CANARY:
            log.critical("key verification: round-trip did not match")
            return False
    except Exception as exc:  # noqa: BLE001 - любой сбой ключа критичен
        log.critical("key verification failed: %s", exc)
        return False

    # 2. Расшифровка реально сохранённых секретов.
    rows = await session.scalars(
        select(SystemSettingsModel).where(SystemSettingsModel.is_secret.is_(True))
    )
    bad: list[str] = []
    has_canary = False
    for row in rows:
        if row.value is None:
            continue
        has_canary = has_canary or row.key == CANARY_KEY
        try:
            box.open(row.value)
        except Exception:  # noqa: BLE001 - повреждённый/чужой секрет
            bad.append(row.key)
    bad.extend(await _unreadable_columns(session, box))

    if bad:
        log.critical(
            "secrets cannot be decrypted (key replaced/damaged): %s",
            ", ".join(bad),
        )
        return False

    if not has_canary:
        session.add(
            SystemSettingsModel(key=CANARY_KEY, value=box.seal(_CANARY), is_secret=True)
        )
    log.info("Encryption integrity check: OK")
    return True


__all__ = ["CANARY_KEY", "check_integrity"]
