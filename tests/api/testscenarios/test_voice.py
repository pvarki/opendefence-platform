"""The voice product. Unlike the others it publishes no API host of its own: only its UI remote and admin API,
on the mTLS host, while user events and agent state stay inside the mesh."""

import logging
from typing import Any

import aiohttp
import pytest
import pytest_asyncio

from ..conftest import (
    API,
    DEFAULT_TIMEOUT,
    MTLS_API,
    VER_V2,
    EnrolledUser,
    MTLSSessionFactory,
    new_testcas_session,
)

LOGGER = logging.getLogger(__name__)

VOICE = "mumble"
UI = f"{MTLS_API.removesuffix('/api')}/ui/{VOICE}"


@pytest_asyncio.fixture
async def user_mtls_client(
    enrolled_user: EnrolledUser, mtls_session_factory: MTLSSessionFactory
) -> aiohttp.ClientSession:
    """mTLS session for an approved user who is not an admin"""
    session, _ = await mtls_session_factory(enrolled_user.pfx, enrolled_user.callsign)
    return session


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
