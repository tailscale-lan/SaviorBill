"""Choose recipient language before Jinja rendering, preserving custom templates."""

from typing import Any

from sqlalchemy import func, select

from i18n.catalog import default_locale, locales, normalize_locale, request_language, translate


class LocalizedMail:
    def __init__(self, inner: Any, session=None) -> None:
        self._inner = inner
        self._session = session

    def __getattr__(self, name: str) -> Any:
        return getattr(self._inner, name)

    async def recipient_locale(self, to: str) -> str:
        if self._session is not None:
            from models.user import UserModel

            locale = await self._session.scalar(
                select(UserModel.locale).where(func.lower(UserModel.email) == to.lower())
            )
            if isinstance(locale, str) and (chosen := normalize_locale(locale)):
                return chosen
        return request_language.get() or default_locale()

    async def template(self, to: str, tpl: Any, body: str) -> tuple[str, str]:
        from bootstrap.init.email_templates import _DEFAULTS

        locale = await self.recipient_locale(to)
        variants = getattr(tpl, "translations", None) or {}
        variant = variants.get(locale) or variants.get(locale.split("-")[0]) or {}
        subject = tpl.subject
        # Old installations seeded the system texts in the original site language.
        for slug, _, source_subject, source_body, _ in _DEFAULTS:
            if tpl.slug != slug:
                continue
            if subject in {translate(source_subject, lang) for lang in locales()}:
                subject = translate(source_subject, locale)
            if body in {translate(source_body, lang) for lang in locales()}:
                body = translate(source_body, locale)
        return variant.get("subject") or subject, variant.get("body") or body

    async def send_rendered(self, to: str, subject: str, body: str, **kwargs: Any) -> None:
        """Templates have already selected their language before rendering."""
        await self._inner.send(to, subject, body, **kwargs)

    async def send(self, to: str, subject: str, body: str, **kwargs: Any) -> None:
        locale = await self.recipient_locale(to)
        await self._inner.send(to, translate(subject, locale), translate(body, locale), **kwargs)
