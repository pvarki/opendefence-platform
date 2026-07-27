"""Tests product integration apis for each deployed product"""

from typing import Any, Dict, List
import logging
import warnings

import aiohttp
import pytest
import pytest_asyncio
from ..conftest import DEFAULT_TIMEOUT, API, VER, VER_V2, PRODUCTS, EnrolledUser, MTLSSessionFactory, product_url

LOGGER = logging.getLogger(__name__)

LANGUAGES = ("fi", "en", "sv")
REQUIRED_LANGUAGE = "en"


@pytest_asyncio.fixture
async def user_mtls_client(
    enrolled_user: EnrolledUser, mtls_session_factory: MTLSSessionFactory
) -> aiohttp.ClientSession:
    """mTLS session for an approved user"""
    session, _ = await mtls_session_factory(enrolled_user.pfx, enrolled_user.callsign)
    return session


@pytest.mark.asyncio
@pytest.mark.parametrize("product", PRODUCTS)
async def test_product_healthcheck(user_mtls_client: aiohttp.ClientSession, product: str) -> None:
    """Tests that we can call product healthcheck directly"""
    url = product_url(product, "healthcheck")
    LOGGER.debug("Fetching {}".format(url))
    response = await user_mtls_client.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug("payload={}".format(payload))
    assert payload["healthy"] is True


@pytest.mark.asyncio
async def test_healthcheck_services(session_with_testcas: aiohttp.ClientSession) -> None:
    """Tests that RM reports every product healthy"""
    url = f"{API}/{VER}/healthcheck/services"
    LOGGER.debug("Fetching {}".format(url))
    response = await session_with_testcas.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug("payload={}".format(payload))
    # 200 when all_ok is False, body is the signal
    for product in PRODUCTS:
        assert product in payload["products"], f"{product} missing from the manifest fan-out"
        assert payload["products"][product] is True, f"{product} reported unhealthy"
    assert payload["all_ok"] is True


@pytest.mark.asyncio
@pytest.mark.parametrize("language", LANGUAGES)
async def test_descriptions_cover_every_product(session_with_testcas: aiohttp.ClientSession, language: str) -> None:
    """Tests that every product returns a description"""
    url = f"{API}/{VER_V2}/descriptions/{language}"
    LOGGER.debug("Fetching {}".format(url))
    response = await session_with_testcas.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload: List[Dict[str, Any]] = await response.json()
    LOGGER.debug("payload={}".format(payload))

    by_shortname = {desc["shortname"]: desc for desc in payload}
    missing = sorted(set(PRODUCTS) - set(by_shortname))
    if language == REQUIRED_LANGUAGE:
        assert not missing, f"no {language} description from: {', '.join(missing)}"
    elif missing:
        warnings.warn(f"no {language} description from: {', '.join(missing)}", stacklevel=2)

    # Products are expected to fall back rather than 404, warn about missing localisation.
    if untranslated := sorted(name for name, desc in by_shortname.items() if desc["language"] != language):
        warnings.warn(f"{language} requested but served another language by: {', '.join(untranslated)}", stacklevel=2)


@pytest.mark.asyncio
@pytest.mark.parametrize("product", PRODUCTS)
async def test_description_per_product(session_with_testcas: aiohttp.ClientSession, product: str) -> None:
    """Tests that we can get a single product's description"""
    url = f"{API}/{VER_V2}/descriptions/{product}/{REQUIRED_LANGUAGE}"
    LOGGER.debug("Fetching {}".format(url))
    response = await session_with_testcas.get(url, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    payload = await response.json()
    LOGGER.debug("payload={}".format(payload))

    assert payload is not None, f"RM could not reach {product}"
    assert payload["shortname"] == product
