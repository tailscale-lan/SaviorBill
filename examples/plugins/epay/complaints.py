"""定期检查易支付的买家投诉（V2 接口 ``/api/complain/list``）。

多个渠道（支付宝、微信）通常属于同一个商户：投诉按“网关 + pid”去重，
避免一条投诉发两次告警。新投诉会告警给管理员，并关联到本站的支付记录。
"""

from __future__ import annotations

import json
import logging
from datetime import timedelta
from typing import TYPE_CHECKING, Any

import httpx
from sqlalchemy import select, text

from dependencies.sec import make_secbox
from models.payment_providers import PaymentProvidersModel
from models.system_scripts import SystemScriptsModel
from models.user_payments import UserPaymentsModel
from utils.datetime_utils import utc_now

from .protocol import EpayError, EpayV2Client, php_str

if TYPE_CHECKING:
    from .plugin import EpayPlugin

log = logging.getLogger("saviorbill.plugins.epay")

JOB = "complaints"
COMPONENT = "epay.complaints"
TITLE = "Проверка жалоб 易支付"
LOOKBACK_DAYS = 30
# 告警正文逐行翻译，所以每种状态是一整行。
STATUS_LINE = {0: "Статус: ожидает обработки", 1: "Статус: в обработке", 2: "Статус: обработана"}


async def _epay_providers(plugin: EpayPlugin) -> list[tuple[PaymentProvidersModel, dict]]:
    script_slug = await plugin.get_setting("script_slug", "epay") or "epay"
    box = make_secbox(plugin.ctx.config)
    async with plugin.get_db_session() as session:
        rows = await session.scalars(
            select(PaymentProvidersModel)
            .join(SystemScriptsModel, PaymentProvidersModel.script_id == SystemScriptsModel.id)
            .where(SystemScriptsModel.slug == script_slug, PaymentProvidersModel.enabled.is_(True))
            .order_by(PaymentProvidersModel.id)
        )
        out = []
        for prov in rows:
            raw = box.open(prov.secrets_enc) if prov.secrets_enc else ""
            out.append((prov, json.loads(raw) if raw else {}))
        return out


async def _store(
    plugin: EpayPlugin, merchant: str, provider: str, row: dict[str, Any]
) -> tuple[bool, int | None]:
    """保存投诉；第一个值为 True 表示第一次看到，第二个值是本站支付记录的 id。"""
    out_trade_no = php_str(row.get("out_trade_no")) or None
    async with plugin.get_db_session() as session:
        payment_id = None
        if out_trade_no:
            payment_id = await session.scalar(
                select(UserPaymentsModel.id).where(UserPaymentsModel.external_id == out_trade_no)
            )
        inserted = await session.scalar(
            text(
                """
                INSERT INTO plugin_epay.complaints
                    (merchant, complaint_id, provider, out_trade_no, payment_id, money, status, problem, data)
                VALUES (:m, :cid, :p, :o, :pay, :money, :st, :problem, CAST(:data AS JSONB))
                ON CONFLICT (merchant, complaint_id) DO UPDATE SET
                    status = EXCLUDED.status, data = EXCLUDED.data, updated_at = NOW()
                RETURNING (xmax = 0)
                """
            ),
            {
                "m": merchant,
                "cid": php_str(row.get("id")),
                "p": provider,
                "o": out_trade_no,
                "pay": payment_id,
                "money": php_str(row.get("money")),
                "st": int(php_str(row.get("status")) or 0),
                "problem": php_str(row.get("problem_type")) or php_str(row.get("problem_description")),
                "data": json.dumps(row, ensure_ascii=False, default=str),
            },
        )
        await session.commit()
    return bool(inserted), payment_id


async def check_complaints(
    plugin: EpayPlugin, *, transport: httpx.AsyncBaseTransport | None = None
) -> dict[str, int]:
    """查询所有易支付 V2 商户，返回用于组件状态的计数。"""
    providers = await _epay_providers(plugin)
    begin = (utc_now() + timedelta(hours=8) - timedelta(days=LOOKBACK_DAYS)).strftime("%Y-%m-%d")
    seen: set[str] = set()
    stats = {"merchants": 0, "complaints": 0, "new": 0, "skipped_v1": 0, "errors": 0}
    errors: list[str] = []
    for prov, secrets in providers:
        extra = prov.extra or {}
        if str(extra.get("version") or "v1").lower() != "v2":
            stats["skipped_v1"] += 1
            continue
        gateway = str(extra.get("gateway") or "").rstrip("/")
        merchant = f"{gateway}#{extra.get('pid')}"
        if merchant in seen:
            continue
        seen.add(merchant)
        stats["merchants"] += 1
        try:
            client = EpayV2Client(
                gateway,
                str(extra.get("pid") or ""),
                str(secrets.get("private_key") or ""),
                str(secrets.get("platform_public_key") or ""),
                transport=transport,
            )
            rows = await client.complaints(begin_date=begin)
        except EpayError as exc:
            stats["errors"] += 1
            errors.append(f"{prov.slug}: {exc}")
            continue
        for row in rows:
            stats["complaints"] += 1
            is_new, payment_id = await _store(plugin, merchant, prov.slug, row)
            if not is_new:
                continue
            stats["new"] += 1
            status = int(php_str(row.get("status")) or 0)
            lines = [
                f"Платёжный канал: {prov.title or prov.slug}",
                f"Номер жалобы: {php_str(row.get('id'))}",
                f"Номер заказа у мерчанта: {php_str(row.get('out_trade_no')) or '-'}",
                f"Платёж на сайте: #{payment_id}" if payment_id else "Платёж на сайте: не найден",
                f"Сумма: ¥{php_str(row.get('money')) or '-'}",
                f"Тип проблемы: {php_str(row.get('problem_type')) or '-'}",
                f"Описание: {php_str(row.get('problem_description')) or '-'}",
                STATUS_LINE.get(status, f"Статус: {status}"),
                f"Время жалобы: {php_str(row.get('addtime')) or '-'}",
            ]
            await plugin.alerts.raise_alert(
                "epay.complaint",
                COMPONENT,
                "Новая жалоба покупателя",
                "\n".join(lines),
                key=f"{merchant}:{php_str(row.get('id'))}",
                details={"provider": prov.slug, "payment_id": payment_id, "complaint": row},
            )
    if errors:
        await plugin.alerts.set_status(COMPONENT, TITLE, False, "\n".join(errors), stats)
        await plugin.alerts.raise_alert(
            "epay.complaint_check_failed", COMPONENT, "Не удалось проверить жалобы", "\n".join(errors),
            key="check",
        )
    elif stats["merchants"] == 0 and stats["skipped_v1"]:
        await plugin.alerts.set_status(
            COMPONENT, TITLE, True, "Жалобы доступны только через API V2, а все каналы на V1", stats
        )
    else:
        await plugin.alerts.set_status(COMPONENT, TITLE, True, f"Проверено, новых жалоб: {stats['new']}", stats)
    return stats


__all__ = ["COMPONENT", "JOB", "check_complaints"]
