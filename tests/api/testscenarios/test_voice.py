"""The voice product. Unlike the others it publishes no API host of its own: only its UI remote and admin API,
on the mTLS host, while user events and agent state stay inside the mesh."""

import asyncio
import logging
import re
from pathlib import Path
from typing import Any
from uuid import uuid4

import aiohttp
import pytest
from yarl import URL

from ..conftest import (
    API,
    DEFAULT_TIMEOUT,
    MTLS_API,
    VER_V2,
    EnrolledUser,
    _write_pfx_pem,
    new_testcas_session,
    ssl_context_with_testcas,
)

LOGGER = logging.getLogger(__name__)

VOICE = "mumble"
UI = f"{MTLS_API.removesuffix('/api')}/ui/{VOICE}"
MURMUR_HOST = f"mumble.{URL(API).host}"
MURMUR_PORT = 64738
ORIGIN = UI.removesuffix(f"/ui/{VOICE}")
# Mumble's TCP message types (Mumble.proto order)
REJECT, SERVER_SYNC = 4, 5


@pytest.mark.asyncio
async def test_voice_is_described_as_a_remote(session_with_testcas: aiohttp.ClientSession) -> None:
    """rmui gets the voice tile pointing at the remote"""
    response = await session_with_testcas.get(f"{API}/{VER_V2}/descriptions/fi", timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    by_shortname = {desc["shortname"]: desc for desc in await response.json()}
    assert by_shortname[VOICE]["component"] == {"type": "component", "ref": f"/ui/{VOICE}/remoteEntry.js"}


@pytest.mark.asyncio
async def test_voice_remote_is_served(user_mtls_client: aiohttp.ClientSession) -> None:
    """The remote's entry loads on the mTLS host"""
    response = await user_mtls_client.get(f"{UI}/remoteEntry.js", timeout=DEFAULT_TIMEOUT)
    assert response.status == 200
    assert "javascript" in response.headers["Content-Type"]


@pytest.mark.asyncio
async def test_voice_data_reaches_the_user(user_mtls_client: aiohttp.ClientSession) -> None:
    """rmapi fetches the user's view from mumblermapi on their behalf"""
    response = await user_mtls_client.get(f"{MTLS_API}/{VER_V2}/instructions/data/{VOICE}", timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    data: dict[str, Any] = (await response.json())["data"]
    assert data == {"admin": False, "voice": True, "nets": []}


@pytest.mark.asyncio
async def test_voice_admin_api_needs_an_admin(user_mtls_client: aiohttp.ClientSession) -> None:
    """A plain user is refused, and without a client certificate nothing gets through"""
    response = await user_mtls_client.get(f"{UI}/api/v1/admin/channels", timeout=DEFAULT_TIMEOUT)
    assert response.status == 403
    async with new_testcas_session() as anonymous:
        response = await anonymous.get(f"{UI}/api/v1/admin/channels", timeout=DEFAULT_TIMEOUT, allow_redirects=False)
    assert response.status in (302, 403), f"answered {response.status} without a client cert"


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("method", "path"),
    [("get", "api/v1/agent/state"), ("post", "api/v1/agent/presence"), ("post", "api/v1/users/created")],
)
async def test_voice_internal_routes_are_not_published(
    user_mtls_client: aiohttp.ClientSession, method: str, path: str
) -> None:
    """Agent state, presence and user events only answer inside the mesh"""
    response = await getattr(user_mtls_client, method)(f"{UI}/{path}", json={}, timeout=DEFAULT_TIMEOUT)
    LOGGER.debug(f"{method} {path}: {response.status}")
    assert response.status in (404, 405)


@pytest.mark.asyncio
async def test_voice_ticket_for_the_callers_own_certificate(
    enrolled_user: EnrolledUser, user_mtls_client: aiohttp.ClientSession
) -> None:
    """A browser gets a voice ticket for its own callsign, and each of the caller's browsers a web slot of its own"""

    async def username(body: dict[str, str]) -> str:
        response = await user_mtls_client.post(f"{UI}/api/v1/voice/token", json=body, timeout=DEFAULT_TIMEOUT)
        assert response.status == 200
        ticket = await response.json()
        assert ticket["ticket"].count(".") == 1
        return str(ticket["username"])

    laptop, phone = {"browser": str(uuid4())}, {"browser": str(uuid4())}
    first = await username(laptop)
    assert re.fullmatch(rf"{re.escape(enrolled_user.callsign.replace(' ', '_'))}---web-[1-9]", first)
    assert await username(laptop) == first
    assert await username(phone) != first
    for refused in ({"browser": "short"}, {"slot": 4}):
        response = await user_mtls_client.post(f"{UI}/api/v1/voice/token", json=refused, timeout=DEFAULT_TIMEOUT)
        assert response.status == 422


@pytest.mark.asyncio
async def test_voice_ticket_needs_a_certificate() -> None:
    """Without a client certificate there is no ticket"""
    async with new_testcas_session() as anonymous:
        response = await anonymous.post(
            f"{UI}/api/v1/voice/token", json={"browser": str(uuid4())}, timeout=DEFAULT_TIMEOUT, allow_redirects=False
        )
    assert response.status in (302, 403), f"answered {response.status} without a client cert"


@pytest.mark.asyncio
async def test_murmur_cert_chain_works(enrolled_user: EnrolledUser, tmp_path: Path) -> None:
    """A native client trusts Murmur's certificate chain"""
    keypath, certpath = tmp_path / "user.key", tmp_path / "user.crt"
    _write_pfx_pem(enrolled_user.pfx, enrolled_user.callsign, keypath, certpath)
    ssl_ctx = ssl_context_with_testcas()
    ssl_ctx.load_cert_chain(certpath, keypath)
    reader, writer = await asyncio.wait_for(
        asyncio.open_connection(URL(API).host, MURMUR_PORT, ssl=ssl_ctx, server_hostname=MURMUR_HOST),
        DEFAULT_TIMEOUT.total,
    )
    try:
        header = await asyncio.wait_for(reader.readexactly(6), DEFAULT_TIMEOUT.total)
    finally:
        writer.transport.abort()
    assert int.from_bytes(header[:2]) == 0, f"first message is type {int.from_bytes(header[:2])}, not Version"


@pytest.mark.asyncio
async def test_voice_gateway_wants_rmuis_origin_and_a_ticket(user_mtls_client: aiohttp.ClientSession) -> None:
    """The browser WebSocket refuses other pages, and a first message that is not a ticket"""
    with pytest.raises(aiohttp.WSServerHandshakeError) as refused:
        await user_mtls_client.ws_connect(f"{UI}/ws", headers={"Origin": "https://evil.example"})
    assert refused.value.status == 403
    async with user_mtls_client.ws_connect(f"{UI}/ws", headers={"Origin": ORIGIN}) as ws:
        await ws.send_str("not a ticket")
        message = await ws.receive(timeout=10)
    assert message.type == aiohttp.WSMsgType.CLOSE
    assert message.data == aiohttp.WSCloseCode.POLICY_VIOLATION


@pytest.mark.asyncio
async def test_voice_gateway_logs_a_browser_in(user_mtls_client: aiohttp.ClientSession) -> None:
    """A real ticket over the WebSocket gets the browser into Murmur: the gateway's certificate, the ticket's
    signature and murmur-agent's check of the user all have to hold"""
    response = await user_mtls_client.post(
        f"{UI}/api/v1/voice/token", json={"browser": str(uuid4())}, timeout=DEFAULT_TIMEOUT
    )
    response.raise_for_status()
    ticket = (await response.json())["ticket"]
    async with user_mtls_client.ws_connect(f"{UI}/ws", headers={"Origin": ORIGIN}) as ws:
        await ws.send_str(ticket)
        while True:
            message = await ws.receive(timeout=DEFAULT_TIMEOUT.total)
            assert message.type == aiohttp.WSMsgType.BINARY, f"session ended: {message.data} {message.extra}"
            kind = int.from_bytes(message.data[:2])
            assert kind != REJECT, f"Murmur refused the login: {message.data[6:]!r}"
            if kind == SERVER_SYNC:
                break
