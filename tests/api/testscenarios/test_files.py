"""Check Files through the real mTLS ingress and Rasenmaeher."""

from uuid import uuid4

import aiohttp
import pytest
from yarl import URL

from ..conftest import API, PRODUCTS, VER, EnrolledUser, MTLSSessionFactory, product_url

pytestmark = pytest.mark.skipif("files" not in PRODUCTS, reason="Files is not enabled for this test run")


async def test_files_publishing(
    fresh_enrolled_user: EnrolledUser,
    mtls_session_factory: MTLSSessionFactory,
    admin_jwt_session: aiohttp.ClientSession,
    user_mtls_client: aiohttp.ClientSession,
) -> None:
    user = fresh_enrolled_user
    publisher, _ = await mtls_session_factory(user.pfx, user.callsign)
    directory = URL(product_url("files", "healthcheck")).origin() / "published" / ""
    name = f"pytest-{uuid4().hex}.bin"
    original, renamed = directory / name, directory / f"renamed-{name}"
    contents = bytes(range(256))
    spoofed = {"X-Files-Group": "publishers"}

    response = await publisher.put(original, data=contents, headers=spoofed)
    assert response.status in (401, 403)
    role_url = f"{API}/{VER}/enrollment"
    role = await admin_jwt_session.post(f"{role_url}/promote", json={"callsign": user.callsign})
    role.raise_for_status()
    try:
        (await publisher.put(original, data=b"first version")).raise_for_status()
        (await publisher.put(original, data=contents)).raise_for_status()
        response = await publisher.request("MOVE", original, headers={"Destination": str(renamed)})
        response.raise_for_status()
        listing = await user_mtls_client.get(directory, params={"ls": ""})
        listing.raise_for_status()
        assert renamed.name in [entry["href"] for entry in (await listing.json())["files"]]
        response = await user_mtls_client.get(renamed)
        assert response.status == 200 and await response.read() == contents
        response = await user_mtls_client.get(renamed, headers={"Range": "bytes=1-3"})
        assert response.status == 206 and await response.read() == contents[1:4]
        assert (await user_mtls_client.delete(renamed, headers=spoofed)).status in (401, 403)
        (await publisher.delete(renamed)).raise_for_status()
        assert (await user_mtls_client.get(renamed)).status == 404
    finally:
        try:
            for path in (original, renamed):
                await publisher.delete(path)
        finally:
            role = await admin_jwt_session.post(f"{role_url}/demote", json={"callsign": user.callsign})
            role.raise_for_status()
    response = await publisher.put(original, data=contents, headers=spoofed)
    assert response.status in (401, 403)
