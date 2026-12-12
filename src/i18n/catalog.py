"""后端翻译目录：精确字符串，以及带 ``{0}``、``{1}`` 占位的模板。

键是代码里的源字符串（英文的错误 ``detail`` 或俄文文本），值是译文。
俄语是源码语言，``ru`` 不需要目录：英文错误码保持原样，与上游一致。
可用语言由 ``LOCALES`` 配置（见 ``set_locales``），每种语言一个
``src/locales/<语言>.json``。
"""

from __future__ import annotations

import json
import re
from contextvars import ContextVar
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any

LOCALES_DIR = Path(__file__).resolve().parent.parent / "locales"
SOURCE_LOCALE = "ru"
request_language: ContextVar[str | None] = ContextVar("request_language", default=None)
_locales: tuple[str, ...] = ("zh-CN", "en", SOURCE_LOCALE)
_PLACEHOLDER = re.compile(r"\{(\d+)\}")
CYRILLIC_RE = re.compile("[\u0400-\u04ff]")


@dataclass
class Catalog:
    exact: dict[str, str] = field(default_factory=dict)
    patterns: list[tuple[re.Pattern[str], list[int], str]] = field(default_factory=list)

    @classmethod
    def from_mapping(cls, data: dict[str, str]) -> "Catalog":
        cat = cls()
        for key, value in data.items():
            cat.exact[key] = value
            order = [int(m) for m in _PLACEHOLDER.findall(key)]
            if not order:
                continue
            parts = _PLACEHOLDER.split(key)
            regex = "".join(re.escape(p) if i % 2 == 0 else "(.+?)" for i, p in enumerate(parts))
            cat.patterns.append((re.compile(f"^{regex}$", re.S), order, value))
        # 长模板比短模板更具体，先匹配长的。
        cat.patterns.sort(key=lambda p: -len(p[0].pattern))
        return cat

    def match(self, text: str) -> tuple[str, dict[int, str]] | None:
        """返回匹配到的值和模板参数（``{序号: 实参}``）。"""
        hit = self.exact.get(text)
        if hit is not None:
            return hit, {}
        for regex, order, value in self.patterns:
            m = regex.match(text)
            if m:
                return value, dict(zip(order, m.groups(), strict=True))
        return None

    def lookup(self, text: str) -> str | None:
        hit = self.match(text)
        if hit is None:
            return None
        value, args = hit
        return _PLACEHOLDER.sub(lambda g: args.get(int(g.group(1)), g.group(0)), value)


# 插件自带的译文目录（插件目录下的 locales/），加载插件时注册、卸载时移除。
_extra_dirs: dict[str, Path] = {}


def register_locales_dir(owner: str, path: Path) -> None:
    _extra_dirs[owner] = path
    get_catalog.cache_clear()


def unregister_locales_dir(owner: str) -> None:
    if _extra_dirs.pop(owner, None) is not None:
        get_catalog.cache_clear()


@lru_cache(maxsize=None)
def get_catalog(locale: str, *, owner: str | None = None) -> Catalog | None:
    if locale == SOURCE_LOCALE and owner is None:
        return None
    # <locale>.json：代码里的字符串（由 i18n.extract 检查）；
    # <locale>.*.json：外部文本，例如 pydantic 的校验信息。
    if owner is not None:
        # Display labels belong to one plugin. Identical keys in other catalogs must not override them.
        directory = _extra_dirs.get(owner)
        paths = [directory / f"{locale}.json"] if directory else []
    else:
        paths = [p / f"{locale}.json" for p in _extra_dirs.values()]
        paths += sorted(LOCALES_DIR.glob(f"{locale}.*.json")) + [LOCALES_DIR / f"{locale}.json"]
    data: dict[str, str] = {}
    for path in paths:
        if path.exists():
            data.update(json.loads(path.read_text(encoding="utf-8")))
    return Catalog.from_mapping(data) if data else None


_default_locale = SOURCE_LOCALE


def set_locales(raw: str | None) -> None:
    """设置可用语言（配置 ``LOCALES``，逗号分隔）；源语言总是可用。"""
    global _locales
    items = [x.strip() for x in (raw or "").split(",") if x.strip()]
    _locales = tuple(dict.fromkeys([*items, SOURCE_LOCALE]))


def locales() -> tuple[str, ...]:
    return _locales


def set_default_locale(raw: str | None) -> None:
    """进程的默认语言（DEFAULT_LOCALE），用于邮件和没带 cookie 的请求。"""
    global _default_locale
    _default_locale = normalize_locale(raw) or SOURCE_LOCALE


def default_locale() -> str:
    return _default_locale


def normalize_locale(raw: str | None) -> str | None:
    """把客户端传来的语言标签映射到可用语言：先比完整标签，再比主语言（zh-SG → zh-CN）。"""
    if not raw:
        return None
    raw = raw.strip().lower()
    for loc in _locales:
        if raw == loc.lower():
            return loc
    lang = raw.split("-")[0]
    for loc in _locales:
        if lang == loc.lower().split("-")[0]:
            return loc
    return None


def translate(text: str, locale: str) -> str:
    cat = get_catalog(locale)
    if cat is None:
        return text
    return cat.lookup(text) or text


_PYDANTIC_PREFIX = "Value error, "


def translate_detail(detail: Any, locale: str) -> Any:
    """翻译错误响应的 ``detail``（字符串或 pydantic 错误列表）。"""
    if isinstance(detail, str):
        return translate(detail, locale)
    if isinstance(detail, list):
        out = []
        for item in detail:
            if isinstance(item, dict) and isinstance(item.get("msg"), str):
                msg = item["msg"]
                if msg.startswith(_PYDANTIC_PREFIX):
                    msg = msg[len(_PYDANTIC_PREFIX):]
                item = {**item, "msg": translate(msg, locale)}
            out.append(item)
        return out
    if isinstance(detail, dict) and isinstance(detail.get("message"), str):
        return {**detail, "message": translate(detail["message"], locale)}
    return detail
