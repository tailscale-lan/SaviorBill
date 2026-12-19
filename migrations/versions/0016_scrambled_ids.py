"""Scrambled ids for orders, payments and operations.

客户能看到订单、支付和操作记录的编号。依次递增的编号会暴露业务量（两次下单的编号相减就是
期间的订单数），所以新记录的编号改为“计数器 + 可逆打乱”：计数器仍由原来的序列提供，
多实例并发安全；打乱是带随机轮密钥的 Feistel 置换，一一对应、不会重号，看不出先后。

* 轮密钥在执行迁移时随机生成，写在函数体里，随数据库一起备份和恢复，没有额外的密钥文件；
  每套系统各不相同。这只是打乱，不是加密：不能代替归属和权限检查。
* 订单、支付在 int4 范围内（1 … 2^31-1），操作记录是 BigInteger，用 48 位（JS 和 Lua
  都能精确表示）。超出 Feistel 宽度的结果继续置换直到落回范围（cycle walking）。
* 已有记录保持原编号；新编号撞上已有编号时取下一个计数值。
* 编号不再代表先后顺序，“最新”一律按 created_at 排序，为此补了按时间的索引。
"""

import secrets

from alembic import op

revision = "0016_scrambled_ids"
down_revision = "0015_localization"
branch_labels = None
depends_on = None

ROUNDS = 4

# (表, 序列, 编号位数)
TABLES = (
    ("user_services", "user_services_id_seq", 31),
    ("payments", "payments_id_seq", 31),
    ("operations", "operations_id_seq", 48),
)

INDEXES = (
    ("ix_user_services_account_created", "user_services", "account_id, created_at"),
    ("ix_user_services_created", "user_services", "created_at"),
    ("ix_payments_account_created", "payments", "account_id, created_at"),
    ("ix_payments_created", "payments", "created_at"),
    ("ix_operations_created", "operations", "created_at"),
)


def _scramble_sql(keys: list[int]) -> str:
    rounds = "\n".join(
        f"""        f := (r # {k}) & half_mask;
        f := (f * 1103515245 + 12345) & half_mask;
        f := f # (f >> (half / 2));
        f := (f * 2654435761) & half_mask;
        t := r;
        r := l # f;
        l := t;"""
        for k in keys
    )
    return f"""
CREATE OR REPLACE FUNCTION scramble_id(n bigint, bits int) RETURNS bigint
LANGUAGE plpgsql IMMUTABLE STRICT AS $$
DECLARE
    half int := (bits + 1) / 2;
    half_mask bigint := (1::bigint << half) - 1;
    max_id bigint := (1::bigint << bits) - 1;
    v bigint := n;
    l bigint;
    r bigint;
    f bigint;
    t bigint;
BEGIN
    IF n < 1 OR n > max_id THEN
        RAISE EXCEPTION 'scramble_id: % is out of range for % bits', n, bits;
    END IF;
    LOOP
        l := v >> half;
        r := v & half_mask;
{rounds}
        v := (l << half) | r;
        EXIT WHEN v BETWEEN 1 AND max_id;
    END LOOP;
    RETURN v;
END
$$;
"""


NEXT_ID_SQL = """
CREATE OR REPLACE FUNCTION next_scrambled_id(seq regclass, tbl regclass, bits int) RETURNS bigint
LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    v bigint;
    taken boolean;
BEGIN
    LOOP
        v := scramble_id(nextval(seq), bits);
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE id = $1)', tbl) INTO taken USING v;
        EXIT WHEN NOT taken;
    END LOOP;
    RETURN v;
END
$$;
"""


def upgrade() -> None:
    # 两个半区各 16 位（int4）或 24 位（操作记录），轮密钥取 24 位以内的随机数，按位与后适用于两者。
    keys = [secrets.randbits(24) for _ in range(ROUNDS)]
    op.execute(_scramble_sql(keys))
    op.execute(NEXT_ID_SQL)
    for table, seq, bits in TABLES:
        op.execute(
            f"ALTER TABLE {table} ALTER COLUMN id "
            f"SET DEFAULT next_scrambled_id('{seq}'::regclass, '{table}'::regclass, {bits})"
        )
    for name, table, cols in INDEXES:
        op.execute(f"CREATE INDEX IF NOT EXISTS {name} ON {table} ({cols})")


def downgrade() -> None:
    for name, _table, _cols in INDEXES:
        op.execute(f"DROP INDEX IF EXISTS {name}")
    for table, seq, _bits in TABLES:
        op.execute(f"ALTER TABLE {table} ALTER COLUMN id SET DEFAULT nextval('{seq}'::regclass)")
    op.execute("DROP FUNCTION IF EXISTS next_scrambled_id(regclass, regclass, int)")
    op.execute("DROP FUNCTION IF EXISTS scramble_id(bigint, int)")
