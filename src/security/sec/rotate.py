"""Фоновая ре-шифровка строк после ротации ключа ``SecBox`` ()."""

from __future__ import annotations

import logging
import re

from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from models.fx_sources import FxSourcesModel
from models.oauth_providers import OAuthProvidersModel
from models.payment_providers import PaymentProvidersModel
from models.service_keys import ServiceKeysModel
from models.system_settings import SystemSettingsModel
from models.user import UserModel
from security.sec.box import SecBox

log = logging.getLogger("saviorbill.sec.rotate")

# 核心的加密列（表，主键，列），由 ``reencrypt_all`` 按 ORM 模型重新加密。
_CORE_COLUMNS: tuple[tuple[str, str, str], ...] = (
    ("digi_keys", "id", "value"),
    ("pay_providers", "id", "secrets_enc"),
    ("oauth_cfg", "id", "secrets_enc"),
    ("fx_sources", "id", "api_key_enc"),
    ("accounts", "id", "totp_secret"),
)
_EXTRA_COLUMNS: dict[tuple[str, str, str], None] = {}
_IDENT = re.compile(r"^[a-z_][a-z0-9_]*(\.[a-z_][a-z0-9_]*)?$")


def register_encrypted_column(table: str, pk: str, column: str) -> None:
    """注册扩展（插件）的 ``SecBox`` 加密列，
    让完整性检查覆盖它，密钥轮换时重新加密它。

    :arg table: 表名，可以带 schema（``plugin_slug.table``）。
    """
    for ident in (table, pk, column):
        if not _IDENT.match(ident):
            raise ValueError(f"invalid identifier: {ident!r}")
    _EXTRA_COLUMNS[(table, pk, column)] = None


def encrypted_columns() -> list[tuple[str, str, str]]:
    """所有已知的加密列，不含 ``settings``（它有自己的标记）。"""
    return [*_CORE_COLUMNS, *_EXTRA_COLUMNS]


async def _reencrypt_raw(session: AsyncSession, box: SecBox, table: str, pk: str, column: str) -> int:
    rows = await session.execute(
        text(f"SELECT {pk} AS pk FROM {table} WHERE {column} LIKE 'enc:%'")  # noqa: S608 — 名称来自注册表
    )
    done = 0
    for (key,) in rows.all():
        value = await session.scalar(
            text(f"SELECT {column} FROM {table} WHERE {pk} = :pk"), {"pk": key}  # noqa: S608
        )
        if not value:
            continue
        try:
            plain = box.open(value, allow_legacy=True)
        except RuntimeError:
            log.warning("rotate: failed to decrypt %s.%s (pk=%r) — skip", table, column, key)
            continue
        await session.execute(
            text(f"UPDATE {table} SET {column} = :v WHERE {pk} = :pk"),  # noqa: S608
            {"v": box.seal(plain), "pk": key},
        )
        await session.commit()
        done += 1
    return done


async def _reencrypt_rows(
    session: AsyncSession,
    box: SecBox,
    *,
    model: type,
    column: str,
    where_secret: bool = False,
) -> int:
    """Пройти по строкам модели, перешифровав непустое поле ``column``.

    :arg where_secret: если ``True`` — обрабатывать только строки с
        ``is_secret=True`` (таблица ``settings``, где часть строк не
        зашифрована вовсе).
    :return: число фактически перешифрованных строк.
    """
    stmt = select(model)
    if where_secret:
        stmt = stmt.where(model.is_secret.is_(True))
    ids = [
        row.id if hasattr(row, "id") else getattr(row, "key")
        for row in await session.scalars(stmt)
    ]

    done = 0
    for pk in ids:
        # Отдельная транзакция на строку — падение на середине не портит остальные.
        row = await session.get(model, pk)
        if row is None:
            continue
        value = getattr(row, column)
        if not value:
            continue
        try:
            plain = box.open(value, allow_legacy=True)
        except RuntimeError:
            log.warning(
                "rotate: failed to decrypt %s.%s (pk=%r) — skip",
                model.__tablename__,
                column,
                pk,
            )
            continue
        setattr(row, column, box.seal(plain))
        await session.commit()
        done += 1
    return done


async def reencrypt_all(session: AsyncSession, box: SecBox) -> dict[str, int]:
    """Перешифровать все известные зашифрованные колонки самым новым ключом.

    Таблицы: ``service_keys.value`` (цифровые ключи), ``settings.value``
    (только строки ``is_secret=True``), ``payment_providers.secrets_enc``,
    ``oauth_providers.secrets_enc``, ``fx_sources.api_key_enc`` и
    ``accounts.totp_secret``.

    :return: число перешифрованных строк по каждой таблице (для отчёта/лога).
    """
    counts = {
        "service_keys": await _reencrypt_rows(
            session, box, model=ServiceKeysModel, column="value"
        ),
        "settings": await _reencrypt_rows(
            session, box, model=SystemSettingsModel, column="value", where_secret=True
        ),
        "payment_providers": await _reencrypt_rows(
            session, box, model=PaymentProvidersModel, column="secrets_enc"
        ),
        "oauth_providers": await _reencrypt_rows(
            session, box, model=OAuthProvidersModel, column="secrets_enc"
        ),
        "fx_sources": await _reencrypt_rows(
            session, box, model=FxSourcesModel, column="api_key_enc"
        ),
        "accounts_totp": await _reencrypt_rows(
            session, box, model=UserModel, column="totp_secret"
        ),
    }
    for table, pk, column in _EXTRA_COLUMNS:
        counts[f"{table}.{column}"] = await _reencrypt_raw(session, box, table, pk, column)
    log.info("rotate: lines reencrypted: %r", counts)
    return counts


__all__ = ["encrypted_columns", "reencrypt_all", "register_encrypted_column"]
