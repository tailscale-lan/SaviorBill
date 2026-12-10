"""Общие аннотированные типы полей запросов."""

from __future__ import annotations

import json
import re
from typing import Annotated, Any

from pydantic import AfterValidator, Field

_EMAIL_RE = re.compile(r"^[a-zA-Z0-9_.+-]+@[a-zA-Z0-9-]+(?:\.[a-zA-Z0-9-]+)+$")


def normalize_email(value: str | None) -> str | None:
    """Привести email к каноничному виду: без пробелов, в нижнем регистре.

    Валидирует синтаксис адреса и защищает от инъекций (CRLF, разделители).
    """
    if value is None:
        return None
    value = value.strip().lower()
    if not value:
        return None
    if any(c in value for c in "\r\n\t\0"):
        raise ValueError("Invalid email: control characters not allowed")
    if not _EMAIL_RE.match(value) or len(value) > 254:
        raise ValueError("Invalid email address format")
    return value


#: Email, нормализованный на входе. Использовать во всех схемах, которые
#: пишут адрес в БД.
NormEmail = Annotated[str, AfterValidator(normalize_email)]
OptNormEmail = Annotated[str | None, AfterValidator(normalize_email)]

# 插件附加字段的总大小上限：只放验证码答案、设备指纹这类短数据。
PLUGIN_FIELDS_MAX_BYTES = 4096


def _limit_plugin_fields(
    value: dict[str, dict[str, Any]] | None,
) -> dict[str, dict[str, Any]] | None:
    if value is not None and len(json.dumps(value, ensure_ascii=False)) > PLUGIN_FIELDS_MAX_BYTES:
        raise ValueError(f"plugin_fields must not exceed {PLUGIN_FIELDS_MAX_BYTES} bytes")
    return value


#: 插件在表单里附加的字段，按插件 slug 分组，交给前置检查（``dependencies.guards``）。
PluginFields = Annotated[
    dict[str, dict[str, Any]] | None,
    AfterValidator(_limit_plugin_fields),
    Field(
        default=None,
        description="Extra fields from plugin form widgets, keyed by plugin slug "
        f"(at most {PLUGIN_FIELDS_MAX_BYTES} bytes)",
    ),
]

__all__ = [
    "NormEmail",
    "OptNormEmail",
    "PluginFields",
    "normalize_email",
]
