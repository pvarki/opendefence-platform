"""The conftest.py provides fixtures for the entire directory.
Fixtures defined can be used by any test in that package without needing to import them."""

from typing import Awaitable, Callable, Dict, AsyncGenerator, List, NamedTuple, Optional, Tuple
import platform
import logging
import string
import random
from contextlib import AsyncExitStack
from pathlib import Path
import ssl
import asyncio
import uuid
import os

import aiohttp
import pytest
import pytest_asyncio
from cryptography.hazmat.primitives import serialization
from cryptography.hazmat.primitives.serialization import pkcs12
from libadvian.logging import init_logging
from libpvarki.mtlshelp import get_session
from multikeyjwt import Issuer
from yarl import URL


init_logging(logging.DEBUG)
LOGGER = logging.getLogger(__name__)
CA_PATH = Path(__file__).parent / "testcas"
JWT_PATH = Path(__file__).parent / "testjwts"
DEFAULT_TIMEOUT = aiohttp.ClientTimeout(total=25.0)
OPENAPI_VER = "3.1.0"
API = os.environ.get("RM_API_BASE", "https://localmaeher.dev.pvarki.fi/api")
VER = "v1"


def _mtls_base(api: str) -> str:
    """The mTLS-fronted twin of the RM API base URL"""
    if "localmaeher" in api:
        return api.replace("localmaeher", "mtls.localmaeher")
    return api.replace("https://", "https://mtls.")


MTLS_API = _mtls_base(API)

# Integration-API host per product shortname.
PRODUCT_API_HOSTS = {"tak": "tak", "mtx": "mtx", "matrix": "matrix", "cryptpad": "rmcryptpad"}
PRODUCTS: List[str] = [name.strip() for name in os.environ.get("TEST_PRODUCTS", "").split(",") if name.strip()]
if not PRODUCTS:
    PRODUCTS = sorted(PRODUCT_API_HOSTS)
_UNKNOWN_PRODUCTS = set(PRODUCTS) - set(PRODUCT_API_HOSTS)
if _UNKNOWN_PRODUCTS:
    raise ValueError(f"TEST_PRODUCTS names unknown products: {sorted(_UNKNOWN_PRODUCTS)}")


def product_url(product: str, path: str) -> str:
    """URL of an endpoint on a product's integration API, eg product_url("tak", "healthcheck")"""
    base = URL(API)
    return f"{base.with_host(f'{PRODUCT_API_HOSTS[product]}.{base.host}')}/{VER}/{path.lstrip('/')}"


if platform.system() == "Windows":
    # Workaround for 'RuntimeError: Event Loop is closed'
    # https://github.com/encode/httpx/issues/914
    asyncio.set_event_loop_policy(asyncio.WindowsSelectorEventLoopPolicy())  # type: ignore[attr-defined]


def new_testcas_session() -> aiohttp.ClientSession:
    """aiohttp session trusting the deployment CA, for use outside a fixture"""
    ssl_ctx = ssl.create_default_context(ssl.Purpose.SERVER_AUTH)
    LOGGER.info("Loading local CA certs from {}".format(CA_PATH))
    for cafile in CA_PATH.glob("*ca*.pem"):
        if not cafile.is_file():
            continue
        LOGGER.debug("Adding cert {}".format(cafile))
        ssl_ctx.load_verify_locations(str(cafile))
    return aiohttp.ClientSession(connector=aiohttp.TCPConnector(ssl=ssl_ctx))


@pytest_asyncio.fixture
async def session_with_testcas() -> AsyncGenerator[aiohttp.ClientSession, None]:
    """aiohttp session with the mkcert CA enabled"""
    async with new_testcas_session() as session:
        yield session


@pytest.fixture(scope="session")
def tp_issuer() -> Issuer:
    """Issuer initialized with miniwerk key"""
    keyfile = JWT_PATH / "miniwerk.key"
    issuer = Issuer(
        privkeypath=keyfile,
        keypasswd=None,
    )
    return issuer


@pytest_asyncio.fixture
async def session_with_tpjwt(
    session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer
) -> AsyncGenerator[aiohttp.ClientSession, None]:
    """Add 'tilauspalvelu' single use JWT to session"""
    session = session_with_testcas
    token = tp_issuer.issue(
        {
            "sub": "tpadminsession",
            "anon_admin_session": True,
            "nonce": str(uuid.uuid4()),
        }
    )
    session.headers.update({"Authorization": f"Bearer {token}"})
    yield session


@pytest_asyncio.fixture
async def admin_jwt_session(
    session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer
) -> AsyncGenerator[aiohttp.ClientSession, None]:
    """JWT session for existing test user (seeded by `rasenmaeher_api addtestusers` in test:setup)"""
    session = session_with_testcas
    token = tp_issuer.issue(
        {
            "sub": "pyteststuff",
        }
    )
    session.headers.update({"Authorization": f"Bearer {token}"})
    yield session


@pytest_asyncio.fixture
async def session_with_invalid_tpjwt(
    session_with_testcas: aiohttp.ClientSession, tp_issuer: Issuer
) -> AsyncGenerator[aiohttp.ClientSession, None]:
    """Add 'tilauspalvelu' single use JWT to session"""
    session = session_with_testcas
    token = tp_issuer.issue(
        {
            "sub": "invalidasdfar33",
            "anon_admin_session": True,
            "nonce": str(uuid.uuid4()),
        }
    )
    session.headers.update({"Authorization": f"Bearer {token}"})
    yield session


def random_call_sign() -> str:
    """Return random work_id"""
    ret = "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(6))
    ret += "_"
    ret += "".join(random.choice(string.ascii_uppercase + string.digits) for _ in range(2))
    return ret


