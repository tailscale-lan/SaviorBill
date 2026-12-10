"""翻译在代码里拼出来的邮件（验证码等）。

来自数据库模板的邮件本身已经是目标语言，不会命中目录里的键。
"""

from __future__ import annotations

from typing import Any

from i18n.catalog import default_locale, translate


class LocalizedMail:
    def __init__(self, inner: Any) -> None:
        self._inner = inner

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def send(self, to: str, subject: str, body: str, **kwargs: Any) -> None:
        loc = default_locale()
        await self._inner.send(to, translate(subject, loc), translate(body, loc), **kwargs)
