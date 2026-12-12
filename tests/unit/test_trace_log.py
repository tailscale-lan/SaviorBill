import asyncio
import logging

import pytest

from telemetry import trace_log as tracelog
from utils.request_context import current_trace_id_ctx

pytestmark = pytest.mark.unit


class FakePipe:
    def __init__(self, store):
        self.store = store
        self.ops = []

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    def rpush(self, key, line):
        self.ops.append((key, line))

    def ltrim(self, *a):
        pass

    def expire(self, *a):
        pass

    async def execute(self):
        for key, line in self.ops:
            self.store.setdefault(key, []).append(line)


class FakeValkey:
    def __init__(self):
        self.store = {}

    def pipeline(self, transaction=False):
        return FakePipe(self.store)

    async def lrange(self, key, start, end):
        return list(self.store.get(key, []))


async def test_lines_are_grouped_by_trace_and_redacted():
    vk = FakeValkey()
    collector = tracelog.install(vk)
    logger = logging.getLogger("saviorbill.test.trace")
    logger.setLevel(logging.INFO)
    trace = "a" * 32
    token = current_trace_id_ctx.set(trace)
    try:
        logger.info("epay notify sign=abc123 hash=h1 api_token=t1 money=39.90")
        logger.debug("debug lines are not kept")
    finally:
        current_trace_id_ctx.reset(token)
    logger.info("no trace here")
    await asyncio.sleep(0.05)
    lines = await tracelog.read_trace(vk, trace.upper())
    await tracelog.uninstall(collector)
    assert len(lines) == 1
    assert "sign=***" in lines[0] and "abc123" not in lines[0]
    assert "hash=***" in lines[0] and "api_token=***" in lines[0] and "money=39.90" in lines[0]
    assert await tracelog.read_trace(vk, "../etc") is None
