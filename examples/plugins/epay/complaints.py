"""定期检查易支付的买家投诉（V2 接口 ``/api/complain/list``）。

多个渠道（支付宝、微信）通常属于同一个商户：投诉按“网关 + pid”去重，
避免一条投诉记录两次。新投诉写入插件表并记入日志，关联到本站的支付记录。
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

from .protocol import EpayError, EpayUnsupported, EpayV2Client, php_str

if TYPE_CHECKING:
    from .plugin import EpayPlugin

log = logging.getLogger("saviorbill.plugins.epay")

JOB = "complaints"
LOOKBACK_DAYS = 30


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
    """查询所有易支付 V2 商户，返回各项计数。"""
    providers = await _epay_providers(plugin)
    begin = (utc_now() + timedelta(hours=8) - timedelta(days=LOOKBACK_DAYS)).strftime("%Y-%m-%d")
    seen: set[str] = set()
    stats = {"merchants": 0, "complaints": 0, "new": 0, "skipped_v1": 0, "unsupported": 0, "errors": 0}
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
        except EpayUnsupported as exc:
            # 网关本来就没有投诉接口，不算故障，每次检查只记一条说明。
            stats["unsupported"] += 1
            log.info("epay complaint check skipped for %s: %s", prov.slug, exc)
            continue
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
            log.warning(
                "epay new complaint: provider=%s complaint=%s out_trade_no=%s payment=%s amount=%s "
                "type=%s status=%s time=%s description=%s",
                prov.slug,
                php_str(row.get("id")),
                php_str(row.get("out_trade_no")) or "-",
                payment_id or "-",
                php_str(row.get("money")) or "-",
                php_str(row.get("problem_type")) or "-",
                php_str(row.get("status")) or "0",
                php_str(row.get("addtime")) or "-",
                php_str(row.get("problem_description")) or "-",
            )
    if errors:
        log.error("epay complaint check failed:\n%s", "\n".join(errors))
    log.info("epay complaint check: %s", stats)
    return stats


__all__ = ["JOB", "check_complaints"]
