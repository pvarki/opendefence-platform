"""Tests that TAK federation requests reach the TAK integration only when authorized"""

import logging
import uuid
from typing import Any

import aiohttp
import pytest
from multikeyjwt import Issuer
from yarl import URL

from ..conftest import ADMIN_CALLSIGN, API, DEFAULT_TIMEOUT, MTLS_API, PRODUCTS, VER, product_url

LOGGER = logging.getLogger(__name__)

pytestmark = pytest.mark.skipif("tak" not in PRODUCTS, reason="TAK is not deployed")

ACTIONS = ("trust", "outgoing")
AUDIENCE = f"rasenmaeher:tak-federation:{URL(API).host}"

REMOTE = "federation-test.invalid"
RMAPI_MESH_IDENTITY = "rmapi.opendefence-system.serviceaccount.identity.linkerd.cluster.local"


def public_url(action: str) -> str:
    """The federation route rmapi offers to an external coordinator"""
    return f"{API}/{VER}/federation/tak/{action}"


def federation_token(issuer: Issuer, **overrides: Any) -> str:
    """A token that authorizes one trust request for REMOTE, unless overridden"""
    claims = {
        "iss": "pytest",
        "sub": "pytest",
        "aud": AUDIENCE,
        "nonce": str(uuid.uuid4()),
        "federation_action": "trust",
        "remote_base": REMOTE,
        **overrides,
    }
    return issuer.issue(claims, lifetime=60)


async def post_public(client: aiohttp.ClientSession, action: str, token: str | None) -> aiohttp.ClientResponse:
    """POST a federation request for REMOTE to rmapi"""
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return await client.post(public_url(action), json={"remote_base": REMOTE}, headers=headers, timeout=DEFAULT_TIMEOUT)


async def assert_rejected_by_rmapi(response: aiohttp.ClientResponse, code: str) -> None:
    """The request stopped at rmapi's authorization, before any call to TAK"""
    payload = await response.json()
    LOGGER.debug(f"status={response.status} payload={payload}")
    assert response.status == 403, f"expected a 403, got {response.status}: {payload}"
    assert payload["detail"]["code"] == code
    assert payload["detail"]["stage"] == "authorize"


@pytest.mark.asyncio
async def test_federation_reaches_tak(session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer) -> None:
    """Tests that rmapi hands an authorized request to the TAK integration

    Only covers the rmapi <-> TAK integration hop: there is no second server to
    federate with, so the request is expected to fail once TAK looks for the peer.
    """
    response = await post_public(session_with_testcas, "trust", federation_token(tp_issuer))
    payload = await response.json()
    LOGGER.debug(f"status={response.status} payload={payload}")
    detail = payload["detail"]
    assert detail["stage"] == "fetch_ca", f"request did not reach the TAK integration: {response.status} {detail}"
    assert response.status in (502, 504)
    assert detail["may_have_changed"] is False


@pytest.mark.asyncio
async def test_federation_token_is_single_use(session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer) -> None:
    """Tests that a federation token cannot be replayed"""
    token = federation_token(tp_issuer)
    await post_public(session_with_testcas, "trust", token)
    await assert_rejected_by_rmapi(
        await post_public(session_with_testcas, "trust", token),
        "federation_token_reused",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ACTIONS)
async def test_federation_requires_token(session_with_testcas: aiohttp.ClientSession, action: str) -> None:
    """Tests that the federation API rejects a request without a bearer token"""
    await assert_rejected_by_rmapi(
        await post_public(session_with_testcas, action, None),
        "invalid_federation_token",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ACTIONS)
async def test_federation_rejects_user_token(
    session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer, action: str
) -> None:
    """Tests that an admin's login token does not authorize federation"""
    token = tp_issuer.issue({"sub": ADMIN_CALLSIGN})
    await assert_rejected_by_rmapi(
        await post_public(session_with_testcas, action, token),
        "invalid_federation_token",
    )


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("claims", "code"),
    [
        pytest.param(
            {"aud": "rasenmaeher:tak-federation:other.example"}, "invalid_federation_token", id="other-deployment"
        ),
        pytest.param({"federation_action": "outgoing"}, "invalid_federation_claims", id="other-action"),
        pytest.param({"remote_base": "other-peer.invalid"}, "invalid_federation_claims", id="other-peer"),
    ],
)
async def test_federation_rejects_token_for_another_request(
    session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer, claims: dict[str, str], code: str
) -> None:
    """Tests that a token only authorizes its own deployment, action and peer"""
    await assert_rejected_by_rmapi(
        await post_public(session_with_testcas, "trust", federation_token(tp_issuer, **claims)),
        code,
    )


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ACTIONS)
@pytest.mark.parametrize(
    "headers",
    [
        pytest.param({}, id="user-cert"),
        pytest.param(
            {"l5d-client-id": RMAPI_MESH_IDENTITY, "X-ClientCert-DN": f"CN={RMAPI_MESH_IDENTITY}"},
            id="forged-rmapi-identity",
        ),
    ],
)
async def test_tak_federation_api_rejects_users(
    user_mtls_client: aiohttp.ClientSession, action: str, headers: dict[str, str]
) -> None:
    """Tests that a user cannot call the TAK integration's federation API directly

    A client certificate gets through the ingress, but only rmapi's mesh identity
    may use these routes, and the ingress must drop a caller's own identity headers.
    """
    url = product_url("tak", f"federation/{action}")
    LOGGER.debug(f"Posting to {url} with headers {headers}")
    response = await user_mtls_client.post(url, json={"remote_base": REMOTE}, headers=headers, timeout=DEFAULT_TIMEOUT)
    LOGGER.debug(f"status={response.status} body={await response.text()}")
    assert response.status == 403


@pytest.mark.asyncio
@pytest.mark.parametrize("action", ACTIONS)
async def test_product_proxy_cannot_federate(user_mtls_client: aiohttp.ClientSession, action: str) -> None:
    """Tests that a user cannot reach the TAK federation API through rmapi's product proxy

    The proxy calls TAK with rmapi's own identity, so TAK has to refuse proxied requests.
    """
    url = f"{MTLS_API}/{VER}/product/proxy/tak/api/{VER}/federation/{action}"
    LOGGER.debug(f"Fetching {url}")
    response = await user_mtls_client.get(url, timeout=DEFAULT_TIMEOUT)
    LOGGER.debug(f"status={response.status} body={await response.text()}")
    assert response.status in (403, 422), f"proxied federation request answered {response.status}"
