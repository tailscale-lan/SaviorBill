"""API 系统：插件后台任务和按 Trace ID 查请求日志。"""

from __future__ import annotations

from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Request, status

from dependencies.rbac import require_any_perm, require_perm
from telemetry.trace_log import read_trace

router = APIRouter()


@router.get(
    "/jobs",
    dependencies=[Depends(require_any_perm("system.jobs.read", "system.jobs.manage"))],
    summary="Plugin jobs and their last run",
)
async def list_jobs(request: Request) -> list[dict[str, Any]]:
    runner = request.app.state.plugin_mngr.jobs
    return [{"name": name, "last_run": await runner.last_run(name)} for name in sorted(runner.jobs)]


@router.post(
    "/jobs/{name}/run",
    dependencies=[Depends(require_perm("system.jobs.manage"))],
    summary="Run a plugin job now",
)
async def run_job(name: str, request: Request) -> dict[str, Any]:
    try:
        started = await request.app.state.plugin_mngr.jobs.run_now(name)
    except KeyError:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "job not found") from None
    if not started:
        raise HTTPException(status.HTTP_409_CONFLICT, "job is already running")
    return {"ok": True}


@router.get(
    "/traces/{trace_id}",
    dependencies=[Depends(require_any_perm("system.jobs.read", "system.errors.read"))],
    summary="Log lines of one request by trace id",
)
async def get_trace(trace_id: str, request: Request) -> dict[str, Any]:
    lines = await read_trace(request.app.state.valkey, trace_id)
    if lines is None:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "invalid trace id")
    return {"trace_id": trace_id.strip().lower(), "lines": lines}


__all__ = ["router"]
