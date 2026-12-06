"""主密钥：检查与轮换（在 billing 容器内运行）。

    python keyctl.py check
    python keyctl.py rotate --yes     # 生成新密钥并重新加密
    python keyctl.py drop-old --yes   # 重启 billing 后：移除旧密钥

轮换：新密钥放到列表最前面（旧密钥只用于解密），所有加密数据——设置、
支付渠道、OAuth、密钥池、2FA 密钥、插件数据——用新密钥重新加密。重启
billing 后，``drop-old`` 会把这段时间里用旧密钥写入的数据再加密一遍，确认
只用新密钥就能解开全部数据后，才移除旧密钥。
"""

from __future__ import annotations

import argparse
import asyncio
import json
import sys

from sqlalchemy import text

from bootstrap.integrity_check import check_integrity
from core.config import AppConfig
from dependencies.db import create_db_engine, create_db_sessionmaker
from plugins.manager import PluginManifestSchema
from security.sec.box import SecBox, _parse_keys
from security.sec.rotate import encrypted_columns, reencrypt_all, register_encrypted_column
from security.sec.secrets import build_secret_store
from security.sec.secrets.base import SecretName
from security.sec.secrets.resolve import resolve_secrets


def register_plugin_columns(cfg: AppConfig) -> None:
    """登记已安装插件在 manifest 里声明的加密列（与加载插件时相同）。"""
    if not cfg.plugins_dir.is_dir():
        return
    for path in sorted(cfg.plugins_dir.glob("*/manifest.json")):
        manifest = PluginManifestSchema.model_validate(json.loads(path.read_text(encoding="utf-8")))
        for col in manifest.encrypted_columns:
            register_encrypted_column(f"plugin_{manifest.slug}.{col.table}", col.pk, col.column)


def fail(msg: str) -> None:
    print(f"错误：{msg}", file=sys.stderr)
    sys.exit(1)


def load_key(cfg: AppConfig) -> tuple[object, str]:
    store = build_secret_store(cfg)
    key = store.get(SecretName.SECRETS_KEY) or cfg.SECRETS_KEY
    if not key:
        # 这里不生成新密钥：正常启动才会生成，而本工具正是用来排查密钥问题的。
        fail("找不到主密钥（默认 data-private/secret.key）。请从备份恢复后再运行。")
    return store, key


async def unreadable(session, box: SecBox) -> list[str]:
    """完整检查：每一条加密数据都能用 ``box`` 解开。"""
    bad = []
    rows = await session.execute(text("SELECT key, value FROM settings WHERE is_secret AND value LIKE 'enc:%'"))
    for key, value in rows.all():
        try:
            box.open(value)
        except RuntimeError:
            bad.append(f"settings[{key}]")
    for table, pk, column in encrypted_columns():
        rows = await session.execute(
            text(f"SELECT {pk}, {column} FROM {table} WHERE {column} LIKE 'enc:%'")  # noqa: S608
        )
        for key, value in rows.all():
            try:
                box.open(value)
            except RuntimeError:
                bad.append(f"{table}.{column}[{key}]")
    return bad


def next_version(raw: str) -> str:
    versions = []
    for part in raw.split(","):
        label, sep, _ = part.strip().rpartition(":")
        if sep and label.startswith("v") and label[1:].isdigit():
            versions.append(int(label[1:]))
    return f"v{max(versions, default=1) + 1}"


async def main(argv: list[str]) -> None:
    parser = argparse.ArgumentParser(prog="keyctl", description="主密钥检查与轮换")
    sub = parser.add_subparsers(dest="cmd", required=True)
    sub.add_parser("check")
    for name in ("rotate", "drop-old"):
        sub.add_parser(name).add_argument("--yes", action="store_true", required=True)
    args = parser.parse_args(argv)

    cfg = AppConfig()
    store, raw = load_key(cfg)
    resolve_secrets(cfg)
    register_plugin_columns(cfg)
    engine = create_db_engine(cfg.db_url, pool_size=2, max_overflow=0)
    sm = create_db_sessionmaker(engine)
    try:
        async with sm() as session:
            box = SecBox(raw)
            if args.cmd == "check":
                bad = await unreadable(session, box)
                if bad:
                    fail("以下加密数据无法用当前主密钥解开：" + "，".join(bad[:30]))
                if not await check_integrity(session, box):
                    fail("主密钥校验失败")
                await session.commit()
                print(f"主密钥正常：共 {len(_parse_keys(raw))} 把密钥，全部加密数据可读。")
                return

            if args.cmd == "rotate":
                if await unreadable(session, box):
                    fail("当前已有无法解密的数据，请先运行 check 排查，再轮换。")
                new_raw = f"{next_version(raw)}:{SecBox.new_key()},{raw}"
                store.put(SecretName.SECRETS_KEY, new_raw)
                counts = await reencrypt_all(session, SecBox(new_raw))
                print("已生成新主密钥并重新加密：", counts)
                print("下一步：重启 billing 容器，确认运行正常后执行 keyctl.py drop-old --yes。")
                return

            keys = _parse_keys(raw)
            if len(keys) < 2:
                print("只有一把主密钥，无需清理。")
                return
            full = SecBox(raw)
            counts = await reencrypt_all(session, full)
            newest = SecBox(raw.split(",")[0])
            bad = await unreadable(session, newest)
            if bad:
                fail("仍有数据只能用旧密钥解开，已停止：" + "，".join(bad[:30]))
            store.put(SecretName.SECRETS_KEY, raw.split(",")[0].strip())
            print("已移除旧密钥：", counts)
            print("请重启 billing 容器。")
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main(sys.argv[1:]))
