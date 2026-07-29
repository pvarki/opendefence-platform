"""Tests in sequence to simulate an end-to-end scenario"""

import asyncio
import logging
from collections.abc import AsyncGenerator

import aiohttp
import pytest
import pytest_asyncio
from cryptography.hazmat.primitives.serialization import pkcs12
from yarl import URL

from ..conftest import (
    API,
    DEFAULT_TIMEOUT,
    MTLS_API,
    VER,
    EnrolledUser,
    MTLSSessionFactory,
    new_testcas_session,
)

LOGGER = logging.getLogger(__name__)

RMAPI_L5D_IDENTITY = "rmapi.opendefence-system.serviceaccount.identity.linkerd.cluster.local"


def error_redirect_url(code: str) -> str:
    """Where callsign-redirect sends a failed mTLS request: the base domain's /error page"""
    return str(URL(API).with_path("/error").with_query({"code": code}))


class ValueStorage:
    """Storage for values generated and used in this testsuite"""

    first_user_admin_call_sign = ""
    first_user_admin_jwt_exchange_code = ""
    first_user_admin_pfx = b""
    tp_logintoken_jwt = ""
    first_user_admin_jwt = ""
    invite_code = ""
    call_sign = ""
    call_sign_jwt = ""
    approve_code = ""
    user_pfx = b""


@pytest_asyncio.fixture
async def first_admin_jwt_session(
    session_with_testcas: aiohttp.ClientSession,
) -> AsyncGenerator[aiohttp.ClientSession]:
    """Client with JWT"""
    session = session_with_testcas
    session.headers.update({"Authorization": f"Bearer {ValueStorage.first_user_admin_jwt}"})
    yield session


@pytest_asyncio.fixture
async def first_admin_mtls_session(
    first_admin_jwt_session: aiohttp.ClientSession,
    mtls_session_factory: MTLSSessionFactory,
) -> tuple[aiohttp.ClientSession, str]:
    """mTLS session for the first admin"""
    if not ValueStorage.first_user_admin_pfx:
        jwtclient = first_admin_jwt_session
        pfxresponse = await jwtclient.get(
            f"{API}/{VER}/enduserpfx/{ValueStorage.first_user_admin_call_sign}.pfx", timeout=DEFAULT_TIMEOUT
        )
        pfxresponse.raise_for_status()
        ValueStorage.first_user_admin_pfx = await pfxresponse.read()
    return await mtls_session_factory(ValueStorage.first_user_admin_pfx, ValueStorage.first_user_admin_call_sign)


