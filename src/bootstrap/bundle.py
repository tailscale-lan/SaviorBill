"""镜像自带的插件和 Lua 脚本（``BUNDLE_FILE``，见 ``examples/bundle.json``）。

每次启动时：

* 插件目录整体替换成镜像里的版本，拉取新镜像即升级插件；
* 脚本不存在时新建；存在且当前版本仍是镜像装的（管理员没改过代码），
  代码变了就加一个新版本。管理员改过的脚本不动。脚本设置只补上还没有的
  顶层键，已有的值不覆盖；
* 预置的支付渠道和套餐只在第一次见到时创建（记在 ``bundle.seeded``），
  之后由管理员维护，删掉也不会再建。预置套餐的设置同样只补上还没有的
  顶层键。
"""

from __future__ import annotations

import hashlib
import json
import logging
import shutil
from pathlib import Path

import valkey.asyncio as valkey
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from core.config import AppConfig
from dependencies.sec import make_secbox
from lua.schemas.script import LuaScriptPatch, LuaScriptUpload
from models.payment_providers import PaymentProvidersModel
from models.service import ServiceMngr, ServiceModel
from models.system_scripts import SystemScriptsMngr
from models.system_settings import SystemSettingsModel
from schemas.manifest import script_custom_actions
from schemas.payment_provider import PayProviderCreate
from schemas.service import ServiceCreate
from services.catalog_cache import invalidate_catalog_indexes

log = logging.getLogger("saviorbill.bootstrap")

# 镜像装的版本用这条提交说明标记，借此区分管理员自己的修改。
BUNDLE_COMMIT = "Встроенная версия"


def sync_plugin(src: Path, dst: Path) -> None:
    """先复制到同级临时目录再替换，复制失败时旧版本保持原样。"""
    tmp = dst.with_name(f".{dst.name}.new")
    shutil.rmtree(tmp, ignore_errors=True)
    shutil.copytree(src, tmp, ignore=shutil.ignore_patterns("__pycache__"))
    if dst.exists():
        shutil.rmtree(dst)
    tmp.rename(dst)


def missing_settings(current: object, defaults: dict) -> dict:
    """新版本加的顶层键（设置里还没有的），已有的值一律不动。"""
    have = current if isinstance(current, dict) else {}
    return {k: v for k, v in defaults.items() if k not in have}


def with_defaults(current: object, defaults: dict) -> dict | None:
    """补上新版本加的顶层键，``manifest`` 里的键也逐个补（如新加的 view_layout）。

    已有的值一律不动；没有要补的返回 ``None``。
    """
    have = dict(current) if isinstance(current, dict) else {}
    out = {**have, **missing_settings(have, defaults)}
    manifest, extra = have.get("manifest"), defaults.get("manifest")
    if isinstance(manifest, dict) and isinstance(extra, dict):
        out["manifest"] = {**manifest, **missing_settings(manifest, extra)}
    return out if out != have else None


async def fill_settings(mngr: SystemScriptsMngr, row, defaults: dict) -> None:
    merged = with_defaults(row.settings, defaults)
    if merged is not None:
        await mngr.patch(row.id, LuaScriptPatch(settings=merged))


async def sync_script(mngr: SystemScriptsMngr, item: dict, code: str) -> str:
    """返回做了什么：created、updated、kept（管理员改过）或 unchanged。"""
    row = await mngr.by_slug(item["slug"])
    if row is None:
        await mngr.create(
            LuaScriptUpload(
                slug=item["slug"],
                name=item.get("name"),
                kind=item["kind"],
                actions=item.get("actions", []),
                code=code,
                settings=item.get("settings", {}),
                commit_message=BUNDLE_COMMIT,
            )
        )
        return "created"
    await fill_settings(mngr, row, item.get("settings", {}))
    if row.sha256 == hashlib.sha256(code.encode()).hexdigest():
        return "unchanged"
    current = await mngr.get_version(row.id, row.current_version)
    if current is None or current.commit_message != BUNDLE_COMMIT:
        return "kept"
    await mngr.patch(
        row.id,
        LuaScriptPatch(code=code, actions=item.get("actions"), commit_message=BUNDLE_COMMIT),
    )
    return "updated"


SEEDED_KEY = "bundle.seeded"


async def _seeded(session: AsyncSession) -> tuple[SystemSettingsModel, set[str]]:
    row = await session.get(SystemSettingsModel, SEEDED_KEY)
    if row is None:
        row = SystemSettingsModel(key=SEEDED_KEY, value="[]")
        session.add(row)
    return row, set(json.loads(row.value or "[]"))


async def seed_provider(session: AsyncSession, cfg: AppConfig, item: dict, script_id: int) -> None:
    extra = {
        k: v.replace("{PUBLIC_URL}", cfg.PUBLIC_URL.rstrip("/")) if isinstance(v, str) else v
        for k, v in item.get("extra", {}).items()
    }
    # 商户号和密钥要管理员填，先建成停用状态。
    body = PayProviderCreate(
        slug=item["slug"],
        title=item.get("title"),
        enabled=False,
        currency=item.get("currency", "CNY"),
        currencies=item.get("currencies", []),
        script_id=script_id,
        extra=extra,
    )
    session.add(
        PaymentProvidersModel(
            **body.model_dump(exclude={"secrets"}),
            secrets_enc=make_secbox(cfg).seal(json.dumps(body.secrets)),
        )
    )
    await session.flush()


