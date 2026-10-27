"""The SCEP responder answers on the public host through the Traefik ingress"""

import aiohttp
import pytest

from .conftest import API, DEFAULT_TIMEOUT

SCEP = API.removesuffix("/api") + "/scep"


@pytest.mark.asyncio
async def test_scep_capabilities(
    session_with_testcas: aiohttp.ClientSession,
) -> None:
    """GetCACaps reaches the responder, so the route, middlewares and mesh policy let it through"""
    response = await session_with_testcas.get(SCEP, params={"operation": "GetCACaps"}, timeout=DEFAULT_TIMEOUT)
    response.raise_for_status()
    caps = (await response.text()).split()
    assert "POSTPKIOperation" in caps
    assert "SHA-256" in caps
