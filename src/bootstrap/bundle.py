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
import os
import re
import shutil
import uuid
from pathlib import Path

import valkey.asyncio as valkey
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker

from bootstrap.init import _RELEASE_LOCK_SCRIPT
from core.config import AppConfig
from dependencies.sec import make_secbox
from lua.schemas.script import LuaScriptPatch, LuaScriptUpload
from models.payment_providers import PaymentProvidersModel
from models.service import ServiceMngr, ServiceModel
from models.system_scripts import SystemScriptsMngr
from models.system_settings import SystemSettingsModel
from schemas.manifest import script_custom_actions, script_missing_settings
from schemas.payment_provider import PayProviderCreate
from schemas.service import ServiceCreate
from services.catalog_cache import invalidate_catalog_cache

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


def _blank(value: object) -> bool:
    return value is None or (isinstance(value, str) and not value.strip())


_ENV_REF = re.compile(r"^\$\{([A-Z][A-Z0-9_]*)\}$")


def resolve_env(settings: dict) -> dict:
    """顶层字符串值写成 ``${NAME}`` 时取环境变量 NAME，没设置时为空字符串。

    部署时可以直接在 .env 里填脚本设置（如面板地址和令牌），不填就留空等管理员在后台填写。
    """
    out = {}
    for key, value in settings.items():
        m = _ENV_REF.match(value) if isinstance(value, str) else None
        out[key] = os.environ.get(m[1], "").strip() if m else value
    return out


def env_settings(settings: dict) -> dict:
    """写成 ``${NAME}`` 且环境变量有值的顶层设置。"""
    resolved = resolve_env(settings)
    return {k: v for k, v in resolved.items() if v != settings[k] and not _blank(v)}


def with_defaults(current: object, defaults: dict) -> dict | None:
    """补上新版本加的顶层键，``manifest`` 里的键也逐个补（如新加的 view_layout）。

    已有的值一律不动；没有要补的返回 ``None``。
    """
    have = dict(current) if isinstance(current, dict) else {}
    # 环境变量给的值只填进还空着的设置：后台已经填了的以后台为准。
    from_env = {k: v for k, v in env_settings(defaults).items() if _blank(have.get(k))}
    out = {**have, **missing_settings(have, resolve_env(defaults)), **from_env}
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
                settings=resolve_env(item.get("settings", {})),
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
# 多个 billing 副本同时启动时，脚本同步和预置数据只由拿到锁的一个副本写入。
BUNDLE_LOCK = "system:bundle:lock"
BUNDLE_LOCK_TTL = 120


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
    body = ServiceCreate(
        slug=item["slug"],
        name=item["name"],
        description=item.get("description"),
        translations=item.get("translations", {}),
        currency=item.get("currency", "CNY"),
        price_type=item.get("price_type", "fixed"),
        pricing_config=item.get("pricing_config", {}),
        delivery="lua",
        lua_script_id=script.id,
        settings=settings,
        # 脚本缺必填设置（如面板地址）时先建成停用，管理员配好脚本后再启用，免得用户买到开不通的套餐。
        is_active=not script_missing_settings(script.settings),
    )
    await ServiceMngr(session).create(body.model_dump())


async def fill_service_settings(session: AsyncSession, item: dict, manifest: dict | None = None) -> bool:
    """给已有的预置套餐补上新版本加的设置键，并刷新脚本清单快照，返回是否改动。

    清单快照（``settings.manifest``）是 ``ServiceMngr`` 保存商品时从脚本复制的；
    镜像升级脚本后这里跟着换成新清单，个人中心和下单表单才能看到新加的卡片和字段。
    """
    svc = await session.scalar(select(ServiceModel).where(ServiceModel.slug == item["slug"]))
    if svc is None:
        return False
    changed = False
    missing = missing_settings(svc.settings, item.get("settings", {}))
    if missing:
        svc.settings = {**(svc.settings if isinstance(svc.settings, dict) else {}), **missing}
        log.info("bundled service %s: added settings %s", item["slug"], ", ".join(sorted(missing)))
        changed = True
    settings = svc.settings if isinstance(svc.settings, dict) else {}
    if manifest and settings.get("manifest") != manifest:
        svc.settings = {**settings, "manifest": manifest}
        log.info("bundled service %s: manifest updated from the script", item["slug"])
        changed = True
    return changed


async def _seed(session: AsyncSession, cfg: AppConfig, spec: dict, scripts: SystemScriptsMngr) -> bool:
    """返回套餐是否有改动（需要清目录缓存）。"""
    row, done = await _seeded(session)
    # 套餐只在首次部署时预置：已部署的实例升级后不会多出清单里新加的套餐。
    first_deploy = not any(mark.startswith("service:") for mark in done)
    services_changed = False
    for kind, items in (("provider", spec.get("providers", [])), ("service", spec.get("services", []))):
        for item in items:
            mark = f"{kind}:{item['slug']}"
            script = await scripts.by_slug(item["script"])
            if mark in done:
                if kind == "service" and await fill_service_settings(session, item, script_manifest(script)):
                    services_changed = True
                continue
            if kind == "provider":
                exists = await session.scalar(
                    select(PaymentProvidersModel.id).where(PaymentProvidersModel.slug == item["slug"])
                )
                if exists is None:
                    await seed_provider(session, cfg, item, script.id)
            elif not first_deploy:
                done.add(mark)
                log.info("bundled service %s skipped: not a first deploy", item["slug"])
                if await fill_service_settings(session, item, script_manifest(script)):
                    services_changed = True
                continue
            else:
                exists = await session.scalar(select(ServiceModel.id).where(ServiceModel.slug == item["slug"]))
                if exists is None:
                    await seed_service(session, item, script)
                    services_changed = True
            done.add(mark)
            log.info("bundled %s %s %s", kind, item["slug"], "kept" if exists else "created")
    row.value = json.dumps(sorted(done))
    return services_changed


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

    token = uuid.uuid4().hex
    if not await vk.set(BUNDLE_LOCK, token, nx=True, ex=BUNDLE_LOCK_TTL):
        log.info("bundled scripts and presets are being installed by another instance, skipped")
        return
    try:
        services_changed = await _install_scripts_and_presets(cfg, sessionmaker, spec, root)
    finally:
        await vk.eval(_RELEASE_LOCK_SCRIPT, 1, BUNDLE_LOCK, token)
    if services_changed:
        # 套餐新建或设置、清单快照有变化：目录里缓存的商品也要换掉，只清 ID 列表不够。
        await invalidate_catalog_cache(vk)


async def _install_scripts_and_presets(
    cfg: AppConfig, sessionmaker: async_sessionmaker[AsyncSession], spec: dict, root: Path
) -> bool:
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
        services_changed = await _seed(session, cfg, spec, mngr)
        await session.commit()
    return services_changed


__all__ = [
    "BUNDLE_COMMIT",
    "env_settings",
    "fill_service_settings",
    "fill_settings",
    "install_bundle",
    "missing_settings",
    "resolve_env",
    "script_manifest",
    "seed_provider",
    "seed_service",
    "sync_plugin",
    "sync_script",
    "with_defaults",
]
