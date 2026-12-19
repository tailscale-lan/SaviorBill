"""已购服务的备注：用户只能改自己的备注，内部备注只在后台可见。"""

from __future__ import annotations

import pytest
from sqlalchemy import text

pytestmark = [pytest.mark.integration, pytest.mark.asyncio]


async def _user(http, new_user):
    login, pwd, tokens = await new_user()
    return login, pwd, {"Authorization": f"Bearer {tokens['access_token']}"}


async def _buy_key_service(http, seed, engine, login, hdr) -> int:
    sid = await seed.key_service(price="1.00", keys=1)
    async with engine.begin() as c:
        await c.execute(text("UPDATE accounts SET balance=10 WHERE login=:l"), {"l": login})
    r = await http.post("/api/v1/user/services/create", json={"service_id": sid}, headers=hdr)
    assert r.status_code in (200, 201), r.text
    return r.json()["id"]


async def test_user_note_and_admin_note(http, new_user, seed, engine):
    login, _pwd, hdr = await _user(http, new_user)
    usvc_id = await _buy_key_service(http, seed, engine, login, hdr)

    r = await http.patch(
        f"/api/v1/user/services/{usvc_id}/note", json={"note": "  爸妈的手机  "}, headers=hdr
    )
    assert r.status_code == 200, r.text
    assert r.json()["note"] == "爸妈的手机"
    assert "admin_note" not in r.json()

    r = await http.patch(
        f"/api/v1/user/services/{usvc_id}/note", json={"note": "x" * 61}, headers=hdr
    )
    assert r.status_code == 422

    r = await http.get("/api/v1/user/services", params={"q": "爸妈"}, headers=hdr)
    assert [item["id"] for item in r.json()["items"]] == [usvc_id]

    other_login, other_pwd, other_hdr = await _user(http, new_user)
    r = await http.patch(
        f"/api/v1/user/services/{usvc_id}/note", json={"note": "抢"}, headers=other_hdr
    )
    assert r.status_code == 404

    r = await http.patch(
        f"/api/v1/admin/orders/{usvc_id}/admin-note", json={"admin_note": "补偿 3 天"}, headers=hdr
    )
    assert r.status_code == 403

    await seed.make_admin(other_login)
    r = await http.post("/api/v1/auth/login", json={"login": other_login, "password": other_pwd})
    other_hdr = {"Authorization": f"Bearer {r.json()['access_token']}"}
    r = await http.patch(
        f"/api/v1/admin/orders/{usvc_id}/admin-note",
        json={"admin_note": "补偿 3 天"},
        headers=other_hdr,
    )
    assert r.status_code == 200, r.text
    assert r.json()["note"] == "爸妈的手机"
    assert r.json()["admin_note"] == "补偿 3 天"

    r = await http.get("/api/v1/admin/orders", params={"q": "补偿"}, headers=other_hdr)
    assert usvc_id in [item["id"] for item in r.json()["items"]]

    r = await http.get(f"/api/v1/user/services/{usvc_id}", headers=hdr)
    assert "admin_note" not in r.json()

    r = await http.patch(f"/api/v1/user/services/{usvc_id}/note", json={"note": " "}, headers=hdr)
    assert r.json()["note"] is None
