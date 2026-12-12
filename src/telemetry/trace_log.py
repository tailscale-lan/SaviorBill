"""按 Trace ID 查看请求日志。

billing 的每行日志都带上 ``trace=<id>``；同一请求的日志行另外收集到
Valkey，管理员可以凭告警邮件、告警列表或响应头 ``X-Trace-Id`` 中的 ID
看到这个请求的完整经过（支付回调、开通、调用面板等）。

只保存本来就会输出的日志（INFO 及以上），每个请求最多 ``MAX_LINES``
行，保留 ``TTL`` 秒。
"""

from __future__ import annotations

import asyncio
import contextlib
import logging
import re
from typing import TYPE_CHECKING

from services.error_logger import is_sensitive_param
from utils.request_context import current_trace_id_ctx

if TYPE_CHECKING:
    import valkey.asyncio as valkey

TTL = 3 * 24 * 3600
MAX_LINES = 300
QUEUE_LIMIT = 10_000
KEY = "tracelog:{}"
TRACE_RE = re.compile(r"^[0-9a-f]{16,64}$")
FORMAT = "%(asctime)s [%(levelname)s] %(name)s trace=%(trace_id)s: %(message)s"
_SELF_LOGGER = "saviorbill.trace_log"
# 即使第三方代码把密钥打进了日志，也不能存进可查询的日志里；
# 哪些参数算密钥与错误日志的 query 脱敏同一套规则。
_PARAM = re.compile(r"([\w.-]+)=([^&\s]+)")


def _redact(line: str) -> str:
    return _PARAM.sub(lambda m: f"{m[1]}=***" if is_sensitive_param(m[1]) else m[0], line)


class TraceIdFilter(logging.Filter):
    def filter(self, record: logging.LogRecord) -> bool:
        if not hasattr(record, "trace_id"):
            record.trace_id = current_trace_id_ctx.get() or "-"
        return True


class TraceCollector(logging.Handler):
    """把带 Trace ID 的日志行异步写进 Valkey（不阻塞写日志的代码）。"""

    def __init__(self, vk: valkey.Valkey) -> None:
        super().__init__(level=logging.INFO)
        self.vk = vk
        self.loop = asyncio.get_running_loop()
        self.queue: asyncio.Queue[tuple[str, str]] = asyncio.Queue(QUEUE_LIMIT)
        self.task = self.loop.create_task(self._drain(), name="trace-log")
        self.setFormatter(logging.Formatter("%(asctime)s [%(levelname)s] %(name)s: %(message)s"))

    def emit(self, record: logging.LogRecord) -> None:
        trace = getattr(record, "trace_id", None) or current_trace_id_ctx.get()
        if not trace or trace == "-" or record.name.startswith(_SELF_LOGGER):
            return
        try:
            line = _redact(self.format(record))[:2000]
        except Exception:  # noqa: BLE001 — logging.Handler 不能抛异常
            self.handleError(record)
            return
        self.loop.call_soon_threadsafe(self._put, trace, line)

    def _put(self, trace: str, line: str) -> None:
        with contextlib.suppress(asyncio.QueueFull):
            self.queue.put_nowait((trace, line))

    async def _drain(self) -> None:
        while True:
            batch = [await self.queue.get()]
            while not self.queue.empty() and len(batch) < 200:
                batch.append(self.queue.get_nowait())
            try:
                async with self.vk.pipeline(transaction=False) as pipe:
                    for trace, line in batch:
                        key = KEY.format(trace)
                        pipe.rpush(key, line)
                        pipe.ltrim(key, -MAX_LINES, -1)
                        pipe.expire(key, TTL)
                    await pipe.execute()
            except asyncio.CancelledError:
                raise
            except Exception:  # noqa: BLE001 — Valkey 不可用时日志仍在 stdout
                logging.getLogger(_SELF_LOGGER).warning("trace log batch dropped (%d lines)", len(batch))
                await asyncio.sleep(1)

    async def aclose(self) -> None:
        self.task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await self.task


_installed: list[tuple[logging.Handler, logging.Formatter | None]] = []
_filter = TraceIdFilter()


def _handlers() -> list[logging.Handler]:
    out = list(logging.getLogger().handlers)
    for name in ("uvicorn", "uvicorn.error", "uvicorn.access"):
        out.extend(h for h in logging.getLogger(name).handlers if h not in out)
    return out


def install(vk: valkey.Valkey) -> TraceCollector:
    """给日志格式加上 Trace ID，并挂上收集器。"""
    for handler in _handlers():
        handler.addFilter(_filter)
        _installed.append((handler, handler.formatter))
        if handler in logging.getLogger("uvicorn.access").handlers:
            continue  # access 日志有自己的格式
        handler.setFormatter(logging.Formatter(FORMAT))
    collector = TraceCollector(vk)
    collector.addFilter(_filter)
    logging.getLogger().addHandler(collector)
    return collector


async def uninstall(collector: TraceCollector | None) -> None:
    for handler, formatter in _installed:
        handler.removeFilter(_filter)
        handler.setFormatter(formatter)
    _installed.clear()
    if collector is not None:
        logging.getLogger().removeHandler(collector)
        await collector.aclose()


async def read_trace(vk: valkey.Valkey, trace_id: str) -> list[str] | None:
    """返回该请求的日志行；ID 格式不对时返回 None。"""
    trace_id = trace_id.strip().lower()
    if not TRACE_RE.match(trace_id):
        return None
    lines = await vk.lrange(KEY.format(trace_id), 0, -1)
    return [ln.decode() if isinstance(ln, bytes) else ln for ln in lines]


__all__ = ["install", "read_trace", "uninstall"]
