"""Отправитель писем по шаблонам."""

from __future__ import annotations

from i18n.mail import LocalizedMail
from models.email_templates import EmailMngr
from utils.mail import MailSvc

from .renderer import MailRenderer


class EmailSender:
    """Рендер шаблона из БД и отправка письма получателю."""

    def __init__(
        self,
        mail: MailSvc | LocalizedMail,
        templates: EmailMngr,
        renderer: MailRenderer | None = None,
    ) -> None:
        self.mail = mail
        self.templates = templates
        self.renderer = renderer or MailRenderer()

    @property
    def configured(self) -> bool:
        """Готов ли транспорт к отправке."""
        return self.mail.configured

    async def send_template(
        self,
        slug: str,
        to: str,
        ctx: dict,
        *,
        from_email: str | None = None,
        from_name: str | None = None,
    ) -> bool:
        """Отправить письмо по слагу шаблона. Возвращает факт отправки.

        ``False`` — шаблон не найден/выключен или транспорт не настроен
        (отправка не критична для основной операции).
        """
        tpl = await self.templates.by_slug(slug)
        if tpl is None or not tpl.is_active or not (self.configured or from_email):
            return False

        await self.send_by_template(tpl, to, ctx, from_email=from_email, from_name=from_name)
        return True

    async def send_by_template(
        self,
        tpl,
        to: str,
        ctx: dict,
        *,
        from_email: str | None = None,
        from_name: str | None = None,
    ) -> None:
        """Отправить письмо по уже загруженному объекту шаблона."""
        body_tpl = await self.templates.read_body(tpl)
        subject_tpl = tpl.subject
        send = self.mail.send
        if isinstance(self.mail, LocalizedMail):
            send = self.mail.send_rendered
            subject_tpl, body_tpl = await self.mail.template(to, tpl, body_tpl)
        subject = self.renderer.subject(subject_tpl, ctx)
        body = self.renderer.body(body_tpl, ctx, is_html=tpl.is_html)
        await send(
            to,
            subject,
            body,
            is_html=tpl.is_html,
            sender_override=from_email,
            from_name_override=from_name,
        )


__all__ = ["EmailSender"]
