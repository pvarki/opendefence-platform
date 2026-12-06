"""Verify enrolled users' CryptPad product links, platform roles and live access."""

import asyncio

import aiohttp
import pytest
from yarl import URL

from ..conftest import API, DEFAULT_TIMEOUT, MTLS_API, PRODUCTS, EnrolledUser, MTLSSessionFactory

pytestmark = pytest.mark.skipif("cryptpad" not in PRODUCTS, reason="CryptPad is not deployed")

BASE = URL(API).origin()
CRYPTPAD = BASE.with_host(f"cryptpad.{BASE.host}")
ISSUER = BASE.with_host(f"kc.{BASE.host}").with_port(9443) / "realms" / "RASENMAEHER"


@pytest.mark.parametrize("language", ["en", "fi", "sv"])
async def test_cryptpad_guide(
    language: str, user_mtls_client: aiohttp.ClientSession, enrolled_user: EnrolledUser
) -> None:
    async with user_mtls_client.get(f"{API}/v2/descriptions/cryptpad/{language}", timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        card = await response.json()
    assert card["language"] == language
    assert card["docs"] == f"https://docs.opendefence.fi/{language}/guides/cryptpad-guide"
    assert card["component"] == {"type": "component", "ref": "/ui/cryptpad/remoteEntry.js"}

    url = f"{MTLS_API}/v1/product/proxy/cryptpad/api/v1/instructions/{language}"
    async with user_mtls_client.get(url, timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        instructions = await response.json()
    assert instructions["callsign"] == enrolled_user.callsign
    assert instructions["language"] == language
    assert {"type": "link", "body": str(CRYPTPAD / "login" / "")} in instructions["instructions"]


async def test_cryptpad_platform_admin_role(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    async with client.get(f"{MTLS_API}/v1/product/proxy/cryptpad/api/v2/clients/data", timeout=DEFAULT_TIMEOUT) as resp:
        resp.raise_for_status()
        data = (await resp.json())["data"]
    assert data["url"] == str(CRYPTPAD / "login" / "")
    assert data["oidc_issuer"] == str(ISSUER)
    assert data.get("admin") is not True

    admin_data = f"{MTLS_API}/v2/admin/instructions/data/cryptpad"
    async with client.get(admin_data, timeout=DEFAULT_TIMEOUT) as resp:
        assert resp.status == 403
    async with admin_jwt_session.post(
        f"{API}/v1/enrollment/promote", json={"callsign": user.callsign}, timeout=DEFAULT_TIMEOUT
    ) as resp:
        resp.raise_for_status()
    try:
        async with client.get(admin_data, timeout=DEFAULT_TIMEOUT) as resp:
            resp.raise_for_status()
            assert (await resp.json())["data"] == {**data, "admin": True}
    finally:
        async with admin_jwt_session.post(
            f"{API}/v1/enrollment/demote", json={"callsign": user.callsign}, timeout=DEFAULT_TIMEOUT
        ) as resp:
            resp.raise_for_status()
    async with client.get(admin_data, timeout=DEFAULT_TIMEOUT) as resp:
        assert resp.status == 403


async def test_revocation_ends_cryptpad_websocket(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    url = CRYPTPAD.with_scheme("wss") / "cryptpad_websocket"
    async with client.ws_connect(url) as socket:
        greeting = await socket.receive_json(timeout=10)
        assert greeting[2] == "IDENT"
        async with admin_jwt_session.delete(f"{API}/v1/people/{user.callsign}", timeout=DEFAULT_TIMEOUT) as resp:
            resp.raise_for_status()

        # Answer Netflux heartbeats so an idle timeout cannot satisfy the revocation test.
        async with asyncio.timeout(65):
            async for message in socket:
                if message.type == aiohttp.WSMsgType.TEXT and "PING" in message.json():
                    await socket.send_json([1, "PING"])

    with pytest.raises(aiohttp.WSServerHandshakeError) as denied:
        async with client.ws_connect(url):
            pytest.fail("A revoked user's editing connection was re-established")
    assert denied.value.status == 403
