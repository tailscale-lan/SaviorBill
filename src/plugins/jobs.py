"""插件的周期性后台任务。

多个 billing 进程同时运行时也只执行一次：每个进程每 ``TICK`` 秒检查一次
任务是否到期（上次运行时间记在 Valkey），到期后抢一个短锁，抢到的进程
执行。间隔在每次检查时重新读取，后台修改设置后无需重启即可生效。
"""

from __future__ import annotations

import asyncio
import json
import logging
import time
from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from typing import TYPE_CHECKING, Any

from utils.request_context import current_trace_id_ctx, generate_trace_id

if TYPE_CHECKING:
    import valkey.asyncio as valkey

log = logging.getLogger("saviorbill.plugins.jobs")

TICK = 30
_KEY = "plugins:jobs:{}:{}"


@dataclass
class PluginJob:
    """插件任务。``name`` 形如 ``<插件 slug>.<任务名>``。"""

    name: str
    interval: Callable[[], Awaitable[float]]
    run: Callable[[], Awaitable[None]]
    lock_ttl: int = 600


class PluginJobRunner:
    def __init__(self, vk: valkey.Valkey) -> None:
        self.vk = vk
        self.jobs: dict[str, PluginJob] = {}
        self._task: asyncio.Task | None = None

    def add(self, job: PluginJob) -> None:
        self.jobs[job.name] = job

    def remove(self, name: str) -> None:
        self.jobs.pop(name, None)

    def start(self) -> None:
        if self._task is None:
            self._task = asyncio.create_task(self._loop(), name="plugin-jobs")

    async def stop(self) -> None:
        if self._task:
            self._task.cancel()
            try:
                await self._task
            except asyncio.CancelledError:
                pass
            self._task = None

    async def last_run(self, name: str) -> float | None:
        raw = await self.vk.get(_KEY.format(name, "last"))
        return float(raw) if raw is not None else None

    async def status(self, name: str) -> dict[str, Any]:
        """后台展示用：上次运行时间、结果、耗时、Trace ID 和下次运行时间（停用时为 None）。"""
        job = self.jobs[name]
        raw = await self.vk.get(_KEY.format(name, "result"))
        result = json.loads(raw) if raw else {}
        last = await self.last_run(name)
        interval = await job.interval()
        due = None
        if interval > 0:
            due = time.time() if last is None else last + interval
        return {
            "name": name,
            "last_run": last,
            "ok": result.get("ok"),
            "error": result.get("error"),
            "duration": result.get("duration"),
            "trace_id": result.get("trace_id"),
            "next_run": due,
            "running": bool(await self.vk.exists(_KEY.format(name, "lock"))),
        }

    async def run_now(self, name: str) -> bool:
        """立即执行（后台“立即运行”按钮）；返回 False 表示已在执行中。"""
        job = self.jobs.get(name)
        if job is None:
            raise KeyError(name)
        return await self._execute(job)

    async def _due(self, job: PluginJob) -> bool:
        interval = await job.interval()
        if interval <= 0:
            return False
        last = await self.last_run(job.name)
        return last is None or time.time() - last >= interval

    async def _execute(self, job: PluginJob) -> bool:
        lock = _KEY.format(job.name, "lock")
        if not await self.vk.set(lock, "1", nx=True, ex=job.lock_ttl):
            return False
        # 每次运行一个新的 Trace ID，任务日志和它触发的告警可以串起来查。
        trace_id = generate_trace_id()
        token = current_trace_id_ctx.set(trace_id)
        started = time.time()
        result: dict[str, Any] = {"ok": True, "error": None, "trace_id": trace_id}
        try:
            await job.run()
        except Exception as exc:
            result.update(ok=False, error=f"{type(exc).__name__}: {exc}"[:500])
            raise
        finally:
            current_trace_id_ctx.reset(token)
            now = time.time()
            result["duration"] = round(now - started, 3)
            await self.vk.set(_KEY.format(job.name, "last"), str(now))
            await self.vk.set(_KEY.format(job.name, "result"), json.dumps(result))
            await self.vk.delete(lock)
        return True

    async def _loop(self) -> None:
        while True:
            for job in list(self.jobs.values()):
                try:
                    if await self._due(job):
                        await self._execute(job)
                except asyncio.CancelledError:
                    raise
                except Exception:
                    # 任务自己负责写状态和告警；这里只兜住意外异常，
                    # 避免一个任务出错拖停其他任务。
                    log.exception("plugin job %s crashed", job.name)
            await asyncio.sleep(TICK)


__all__ = ["PluginJob", "PluginJobRunner"]
