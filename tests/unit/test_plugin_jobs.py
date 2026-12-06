import pytest

from plugins.jobs import PluginJob, PluginJobRunner

pytestmark = pytest.mark.unit


class FakeValkey:
    def __init__(self) -> None:
        self.store: dict[str, str] = {}

    async def get(self, key: str) -> str | None:
        return self.store.get(key)

    async def set(self, key: str, value: str, nx: bool = False, ex: int | None = None) -> bool:
        if nx and key in self.store:
            return False
        self.store[key] = value
        return True

    async def delete(self, key: str) -> int:
        return 1 if self.store.pop(key, None) is not None else 0

    async def exists(self, key: str) -> int:
        return int(key in self.store)


def runner_with(run, interval: float = 60.0) -> PluginJobRunner:
    async def every() -> float:
        return interval

    runner = PluginJobRunner(FakeValkey())
    runner.add(PluginJob("demo.sync", every, run))
    return runner


async def test_status_records_success_and_next_run():
    async def run() -> None:
        return None

    runner = runner_with(run)
    before = await runner.status("demo.sync")
    assert before["last_run"] is None and before["ok"] is None and before["next_run"] is not None

    assert await runner.run_now("demo.sync") is True
    st = await runner.status("demo.sync")
    assert st["ok"] is True and st["error"] is None and st["trace_id"]
    assert st["next_run"] == pytest.approx(st["last_run"] + 60.0)
    assert st["duration"] >= 0 and st["running"] is False


async def test_status_records_failure_and_reraises():
    async def run() -> None:
        raise RuntimeError("panel down")

    runner = runner_with(run, interval=0)
    with pytest.raises(RuntimeError):
        await runner.run_now("demo.sync")
    st = await runner.status("demo.sync")
    assert st["ok"] is False and st["error"] == "RuntimeError: panel down"
    # 间隔为 0 表示停用，没有下次运行时间；锁已释放。
    assert st["next_run"] is None and st["running"] is False