@pytest.fixture
def call_sign_generator() -> str:
    """Return random work_id"""
    return random_call_sign()


class EnrolledUser(NamedTuple):
    """An approved user with their PFX bundle and enrollment JWT"""

    callsign: str
    pfx: bytes
    jwt: str


def _write_pfx_pem(pfx_bytes: bytes, callsign: str, keypath: Path, certpath: Path) -> None:
    """Split a PFX (passphrase is the callsign) into the PEM key/cert pair get_session wants"""
    pfxdata = pkcs12.load_pkcs12(pfx_bytes, callsign.encode("utf-8"))
    assert pfxdata.key
    keypath.write_bytes(
        pfxdata.key.private_bytes(
            encoding=serialization.Encoding.PEM,
            format=serialization.PrivateFormat.TraditionalOpenSSL,
            encryption_algorithm=serialization.NoEncryption(),
        )
    )
    assert pfxdata.cert
    certpath.write_bytes(pfxdata.cert.certificate.public_bytes(encoding=serialization.Encoding.PEM))


MTLSSessionFactory = Callable[[bytes, str], Awaitable[Tuple[aiohttp.ClientSession, str]]]


@pytest_asyncio.fixture
async def mtls_session_factory(tmp_path: Path) -> AsyncGenerator[MTLSSessionFactory, None]:
    """Build mTLS sessions from PFX bundles, yielding (session, mtls api base). Closed at teardown"""
    async with AsyncExitStack() as stack:
        created = 0

        async def _factory(pfx_bytes: bytes, callsign: str) -> Tuple[aiohttp.ClientSession, str]:
            nonlocal created
            created += 1
            keypath = tmp_path / f"mtls_{created}.key"
            certpath = tmp_path / f"mtls_{created}.cert"
            _write_pfx_pem(pfx_bytes, callsign, keypath, certpath)
            session = await stack.enter_async_context(get_session((certpath, keypath), CA_PATH))
            return session, MTLS_API

        yield _factory


async def enroll_user(client: aiohttp.ClientSession, issuer: Issuer) -> EnrolledUser:
    """invite -> enroll -> accept -> fetch PFX, approved by the seeded pyteststuff admin"""
    admin_headers = {"Authorization": f"Bearer {issuer.issue({'sub': 'pyteststuff'})}"}

    resp = await client.post(
        f"{API}/{VER}/enrollment/invitecode/create", headers=admin_headers, timeout=DEFAULT_TIMEOUT
    )
    resp.raise_for_status()
    invite_code = (await resp.json())["invite_code"]

    resp = await client.post(
        f"{API}/{VER}/enrollment/invitecode/enroll",
        json={"invite_code": invite_code, "callsign": random_call_sign()},
        timeout=DEFAULT_TIMEOUT,
    )
    resp.raise_for_status()
    enrollment = await resp.json()

    resp = await client.post(
        f"{API}/{VER}/enrollment/accept",
        json={"callsign": enrollment["callsign"], "approvecode": enrollment["approvecode"]},
        headers=admin_headers,
        timeout=DEFAULT_TIMEOUT,
    )
    resp.raise_for_status()

    resp = await client.get(
        f"{API}/{VER}/enduserpfx/{enrollment['callsign']}.pfx",
        headers={"Authorization": f"Bearer {enrollment['jwt']}"},
        timeout=DEFAULT_TIMEOUT,
    )
    resp.raise_for_status()
    return EnrolledUser(callsign=enrollment["callsign"], pfx=await resp.read(), jwt=enrollment["jwt"])


@pytest_asyncio.fixture
async def fresh_enrolled_user(tp_issuer: Issuer) -> EnrolledUser:
    """A brand new approved user. Use this when the test mutates or revokes them"""
    async with new_testcas_session() as client:
        return await enroll_user(client, tp_issuer)


_SHARED_USER: Optional[EnrolledUser] = None


@pytest_asyncio.fixture
async def enrolled_user(tp_issuer: Issuer) -> EnrolledUser:
    """An approved user enrolled once per test session. Read-only: do not revoke them"""
    global _SHARED_USER  # pylint: disable=W0603
    if _SHARED_USER is None:
        async with new_testcas_session() as client:
            _SHARED_USER = await enroll_user(client, tp_issuer)
    return _SHARED_USER


# FIXME: rename this, or if only needed in one test file=module, move it there
@pytest.fixture
def testdata() -> Dict[str, str]:
    """Return values needed for tests"""
    return {
        "permit_str": "PaulinTaikaKaulinOnKaunis_PaulisMagicPinIsBuuutiful!11!1",
        "user_hash": "PerPerPerjantaiPulloParisee",
    }


# FIXME: if duplicate firstuser, it returns only HTTP Error 500
@pytest.fixture
def error_messages() -> Dict[str, str]:
    """Return values needed for verifying error messages in tests"""
    return {
        "NO_USERS_FOUND": "No users found...",
        "FIRSTUSER_API_IS_DISABLED": "/firstuser API is disabled",
        "NOT_FOUND": "Not Found",
        "INVITECODE_NOT_VALID": "Invite code not found",
        "WORK_ID_NOT_FOUND": "Not found",
        "EXTRA_FIELDS": "Extra inputs are not permitted",
        "FIELD_REQUIRED": "Field required",
        "VALUE_MISSING": "missing",
        "BODY_TEMP_ADMIN_CODE": "body temp_admin_code",
        "BODY_INVITE_CODE": "body invite_code",
        "FORBIDDEN": "Forbidden",
        "CODE_ALREADY_USED": "Code already used",
        "INVITECODE_TAKEN": "Error. callsign/callsign already taken.",
    }