def script_manifest(script) -> dict:
    settings = getattr(script, "settings", None)
    manifest = settings.get("manifest") if isinstance(settings, dict) else None
    return manifest if isinstance(manifest, dict) else {}


async def seed_service(session: AsyncSession, item: dict, script) -> None:
    settings = dict(item.get("settings", {}))
    actions = script_custom_actions(script.settings)
    if actions:
        settings["custom_actions"] = actions
    # 与后台编辑商品时一样，把脚本清单复制到 pricing_config：个人中心从这里读交付卡片。
    pricing_config = dict(item.get("pricing_config", {}))
    if script_manifest(script):
        pricing_config.setdefault("manifest", script_manifest(script))
    body = ServiceCreate(
        slug=item["slug"],
        name=item["name"],
        description=item.get("description"),
        currency=item.get("currency", "CNY"),
        price_type=item.get("price_type", "fixed"),
        pricing_config=pricing_config,
        delivery="lua",
        lua_script_id=script.id,
        settings=settings,
    )
    await ServiceMngr(session).create(body.model_dump())


async def fill_service_settings(session: AsyncSession, item: dict, manifest: dict | None = None) -> bool:
    """给已有的预置套餐补上新版本加的设置键和脚本清单里的新键，返回是否改动。"""
    svc = await session.scalar(select(ServiceModel).where(ServiceModel.slug == item["slug"]))
    if svc is None:
        return False
    changed = False
    missing = missing_settings(svc.settings, item.get("settings", {}))
    if missing:
        svc.settings = {**(svc.settings if isinstance(svc.settings, dict) else {}), **missing}
        log.info("bundled service %s: added settings %s", item["slug"], ", ".join(sorted(missing)))
        changed = True
    if manifest:
        pricing = svc.pricing_config if isinstance(svc.pricing_config, dict) else {}
        merged = with_defaults(pricing, {"manifest": manifest})
        if merged is not None:
            svc.pricing_config = merged
            log.info("bundled service %s: manifest updated from the script", item["slug"])
            changed = True
    return changed


async def _seed(session: AsyncSession, cfg: AppConfig, spec: dict, scripts: SystemScriptsMngr) -> bool:
    """返回套餐是否有改动（需要清目录缓存）。"""
    row, done = await _seeded(session)
    new_service = False
    for kind, items in (("provider", spec.get("providers", [])), ("service", spec.get("services", []))):
        for item in items:
            mark = f"{kind}:{item['slug']}"
            script = await scripts.by_slug(item["script"])
            if mark in done:
                if kind == "service" and await fill_service_settings(session, item, script_manifest(script)):
                    new_service = True
                continue
            if kind == "provider":
                exists = await session.scalar(
                    select(PaymentProvidersModel.id).where(PaymentProvidersModel.slug == item["slug"])
                )
                if exists is None:
                    await seed_provider(session, cfg, item, script.id)
            else:
                exists = await session.scalar(select(ServiceModel.id).where(ServiceModel.slug == item["slug"]))
                if exists is None:
                    await seed_service(session, item, script)
                    new_service = True
            done.add(mark)
            log.info("bundled %s %s %s", kind, item["slug"], "kept" if exists else "created")
    row.value = json.dumps(sorted(done))
    return new_service


async def install_bundle(
    cfg: AppConfig, sessionmaker: async_sessionmaker[AsyncSession], vk: valkey.Valkey
) -> None:
    if not cfg.BUNDLE_FILE:
        return
    path = Path(cfg.BUNDLE_FILE)
    spec = json.loads(path.read_text(encoding="utf-8"))
    root = path.parent

    cfg.plugins_dir.mkdir(parents=True, exist_ok=True)
    for slug in spec.get("plugins", []):
        sync_plugin(root / "plugins" / slug, cfg.plugins_dir / slug)
        log.info("bundled plugin %s installed", slug)

    async with sessionmaker() as session:
        mngr = SystemScriptsMngr(session, cfg.LUA_SCRIPTS_DIR)
        for item in spec.get("scripts", []):
            code = (root / item["file"]).read_text(encoding="utf-8")
            outcome = await sync_script(mngr, item, code)
            if outcome == "kept":
                log.warning(
                    "bundled script %s not updated: its current version was edited in the admin UI",
                    item["slug"],
                )
            else:
                log.info("bundled script %s: %s", item["slug"], outcome)
        new_service = await _seed(session, cfg, spec, mngr)
        await session.commit()
    if new_service:
        await invalidate_catalog_indexes(vk)


__all__ = [
    "BUNDLE_COMMIT",
    "fill_service_settings",
    "fill_settings",
    "install_bundle",
    "missing_settings",
    "script_manifest",
    "seed_provider",
    "seed_service",
    "sync_plugin",
    "sync_script",
    "with_defaults",
]