@pytest.mark.asyncio
async def test_0_create_login_token_for_first_admin(
    session_with_tpjwt: aiohttp.ClientSession,
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """Create a token the first admin can exhcnage for anon_admin jwt to create themselves an user"""
    client = session_with_tpjwt
    url = f"{API}/{VER}/token/code/generate"
    data = {
        "claims": {
            "anon_admin_session": True,
        }
    }
    response = await client.post(url, json=data, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    ValueStorage.first_user_admin_jwt_exchange_code = payload["code"]
    client2 = session_with_testcas
    resp2 = await client2.post(
        f"{API}/{VER}/token/code/exchange",
        json={"code": ValueStorage.first_user_admin_jwt_exchange_code},
        timeout=DEFAULT_TIMEOUT,
    )
    resp2.raise_for_status()
    payload2 = await resp2.json()
    ValueStorage.tp_logintoken_jwt = payload2["jwt"]


@pytest_asyncio.fixture
async def session_with_logintoken_jwt(
    session_with_testcas: aiohttp.ClientSession,
) -> AsyncGenerator[aiohttp.ClientSession]:
    """Use first_user_admin_jwt_exchange_code to get anon_admin JWT to create the first user"""
    client = session_with_testcas
    client.headers.update({"Authorization": f"Bearer {ValueStorage.tp_logintoken_jwt}"})
    yield client


@pytest.mark.asyncio
async def test_1_firstuser_add_admin(
    session_with_logintoken_jwt: aiohttp.ClientSession,
    session_with_testcas: aiohttp.ClientSession,
    call_sign_generator: str,
) -> None:
    """Tests that we can create new work_id"""
    client = session_with_logintoken_jwt
    url = f"{API}/{VER}/firstuser/add-admin"
    data = {
        "callsign": f"{call_sign_generator}",
    }
    LOGGER.debug(f"Fetching {url}")
    LOGGER.debug(f"Data: {data}")
    response = await client.post(url, json=data, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["admin_added"] is True
    assert payload["jwt_exchange_code"] != ""
    ValueStorage.first_user_admin_call_sign = call_sign_generator
    client2 = session_with_testcas
    resp2 = await client2.post(
        f"{API}/{VER}/token/code/exchange", json={"code": payload["jwt_exchange_code"]}, timeout=DEFAULT_TIMEOUT
    )
    resp2.raise_for_status()
    payload2 = await resp2.json()
    ValueStorage.first_user_admin_jwt = payload2["jwt"]


@pytest.mark.asyncio
async def test_1_1_check_admin_mtls(first_admin_mtls_session: tuple[aiohttp.ClientSession, str]) -> None:
    """Test that the mTLS client session works"""
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/check-auth/validuser/admin"
    resp = await client.get(url, timeout=DEFAULT_TIMEOUT)
    resp.raise_for_status()
    payload = await resp.json()
    assert payload["type"] == "mtls"


@pytest.mark.asyncio
async def test_1_2_real_identity_headers_do_not_authenticate() -> None:
    """Test that replaying a real user's cert details without their key does not authenticate"""
    callsign = ValueStorage.first_user_admin_call_sign
    leaf = pkcs12.load_pkcs12(ValueStorage.first_user_admin_pfx, callsign.encode("utf-8")).cert
    assert leaf
    headers = {
        "X-ClientCert-DN": f"CN={callsign}",
        "X-ClientCert-Serial": f"{leaf.certificate.serial_number:x}",
        "X-SSL-Client-Verify": "SUCCESS",
        "l5d-client-id": callsign,
        "Callsign": callsign,
        "Callsign-Valid": "true",
        "Callsign-Valid-Reason": "ok",
    }
    url = f"{API}/{VER}/check-auth/validuser"
    LOGGER.debug(f"Fetching {url} as {callsign} without their key")
    # Fresh session -> no jwt/mTLS to auth with.
    async with new_testcas_session() as client:
        resp = await client.get(url, headers=headers, timeout=DEFAULT_TIMEOUT, allow_redirects=False)
    LOGGER.debug(f"got response {resp} from {url}")

    assert resp.status == 403


@pytest.mark.asyncio
async def test_1_3_valid_user_cannot_claim_rasenmaeher_identity(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Test that a real cert cannot escalate by claiming to be rmapi"""
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/check-auth/validuser"
    LOGGER.debug(f"Fetching {url} claiming to be {RMAPI_L5D_IDENTITY}")
    resp = await client.get(url, headers={"l5d-client-id": RMAPI_L5D_IDENTITY}, timeout=DEFAULT_TIMEOUT)
    resp.raise_for_status()
    payload = await resp.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["type"] == "mtls"
    assert payload["userid"] == ValueStorage.first_user_admin_call_sign


@pytest.mark.asyncio
async def test_1_4_no_client_cert_redirects_to_error_page() -> None:
    """Test that a certless request to the mTLS host is bounced to the error page, not served"""
    url = f"{MTLS_API}/{VER}/check-auth/validuser"
    LOGGER.debug(f"Fetching {url} without a client cert")
    async with new_testcas_session() as client:
        resp = await client.get(url, timeout=DEFAULT_TIMEOUT, allow_redirects=False)
    LOGGER.debug(f"got response {resp} from {url}")

    assert resp.status == 302
    assert resp.headers["Location"] == error_redirect_url("mtls_fail")


@pytest.mark.asyncio
async def test_2_invite_code_create(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Tests that we can create a new invite code"""
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/enrollment/invitecode/create"
    LOGGER.debug(f"Fetching {url}")
    response = await client.post(url, json=None, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["invite_code"] != ""
    ValueStorage.invite_code = payload["invite_code"]


@pytest.mark.asyncio
async def test_2_5_invite_code_create_many_and_list(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Tests that we can create a new invite code"""
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/enrollment/invitecode/create"
    for _ in range(5):
        LOGGER.debug(f"Fetching {url}")
        response = await client.post(url, json=None, timeout=DEFAULT_TIMEOUT)
        response.raise_for_status()
        payload = await response.json()
        LOGGER.debug(f"payload={payload}")
        assert payload["invite_code"] != ""
    url = f"{api}/{VER}/enrollment/pools"
    response = await client.get(url, json=None, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    assert "pools" in payload
    assert payload["pools"]
    assert len(payload["pools"]) >= 5


@pytest.mark.asyncio
async def test_3_invite_code_is_ok(
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """Tests that we can verify that the given invite code is ok"""
    client = session_with_testcas
    url = f"{API}/{VER}/enrollment/invitecode?invitecode={ValueStorage.invite_code}"
    LOGGER.debug(f"Fetching {url}")
    response = await client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["invitecode_is_active"] is True


@pytest.mark.asyncio
async def test_4_invite_code_enroll(
    session_with_testcas: aiohttp.ClientSession,
    call_sign_generator: str,
) -> None:
    """
    Tests that we can enroll using valid invite_code
    """
    client = session_with_testcas
    url = f"{API}/{VER}/enrollment/invitecode/enroll"
    data = {
        "invite_code": f"{ValueStorage.invite_code}",
        "callsign": f"{call_sign_generator}",
    }
    LOGGER.debug(f"Fetching {url}")
    LOGGER.debug(f"Data: {data}")
    response = await client.post(url, json=data, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    ValueStorage.call_sign = payload["callsign"]
    ValueStorage.call_sign_jwt = payload["jwt"]
    ValueStorage.approve_code = payload["approvecode"]


@pytest.mark.asyncio
async def test_5_enrollment_list_for_available_call_sign(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Tests that we have call_sign available for enrollment"""
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/enrollment/list"
    LOGGER.debug(f"Fetching {url}")
    response = await client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    found_enroll_call_sign = False
    for item in payload["callsign_list"]:
        assert item["approvecode"] == ""  # API got changed we do not return approvecodes anymore
        assert item["state"] in (0, 1)
        if item["callsign"] == ValueStorage.call_sign and item["state"] == 0:
            found_enroll_call_sign = True
    assert found_enroll_call_sign is True


@pytest.mark.asyncio
async def test_6_call_sign_not_accepted(
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """Tests that call_sign has not yet accepted"""
    client = session_with_testcas
    client.headers.update({"Authorization": f"Bearer {ValueStorage.call_sign_jwt}"})
    url = f"{API}/{VER}/enrollment/have-i-been-accepted"
    LOGGER.debug(f"Fetching {url}")
    response = await client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["have_i_been_accepted"] is False


@pytest.mark.asyncio
async def test_7_enrollment_accept_call_sign(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """
    Tests that we can accept call_sign
    """
    client, api = first_admin_mtls_session
    url = f"{api}/{VER}/enrollment/accept"
    data = {
        "callsign": f"{ValueStorage.call_sign}",
        "approvecode": f"{ValueStorage.approve_code}",
    }
    LOGGER.debug(f"Fetching {url}")
    LOGGER.debug(f"Data: {data}")
    response = await client.post(url, json=data, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["success"] is True
    assert ValueStorage.call_sign in payload["extra"]


@pytest.mark.asyncio
async def test_8_call_sign_accepted(
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """Tests that call_sign has been accepted"""
    client = session_with_testcas
    client.headers.update({"Authorization": f"Bearer {ValueStorage.call_sign_jwt}"})
    url = f"{API}/{VER}/enrollment/have-i-been-accepted"
    LOGGER.debug(f"Fetching {url}")
    response = await client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["have_i_been_accepted"] is True


@pytest.mark.asyncio
async def test_9_check_if_enduser_pfx_available(
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """Tests that we can check if the pfx bundle is available for the given callsign"""
    client = session_with_testcas
    client.headers.update({"Authorization": f"Bearer {ValueStorage.call_sign_jwt}"})
    url = f"{API}/{VER}/enduserpfx/{ValueStorage.call_sign}.pfx"
    LOGGER.debug(f"Fetching {url}")
    response = await client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    pfxdata = pkcs12.load_pkcs12(await response.read(), ValueStorage.call_sign.encode("utf-8"))
    assert pfxdata.key
    assert pfxdata.cert


@pytest.mark.asyncio
async def test_12_check_user_revoke(
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Test revoking the user"""
    admin, api = first_admin_mtls_session
    url = f"{api}/{VER}/people/{ValueStorage.call_sign}"
    resp = await admin.delete(url)
    LOGGER.debug(f"got response {resp} from {url}")
    resp.raise_for_status()
    payload = await resp.json()
    assert payload["success"]


@pytest.mark.asyncio
async def test_13_user_is_revoked(
    session_with_testcas: aiohttp.ClientSession,
    first_admin_mtls_session: tuple[aiohttp.ClientSession, str],
) -> None:
    """Test that the user is indeed revoked"""
    admin, api = first_admin_mtls_session
    url = f"{api}/{VER}/people/{ValueStorage.call_sign}"
    resp = await admin.delete(url)
    LOGGER.debug(f"got response {resp} from {url}")
    assert resp.status == 404

    await asyncio.sleep(1)

    client = session_with_testcas
    client.headers.update({"Authorization": f"Bearer {ValueStorage.call_sign_jwt}"})
    resp = await client.get(f"{API}/{VER}/instructions/user")
    assert resp.status == 403


@pytest.mark.asyncio
async def test_14_revoked_cert_is_refused_at_mtls_edge(
    fresh_enrolled_user: EnrolledUser,
    admin_jwt_session: aiohttp.ClientSession,
    mtls_session_factory: MTLSSessionFactory,
) -> None:
    """Test that revoking a user stops their client cert at Traefik"""

    client, api = await mtls_session_factory(fresh_enrolled_user.pfx, fresh_enrolled_user.callsign)
    url = f"{api}/{VER}/check-auth/validuser"
    resp = await client.get(url, timeout=DEFAULT_TIMEOUT, allow_redirects=False)
    resp.raise_for_status()
    payload = await resp.json()
    LOGGER.debug(f"payload={payload}")
    assert payload["type"] == "mtls"

    revoke_url = f"{API}/{VER}/people/{fresh_enrolled_user.callsign}"
    LOGGER.debug(f"Revoking {fresh_enrolled_user.callsign} via {revoke_url}")
    resp = await admin_jwt_session.delete(revoke_url, timeout=DEFAULT_TIMEOUT)
    resp.raise_for_status()

    # Wait for response
    for _ in range(5):
        resp = await client.get(url, timeout=DEFAULT_TIMEOUT, allow_redirects=False)
        LOGGER.debug(f"got response {resp} from {url}")
        if resp.status != 200:
            break
        await asyncio.sleep(1.0)

    assert resp.status == 302
    assert resp.headers["Location"] == error_redirect_url("unauthorized")
