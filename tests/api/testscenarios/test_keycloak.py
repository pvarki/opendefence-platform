"""Verify the Keycloak token a Deploy App certificate gets without a password, and what it may do."""

import asyncio
from collections.abc import Awaitable, Callable

import aiohttp
from multikeyjwt import Issuer
from yarl import URL

from ..conftest import (
    ADMIN_CALLSIGN,
    API,
    DEFAULT_TIMEOUT,
    VER,
    EnrolledUser,
    MTLSSessionFactory,
    enroll_user,
    new_testcas_session,
)

BASE = URL(API).origin()
KEYCLOAK = BASE.with_host(f"kc.{BASE.host}").with_port(9443)
TOKEN = KEYCLOAK / "realms" / "RASENMAEHER" / "protocol" / "openid-connect" / "token"
USERS = KEYCLOAK / "admin" / "realms" / "RASENMAEHER" / "users"
GRANT = {"grant_type": "password", "client_id": "admin-cli"}
Outcome = tuple[int, str | None]  # status and error code of a token request
GRANTED: Outcome = (200, None)
NO_CERTIFICATE: Outcome = (401, "invalid_request")  # also the answer for a revoked one


async def ask(client: aiohttp.ClientSession, username: str, **more: str) -> tuple[int, dict[str, str]]:
    """Ask for a token as `username`, with the session's certificate and no password"""
    async with client.post(TOKEN, data=GRANT | {"username": username} | more, timeout=DEFAULT_TIMEOUT) as resp:
        return resp.status, await resp.json()


async def outcome(client: aiohttp.ClientSession, username: str, **more: str) -> Outcome:
    """Ask for a token and return only the status and the error code"""
    status, answer = await ask(client, username, **more)
    return status, answer.get("error")


async def bearer(client: aiohttp.ClientSession, username: str) -> dict[str, str]:
    """Get a token as `username` and return the header that carries it"""
    status, answer = await ask(client, username)
    assert status == 200, answer
    return {"Authorization": f"Bearer {answer['access_token']}"}


async def admin_api_status(client: aiohttp.ClientSession, username: str) -> int:
    """Return the status of one Admin API call made with a new token, or of the token request if that failed"""
    status, answer = await ask(client, username)
    if status != 200:
        return status
    headers = {"Authorization": f"Bearer {answer['access_token']}"}
    async with client.get(USERS, headers=headers, timeout=DEFAULT_TIMEOUT) as resp:
        return resp.status


async def eventually(check: Callable[[], Awaitable[object]], wanted: object) -> object:
    """Repeat `check` until it gives `wanted`: RASENMAEHER finishes some changes in the background"""
    for _ in range(10):
        got = await check()
        if got == wanted:
            break
        await asyncio.sleep(1.0)
    return got


async def set_role(admin: aiohttp.ClientSession, action: str, callsign: str) -> None:
    """Promote or demote `callsign` in RASENMAEHER"""
    url = f"{API}/{VER}/enrollment/{action}"
    async with admin.post(url, json={"callsign": callsign}, timeout=DEFAULT_TIMEOUT) as resp:
        resp.raise_for_status()


async def test_own_certificate_gets_a_token_only_an_admin_can_administer_with(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    assert await admin_api_status(client, user.callsign) == 403

    await set_role(admin_jwt_session, "promote", user.callsign)
    try:
        assert await eventually(lambda: admin_api_status(client, user.callsign), 200) == 200
    finally:
        await set_role(admin_jwt_session, "demote", user.callsign)
    assert await eventually(lambda: admin_api_status(client, user.callsign), 403) == 403


async def test_certificate_gets_no_token_for_another_user(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    # Controls: the certificate gets a token under its own name, and Keycloak knows the other name.
    assert await outcome(client, user.callsign) == GRANTED
    assert await outcome(session_with_testcas, ADMIN_CALLSIGN) == NO_CERTIFICATE
    status, answer = await ask(client, ADMIN_CALLSIGN)
    assert status >= 400
    assert "access_token" not in answer


async def test_certificate_gets_no_offline_token(
    fresh_enrolled_user: EnrolledUser, mtls_session_factory: MTLSSessionFactory
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    assert await outcome(client, user.callsign, scope="offline_access") == (400, "invalid_scope")


async def test_no_certificate_gets_no_token(session_with_testcas: aiohttp.ClientSession) -> None:
    assert await outcome(session_with_testcas, ADMIN_CALLSIGN) == NO_CERTIFICATE


async def test_revoked_certificate_gets_no_token(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    assert await outcome(client, user.callsign) == GRANTED

    async with admin_jwt_session.delete(f"{API}/{VER}/people/{user.callsign}", timeout=DEFAULT_TIMEOUT) as resp:
        resp.raise_for_status()
    # Revoking also removes the user. Under a name that still exists, only the certificate check can refuse.
    assert await eventually(lambda: outcome(client, ADMIN_CALLSIGN), NO_CERTIFICATE) == NO_CERTIFICATE
    assert (await ask(client, user.callsign))[0] == 401


async def test_disabled_user_gets_no_token(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
    tp_issuer: Issuer,
) -> None:
    admin = fresh_enrolled_user
    async with new_testcas_session() as session:
        user = await enroll_user(session, tp_issuer)

    await set_role(admin_jwt_session, "promote", admin.callsign)
    try:
        admin_client, _ = await mtls_session_factory(admin.pfx, admin.callsign)
        assert await eventually(lambda: admin_api_status(admin_client, admin.callsign), 200) == 200
        headers = await bearer(admin_client, admin.callsign)
        # The administrator's token first: mtls_session_factory's sessions all present the last certificate it loaded.
        client, _ = await mtls_session_factory(user.pfx, user.callsign)
        assert await outcome(client, user.callsign) == GRANTED

        async def enable(enabled: bool) -> None:
            """Enable or disable the user in Keycloak, with the administrator's token"""
            query = {"username": user.callsign.lower(), "exact": "true"}
            async with client.get(USERS, params=query, headers=headers, timeout=DEFAULT_TIMEOUT) as resp:
                resp.raise_for_status()
                (found,) = await resp.json()
            body = found | {"enabled": enabled}
            async with client.put(USERS / found["id"], json=body, headers=headers, timeout=DEFAULT_TIMEOUT) as resp:
                resp.raise_for_status()

        await enable(False)
        try:
            # Twice: this request must not enable the user again.
            assert [(await ask(client, user.callsign))[0] for _ in range(2)] == [400, 400]
        finally:
            await enable(True)
        assert await outcome(client, user.callsign) == GRANTED
    finally:
        await set_role(admin_jwt_session, "demote", admin.callsign)
