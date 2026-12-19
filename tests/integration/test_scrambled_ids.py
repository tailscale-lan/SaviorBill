"""订单、支付和操作记录的编号打乱（迁移 0016）：一一对应、在范围内、看不出先后。"""

from __future__ import annotations

import asyncio
import os

import asyncpg
import pytest

DB_DSN = "postgresql://{}:{}@{}:{}/{}".format(
    os.getenv("DB_USER", "saviorbill"),
    os.getenv("DB_PASS", "test123"),
    os.getenv("DB_HOST", "localhost"),
    os.getenv("DB_PORT", "5432"),
    os.getenv("DB_NAME", "saviorbill"),
)

pytestmark = pytest.mark.integration


def fetch(query: str, *args):
    async def run():
        conn = await asyncpg.connect(DB_DSN)
        try:
            return await conn.fetch(query, *args)
        finally:
            await conn.close()

    return asyncio.run(run())


@pytest.mark.parametrize("bits", [31, 48])
def test_scramble_is_a_permutation_within_range(bits):
    rows = fetch("SELECT scramble_id(g, $1) AS v FROM generate_series(1, 20000) g", bits)
    values = [r["v"] for r in rows]
    assert len(set(values)) == len(values)
    assert all(1 <= v < 2**bits for v in values)
    # 相邻计数值的结果没有递增关系。
    assert sum(b > a for a, b in zip(values, values[1:])) < len(values) * 0.6


def test_tables_use_scrambled_defaults():
    rows = fetch(
        "SELECT table_name, column_default FROM information_schema.columns "
        "WHERE column_name = 'id' AND table_name IN ('user_services', 'payments', 'operations')"
    )
    assert {r["table_name"]: "next_scrambled_id" in r["column_default"] for r in rows} == {
        "user_services": True,
        "payments": True,
        "operations": True,
    }
