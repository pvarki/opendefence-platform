"""Tests the CryptPad routes for a browser without a client certificate"""

import pytest
from yarl import URL

from ..conftest import API, DEFAULT_TIMEOUT, PRODUCTS, new_testcas_session

pytestmark = pytest.mark.skipif("cryptpad" not in PRODUCTS, reason="cryptpad is not in TEST_PRODUCTS")

DOMAIN = URL(API).host
AUTHORIZE = f"https://rmcryptpad.{DOMAIN}/oidc/authorize"


async def test_cryptpad_needs_no_client_cert() -> None:
    """CryptPad and its sandbox answer a browser without a client certificate"""
    async with new_testcas_session() as client:
        for host in (f"cryptpad.{DOMAIN}", f"sandbox.cryptpad.{DOMAIN}"):
            response = await client.get(f"https://{host}/", timeout=DEFAULT_TIMEOUT, allow_redirects=False)
            assert response.status < 400, f"{host} answered {response.status}"


async def test_authorize_without_cookie_returns_handoff_page() -> None:
    """The authorize URL without the skip cookie returns the handoff page"""
    async with new_testcas_session() as client:
        response = await client.get(AUTHORIZE, params={"client_id": "cryptpad"}, timeout=DEFAULT_TIMEOUT)
        assert response.status == 200
        assert "odenroll://auth" in await response.text()


async def test_authorize_with_cookie_needs_client_cert() -> None:
    """The authorize URL with the skip cookie still requires the client certificate"""
    async with new_testcas_session() as client:
        response = await client.get(
            AUTHORIZE,
            params={"client_id": "cryptpad"},
            headers={"Cookie": "od_skip_handoff=1"},
            timeout=DEFAULT_TIMEOUT,
            allow_redirects=False,
        )
        assert response.status == 403
