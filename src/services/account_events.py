"""Account-scoped realtime events over Valkey Pub/Sub for the SSE stream."""

from __future__ import annotations

import json
import time
import uuid
from typing import Any

import valkey.asyncio as valkey

from utils.degrade import VALKEY_ERRORS, note_degraded

ACCOUNT_EVENT_PREFIX = "sse:account:"


def account_event_channel(account_id: int) -> str:
    return f"{ACCOUNT_EVENT_PREFIX}{int(account_id)}"


async def publish_account_event(
    vk: valkey.Valkey,
    account_id: int,
    event: str,
    data: dict[str, Any],
    *,
    event_id: str | None = None,
) -> bool:
    """Publish a best-effort account event; DB state remains the source of truth."""
    payload = {
        "id": event_id or uuid.uuid4().hex,
        "event": event,
        "data": data,
        "ts": time.time(),
    }
    raw = json.dumps(payload, ensure_ascii=False, separators=(",", ":"))
    try:
        await vk.publish(account_event_channel(account_id), raw)
        return True
    except VALKEY_ERRORS as exc:
        # Realtime is an accelerator; polling must still converge after a miss.
        note_degraded("account_events", exc)
        return False


async def publish_order_updated(
    vk: valkey.Valkey,
    account_id: int,
    order_id: int,
    service_id: int,
    status: str,
) -> bool:
    return await publish_account_event(
        vk,
        account_id,
        "order.updated",
        {
            "order_id": int(order_id),
            "service_id": int(service_id),
            "status": str(status),
        },
    )


async def publish_payment_updated(
    vk: valkey.Valkey, payment: Any, *, operation_id: int | None = None
) -> bool:
    """账单状态或支付链接变了时通知前台：回调、后台操作、主动查单和用户取消共用。

    ``operation_id`` 不传时取发放操作（``private_data.fulfill_operation_id``）。
    """
    if payment.account_id is None:
        return False
    if operation_id is None:
        operation_id = (payment.private_data or {}).get("fulfill_operation_id")
    return await publish_account_event(
        vk,
        int(payment.account_id),
        "payment.updated",
        {
            "payment_id": int(payment.id),
            "status": str(payment.status),
            "target": str(payment.target),
            "user_svc_id": payment.user_svc_id,
            "payment_url": payment.payment_url,
            "operation_id": operation_id,
        },
    )


__all__ = [
    "ACCOUNT_EVENT_PREFIX",
    "account_event_channel",
    "publish_account_event",
    "publish_order_updated",
    "publish_payment_updated",
]
