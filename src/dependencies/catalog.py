"""DI для каталога: услуги, каталоги и Lua-скрипты."""

from __future__ import annotations

from fastapi import Depends, HTTPException, Request, status
from sqlalchemy.ext.asyncio import AsyncSession

from dependencies.auth import get_current_acc_optional
from dependencies.db import get_db_session
from dependencies.sec import get_secbox, make_secbox
from dependencies.settings import SystemSettingsMngr, get_settings_reader
from models.service import ServiceMngr
from models.service_attachment import ServiceAttachmentMngr
from models.service_catalogs import ServiceCatalogsMngr
from models.service_keys import ServiceKeysMngr
from models.system_scripts import SystemScriptsMngr
from models.user import UserModel
from core.config import AppConfig
from security.sec.box import SecBox
from utils.storage import StorageSvc


def _scripts_dir(request: Request) -> str:
    cfg: AppConfig = request.app.state.settings
    return cfg.LUA_SCRIPTS_DIR


async def get_service_mngr(session: AsyncSession = Depends(get_db_session)) -> ServiceMngr:
    return ServiceMngr(session)


async def get_attachment_mngr(
    session: AsyncSession = Depends(get_db_session),
) -> ServiceAttachmentMngr:
    return ServiceAttachmentMngr(session)


async def get_catalog_mngr(
    session: AsyncSession = Depends(get_db_session),
) -> ServiceCatalogsMngr:
    return ServiceCatalogsMngr(session)


async def get_servicekeys_mngr(
    session: AsyncSession = Depends(get_db_session),
    box: SecBox = Depends(get_secbox),
) -> ServiceKeysMngr:
    return ServiceKeysMngr(session, box)


async def get_script_mngr(
    request: Request, session: AsyncSession = Depends(get_db_session)
) -> SystemScriptsMngr:
    return SystemScriptsMngr(session, _scripts_dir(request))


async def get_storage(request: Request) -> StorageSvc:
    return StorageSvc(request.app.state.settings)


async def require_catalog_access(
    acc: UserModel | None = Depends(get_current_acc_optional),
    settings: SystemSettingsMngr = Depends(get_settings_reader),
) -> None:
    """关闭游客浏览后，未登录的请求在读目录之前就被拒绝，外面看不到商店内容。"""
    if acc is None and not await settings.get_bool("shop.catalog.guest_access", False):
        raise HTTPException(status.HTTP_401_UNAUTHORIZED, "authentication required")


__all__ = [
    "ServiceMngr",
    "ServiceAttachmentMngr",
    "ServiceCatalogsMngr",
    "ServiceKeysMngr",
    "SystemScriptsMngr",
    "get_service_mngr",
    "get_attachment_mngr",
    "get_catalog_mngr",
    "get_servicekeys_mngr",
    "get_script_mngr",
    "get_storage",
    "require_catalog_access",
]
