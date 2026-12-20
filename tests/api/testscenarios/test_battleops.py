"""Verify BattleOps's product link, user identity and revocation through the platform."""

import asyncio
from uuid import uuid4

import aiohttp
import pytest
from yarl import URL

from ..conftest import (
    API,
    DEFAULT_TIMEOUT,
    MTLS_API,
    PRODUCTS,
    EnrolledUser,
    MTLSSessionFactory,
    product_url,
)

pytestmark = pytest.mark.skipif("bo" not in PRODUCTS, reason="BattleOps is not deployed")


async def test_battleops_card_and_guide(user_mtls_client: aiohttp.ClientSession) -> None:
    async with user_mtls_client.get(f"{API}/v2/descriptions/bo/en", timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        card = await response.json()
    assert card["title"] == "BattleOps"
    assert card["icon"] == "/ui/bo/battleops.svg"
    assert card["component"] == {"type": "component", "ref": "/ui/bo/remoteEntry.js"}

    origin = URL(MTLS_API).origin()
    assets = {
        card["icon"]: {"image/svg+xml"},
        card["component"]["ref"]: {"text/javascript", "application/javascript"},
    }
    for path, content_types in assets.items():
        async with user_mtls_client.get(origin.with_path(path), timeout=DEFAULT_TIMEOUT) as response:
            assert response.status == 200
            assert response.content_type in content_types


async def test_user_product_link(user_mtls_client: aiohttp.ClientSession, enrolled_user: EnrolledUser) -> None:
    site = str(URL(product_url("bo", "healthcheck")).origin()) + "/"
    proxy = f"{MTLS_API}/v1/product/proxy/bo/api"
    async with user_mtls_client.get(f"{proxy}/v1/instructions/en", timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        instructions = await response.json()
        assert instructions["callsign"] == enrolled_user.callsign
        assert {"type": "link", "body": site} in instructions["instructions"]
    async with user_mtls_client.get(f"{proxy}/v2/clients/data", timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        assert await response.json() == {"data": {"url": site}}


async def test_dashboard_records_enrolled_user(
    user_mtls_client: aiohttp.ClientSession, enrolled_user: EnrolledUser
) -> None:
    collection = product_url("bo", "dashboards")
    async with user_mtls_client.post(
        collection, json={"name": f"pytest-{uuid4()}"}, timeout=DEFAULT_TIMEOUT
    ) as response:
        assert response.status == 201
        dashboard = await response.json()
    url = f"{collection}/{dashboard['id']}"
    try:
        assert dashboard["createdBy"] == enrolled_user.callsign
        async with user_mtls_client.patch(
            url, json={"version": dashboard["version"], "name": "Updated by pytest"}, timeout=DEFAULT_TIMEOUT
        ) as response:
            response.raise_for_status()
            assert (await response.json())["updatedBy"] == enrolled_user.callsign
    finally:
        async with user_mtls_client.delete(url, timeout=DEFAULT_TIMEOUT) as response:
            response.raise_for_status()


async def test_dashboard_editor_can_preview_rules(user_mtls_client: aiohttp.ClientSession) -> None:
    url = product_url("bo", "event-rules")
    async with user_mtls_client.get(url, timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        assert (await response.json())["canManage"] is True

    # Preview checks the same write permission as saving, then rolls back the transaction.
    rule = {
        "name": "Preview",
        "sourceType": f"pytest-{uuid4()}",
        "field": "state",
        "active": "assigned",
        "completed": "",
        "enabled": True,
        "targets": [
            {
                "reference": "item",
                "targetType": "equipment",
                "field": "status",
                "eligible": ["free"],
                "active": "busy",
                "released": "free",
                "completed": "",
                "exclusive": True,
            }
        ],
    }
    async with user_mtls_client.post(url, json={"rule": rule, "preview": True}, timeout=DEFAULT_TIMEOUT) as response:
        response.raise_for_status()
        assert await response.json() == {"count": 0}


async def test_revocation_ends_stream(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    client, _ = await mtls_session_factory(user.pfx, user.callsign)
    url = product_url("bo", "events/stream")
    async with client.get(url, timeout=aiohttp.ClientTimeout(total=90)) as stream:
        try:
            assert stream.status == 200 and stream.content_type == "text/event-stream"
            frame = await asyncio.wait_for(stream.content.readuntil(b"\n\n"), timeout=10)
            assert b"event: ping" in frame
        finally:
            async with admin_jwt_session.delete(
                f"{API}/v1/people/{user.callsign}", timeout=DEFAULT_TIMEOUT
            ) as response:
                response.raise_for_status()
        await asyncio.wait_for(stream.read(), timeout=70)
    async with client.get(url, allow_redirects=False, timeout=DEFAULT_TIMEOUT) as response:
        assert response.status == 403
