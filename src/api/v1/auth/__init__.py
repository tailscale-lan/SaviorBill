"""Сборка роутера авторизации."""

from fastapi import APIRouter, Request

from security.sec.cookies import ACCESS_COOKIE, REFRESH_COOKIE

from .claim import router as claim_router
from .local import router as local_router
from .password import router as password_router

router = APIRouter(prefix="/api/v1/auth", tags=["auth"])
router.include_router(local_router)
router.include_router(password_router)
router.include_router(claim_router)


@router.get("/jwks.json", summary="Public JWT key-ring")
async def jwks(request: Request) -> dict:
    """Публичные ключи верификации JWT (не содержат секретов)."""
    return {"keys": request.app.state.settings.jwt_public_keys()}



@router.get("/session", summary="Auth cookies present")
async def session_cookies(request: Request) -> dict[str, bool]:
    """浏览器里有没有登录 cookie，只看是否存在、不校验。

    两个 cookie 都是 httpOnly，前端读不到；未登录的访客先问这里，就不用再请求
    ``/user/me`` 和 ``/auth/refresh``、在控制台里留下两个 401。
    """
    return {"access": ACCESS_COOKIE in request.cookies, "refresh": REFRESH_COOKIE in request.cookies}


__all__ = ["router"]
