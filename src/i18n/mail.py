"""Choose request language before Jinja rendering, preserving custom templates."""

from typing import Any

from i18n.catalog import default_locale, locales, request_language, translate


class LocalizedMail:
    def __init__(self, inner: Any) -> None:
        self._inner = inner

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    def template(self, tpl: Any, body: str) -> tuple[str, str]:
        from bootstrap.init.email_templates import _DEFAULTS

        locale = request_language.get() or default_locale()
        subject = tpl.subject
        # Old installations seeded the system texts in the original site language.
        for slug, _, source_subject, source_body, _ in _DEFAULTS:
            if tpl.slug != slug:
                continue
            if subject in {translate(source_subject, lang) for lang in locales()}:
                subject = translate(source_subject, locale)
            if body in {translate(source_body, lang) for lang in locales()}:
                body = translate(source_body, locale)
        return subject, body

    async def send_rendered(self, to: str, subject: str, body: str, **kwargs: Any) -> None:
        """Templates have already selected their language before rendering."""
        await self._inner.send(to, subject, body, **kwargs)

    async def send(self, to: str, subject: str, body: str, **kwargs: Any) -> None:
        locale = request_language.get() or default_locale()
        await self._inner.send(to, translate(subject, locale), translate(body, locale), **kwargs)
