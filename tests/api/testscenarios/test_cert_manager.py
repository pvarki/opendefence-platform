"""OCSP responder and cert-manager backend tests."""

import asyncio
import base64
import logging
import secrets
from datetime import UTC, datetime, timedelta

import aiohttp
import pytest
import pytest_asyncio
from cryptography import x509
from cryptography.hazmat.primitives import hashes, serialization
from cryptography.hazmat.primitives.asymmetric import ec, rsa
from cryptography.hazmat.primitives.serialization import pkcs12
from cryptography.x509 import ocsp
from cryptography.x509.oid import AuthorityInformationAccessOID, ExtendedKeyUsageOID, NameOID
from multikeyjwt import Issuer
from yarl import URL

from ..conftest import API, CA_PATH, DEFAULT_TIMEOUT, VER, EnrolledUser, enroll_user, new_testcas_session

LOGGER = logging.getLogger(__name__)

_MODULE_USER: EnrolledUser | None = None


@pytest_asyncio.fixture
async def module_user(tp_issuer: Issuer) -> EnrolledUser:
    """The user this module inspects and finally revokes, enrolled once per run"""
    global _MODULE_USER
    if _MODULE_USER is None:
        async with new_testcas_session() as client:
            _MODULE_USER = await enroll_user(client, tp_issuer)
    return _MODULE_USER


def _leaf_and_issuer(pfx_bytes: bytes, password: str) -> tuple[x509.Certificate, x509.Certificate]:
    """Load a PFX and return (leaf cert, its issuer cert) from the bundled chain or the CA dir"""
    data = pkcs12.load_pkcs12(pfx_bytes, password.encode("utf-8"))
    assert data.cert
    leaf = data.cert.certificate
    candidates = [pc.certificate for pc in data.additional_certs]
    for cafile in CA_PATH.glob("*ca*.pem"):
        candidates.extend(x509.load_pem_x509_certificates(cafile.read_bytes()))
    for cand in candidates:
        if cand.subject == leaf.issuer:
            return leaf, cand
    raise AssertionError("issuer certificate not found in PFX chain or CA bundle")


@pytest.fixture
def leaf_and_issuer(module_user: EnrolledUser) -> tuple[x509.Certificate, x509.Certificate]:
    """(leaf, issuer) for the enrolled user"""
    return _leaf_and_issuer(module_user.pfx, module_user.callsign)


def _ocsp_der(
    leaf: x509.Certificate,
    issuer: x509.Certificate,
    nonce: bytes = b"",
    algorithm: hashes.HashAlgorithm | None = None,
) -> bytes:
    """Build a DER OCSP request for leaf/issuer, optionally with a nonce extension"""
    builder = ocsp.OCSPRequestBuilder().add_certificate(leaf, issuer, algorithm or hashes.SHA256())
    if nonce:
        builder = builder.add_extension(x509.OCSPNonce(nonce), critical=False)
    return builder.build().public_bytes(serialization.Encoding.DER)


async def _post_ocsp_raw(session: aiohttp.ClientSession, der: bytes) -> tuple[aiohttp.ClientResponse, bytes]:
    """POST a DER OCSP request, return (http response, raw body)"""
    resp = await session.post(
        f"{API}/{VER}/ocsp",
        data=der,
        headers={"Content-Type": "application/ocsp-request"},
        timeout=DEFAULT_TIMEOUT,
    )
    return resp, await resp.read()


async def _post_ocsp(session: aiohttp.ClientSession, der: bytes) -> tuple[aiohttp.ClientResponse, ocsp.OCSPResponse]:
    """POST a DER OCSP request, return (http response, parsed OCSP response)"""
    resp, body = await _post_ocsp_raw(session, der)
    return resp, ocsp.load_der_ocsp_response(body)


async def _get_ocsp(session: aiohttp.ClientSession, der: bytes) -> tuple[aiohttp.ClientResponse, ocsp.OCSPResponse]:
    """GET an OCSP request (base64 DER in the path), return (http response, parsed OCSP response)"""
    # Raw base64 in the path: its alphabet (A-Za-z0-9+/=) is path-safe and the route captures
    # slashes; percent-encoding the '/' to %2F instead gets rejected as an encoded slash by the ingress.
    b64 = base64.b64encode(der).decode("ascii")
    resp = await session.get(URL(f"{API}/{VER}/ocsp/{b64}", encoded=True), timeout=DEFAULT_TIMEOUT)
    resp.raise_for_status()
    return resp, ocsp.load_der_ocsp_response(await resp.read())


def _make_foreign_cert() -> x509.Certificate:
    """Self-signed EC cert from a CA we don't control, for the UNAUTHORIZED case"""
    key = ec.generate_private_key(ec.SECP256R1())
    name = x509.Name([x509.NameAttribute(NameOID.COMMON_NAME, "foreign-test-ca")])
    return (
        x509.CertificateBuilder()
        .subject_name(name)
        .issuer_name(name)
        .public_key(key.public_key())
        .serial_number(x509.random_serial_number())
        .not_valid_before(datetime.now(UTC) - timedelta(days=1))
        .not_valid_after(datetime.now(UTC) + timedelta(days=1))
        .sign(key, hashes.SHA256())
    )


@pytest.mark.asyncio
async def test_1_enduser_pfx_is_complete(module_user: EnrolledUser) -> None:
    """The enrolled user's PFX (containing the cert-manager-issued cert) has both key and cert"""
    pfxdata = pkcs12.load_pkcs12(module_user.pfx, module_user.callsign.encode("utf-8"))
    assert pfxdata.key
    assert pfxdata.cert


@pytest.mark.asyncio
async def test_2_cert_manager_issued_properties(
    module_user: EnrolledUser, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """The cert-manager backend issues a client cert for the callsign, chained to the intermediate CA"""
    leaf, issuer = leaf_and_issuer
    # Raises InvalidSignature if the issuer did not actually sign the leaf
    leaf.verify_directly_issued_by(issuer)
    assert leaf.issuer != leaf.subject  # issued by a CA, not self-signed

    # Signed by the intermediate, never root
    issuer_cn = issuer.subject.get_attributes_for_oid(NameOID.COMMON_NAME)[0].value
    assert isinstance(issuer_cn, str) and issuer_cn.endswith("Intermediate CA")

    common_names = leaf.subject.get_attributes_for_oid(NameOID.COMMON_NAME)
    assert common_names and common_names[0].value == module_user.callsign

    eku = leaf.extensions.get_extension_for_class(x509.ExtendedKeyUsage).value
    assert ExtendedKeyUsageOID.CLIENT_AUTH in eku
    assert leaf.extensions.get_extension_for_class(x509.KeyUsage).value.digital_signature

    pubkey = leaf.public_key()
    assert isinstance(pubkey, rsa.RSAPublicKey)
    assert pubkey.key_size == 4096

    # RM_CERT_MANAGER_CERT_DURATION defaults to 8760h; allow a day of slack either way
    lifetime = leaf.not_valid_after_utc - leaf.not_valid_before_utc
    assert timedelta(days=364) <= lifetime <= timedelta(days=366), f"unexpected lifetime {lifetime}"


@pytest.mark.asyncio
async def test_3_cert_advertises_ocsp_responder(
    leaf_and_issuer: tuple[x509.Certificate, x509.Certificate],
) -> None:
    """The issued cert carries the AIA OCSP URL from the ClusterIssuer's ocspServers"""
    leaf, _ = leaf_and_issuer
    aia = leaf.extensions.get_extension_for_class(x509.AuthorityInformationAccess).value
    ocsp_urls = [desc.access_location.value for desc in aia if desc.access_method == AuthorityInformationAccessOID.OCSP]
    LOGGER.debug(f"AIA OCSP URLs: {ocsp_urls}")
    # Without this the in-cluster consumers (Keycloak, TAK) cannot discover the responder
    assert ocsp_urls, "no OCSP responder in the AIA extension"
    assert any(str(url).endswith(f"/api/{VER}/ocsp") for url in ocsp_urls)


@pytest.mark.asyncio
async def test_3_1_ca_files_are_published(
    leaf_and_issuer: tuple[x509.Certificate, x509.Certificate],
) -> None:
    """The CA files are published so a browser can be made to trust the deployment

    Without a trusted CA the browser rejects every platform certificate. A warning can
    be click-through accepted for a page, but not for a background fetch, so things
    like Element's homeserver discovery fail with a misleading error.
    """
    # Same three files, at the same URLs, the compose deployment writes into /ca_public
    # via cfssl-init.sh, so instructions and tooling work against either deployment.
    base = f"{URL(API).origin()}/ca/public"
    fetched: dict[str, list[x509.Certificate]] = {}
    async with new_testcas_session() as client:
        for name in ("ca_chain.pem", "intermediate_ca.pem", "root_ca.pem"):
            resp = await client.get(f"{base}/{name}", timeout=DEFAULT_TIMEOUT)
            resp.raise_for_status()
            ctype = resp.headers.get("content-type", "")
            body = await resp.text()
            LOGGER.debug(f"{name}: content-type={ctype} bytes={len(body)}")
            # The UI is a SPA whose catch-all answers unknown paths with index.html and
            # a 200, so a status-only check would pass with nothing published at all.
            assert "BEGIN CERTIFICATE" in body, f"{name} is not a PEM, got: {body[:120]!r}"
            # Offered as a certificate by the browser rather than rendered as text.
            assert "x509" in ctype, f"{name} has unexpected content-type {ctype!r}"
            fetched[name] = x509.load_pem_x509_certificates(body.encode("utf-8"))

    chain, intermediate, root = (fetched[k] for k in ("ca_chain.pem", "intermediate_ca.pem", "root_ca.pem"))
    assert len(intermediate) == 1, "intermediate_ca.pem should hold exactly one certificate"
    assert len(root) == 1, "root_ca.pem should hold exactly one certificate"
    # cfssl-init.sh writes `cat intermediate root`, so order is part of the contract.
    assert [c.subject for c in chain] == [intermediate[0].subject, root[0].subject], (
        f"chain is not intermediate+root: {[c.subject.rfc4514_string() for c in chain]}"
    )
    assert root[0].subject == root[0].issuer, "root_ca.pem is not self-signed"

    # The published chain must be the one actually in use. `task up` mints a fresh CA,
    # so a stale bundle here would be trusted and still fail every connection.
    _leaf, issuer = leaf_and_issuer
    served_subjects = {c.subject.rfc4514_string() for c in chain}
    assert issuer.subject.rfc4514_string() in served_subjects, (
        f"the CA that signed the user cert is not in the published chain: "
        f"{issuer.subject.rfc4514_string()} not in {served_subjects}"
    )


@pytest.mark.asyncio
async def test_4_ocsp_good(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """OCSP reports GOOD for the active enrolled user's certificate"""
    leaf, issuer = leaf_and_issuer
    resp, ocsp_resp = await _post_ocsp(session_with_testcas, _ocsp_der(leaf, issuer))
    resp.raise_for_status()
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    assert ocsp_resp.certificate_status == ocsp.OCSPCertStatus.GOOD
    assert ocsp_resp.serial_number == leaf.serial_number


@pytest.mark.asyncio
async def test_5_ocsp_signature_valid(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """The OCSP response is signed by the issuing (intermediate) CA"""
    leaf, issuer = leaf_and_issuer
    _, ocsp_resp = await _post_ocsp(session_with_testcas, _ocsp_der(leaf, issuer))
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    issuer_pubkey = issuer.public_key()
    assert isinstance(issuer_pubkey, ec.EllipticCurvePublicKey)
    assert ocsp_resp.signature_hash_algorithm is not None
    # verify() raises InvalidSignature on mismatch
    issuer_pubkey.verify(
        ocsp_resp.signature,
        ocsp_resp.tbs_response_bytes,
        ec.ECDSA(ocsp_resp.signature_hash_algorithm),
    )


@pytest.mark.asyncio
async def test_6_ocsp_get_post_equivalence(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """OCSP over GET (base64) matches OCSP over POST"""
    der = _ocsp_der(*leaf_and_issuer)
    _, via_post = await _post_ocsp(session_with_testcas, der)
    _, via_get = await _get_ocsp(session_with_testcas, der)
    assert via_get.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    assert via_get.certificate_status == via_post.certificate_status == ocsp.OCSPCertStatus.GOOD
    # Same subject and same responder; thisUpdate is derived from now() per request so it will differ
    assert via_get.serial_number == via_post.serial_number
    assert via_get.responder_key_hash == via_post.responder_key_hash
    assert via_get.issuer_key_hash == via_post.issuer_key_hash


@pytest.mark.asyncio
async def test_7_ocsp_nonce_echo(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """A request nonce is echoed back and the response is marked non-cacheable"""
    leaf, issuer = leaf_and_issuer
    nonce = secrets.token_bytes(16)
    resp, ocsp_resp = await _post_ocsp(session_with_testcas, _ocsp_der(leaf, issuer, nonce=nonce))
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    echoed = ocsp_resp.extensions.get_extension_for_class(x509.OCSPNonce).value.nonce
    assert echoed == nonce
    assert resp.headers.get("Cache-Control") == "no-store"


@pytest.mark.asyncio
async def test_8_ocsp_unknown_serial(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """A serial not issued by us resolves to UNKNOWN"""
    real = ocsp.load_der_ocsp_request(_ocsp_der(*leaf_and_issuer))
    der = (
        ocsp.OCSPRequestBuilder()
        .add_certificate_by_hash(real.issuer_name_hash, real.issuer_key_hash, secrets.randbits(63), hashes.SHA256())
        .build()
        .public_bytes(serialization.Encoding.DER)
    )
    _, ocsp_resp = await _post_ocsp(session_with_testcas, der)
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    assert ocsp_resp.certificate_status == ocsp.OCSPCertStatus.UNKNOWN


@pytest.mark.asyncio
async def test_9_ocsp_unauthorized_foreign_ca(session_with_testcas: aiohttp.ClientSession) -> None:
    """A request about a certificate from a foreign CA is UNAUTHORIZED"""
    foreign = _make_foreign_cert()
    _, ocsp_resp = await _post_ocsp(session_with_testcas, _ocsp_der(foreign, foreign))
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.UNAUTHORIZED


@pytest.mark.asyncio
async def test_10_ocsp_malformed(session_with_testcas: aiohttp.ClientSession) -> None:
    """Garbage in the request body yields MALFORMED_REQUEST"""
    resp, body = await _post_ocsp_raw(session_with_testcas, b"this is not a proper OCSP request")
    try:
        ocsp_resp = ocsp.load_der_ocsp_response(body)
    except ValueError:
        # An HTTP-level error body instead of a signed OCSP response
        pytest.fail(f"responder returned a non-OCSP body (HTTP {resp.status}): {body[:200]!r}")
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.MALFORMED_REQUEST


@pytest.mark.asyncio
async def test_11_ocsp_cache_headers(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """Without a nonce the response is cacheable until nextUpdate"""
    resp, ocsp_resp = await _post_ocsp(session_with_testcas, _ocsp_der(*leaf_and_issuer))
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    # max-age is computed against now() from RM_OCSP_RESPONSE_VALIDITY
    assert "max-age=" in (resp.headers.get("Cache-Control") or "")
    for header in ("Expires", "Last-Modified", "ETag"):
        assert resp.headers.get(header), f"missing {header}"
    assert ocsp_resp.next_update_utc is not None
    assert ocsp_resp.this_update_utc is not None
    assert ocsp_resp.next_update_utc > ocsp_resp.this_update_utc


@pytest.mark.asyncio
async def test_12_ocsp_nonce_too_large(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """A nonce over the RFC 8954 32-byte maximum is rejected"""
    leaf, issuer = leaf_and_issuer
    der = _ocsp_der(leaf, issuer, nonce=secrets.token_bytes(33))
    _, ocsp_resp = await _post_ocsp(session_with_testcas, der)
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.MALFORMED_REQUEST


@pytest.mark.asyncio
async def test_13_ocsp_sha1_certid(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """SHA-1 CertIDs are still answered; many clients default to them"""
    leaf, issuer = leaf_and_issuer
    der = _ocsp_der(leaf, issuer, algorithm=hashes.SHA1())  # nosec B303
    _, ocsp_resp = await _post_ocsp(session_with_testcas, der)
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
    assert ocsp_resp.certificate_status == ocsp.OCSPCertStatus.GOOD
    assert ocsp_resp.serial_number == leaf.serial_number


@pytest.mark.asyncio
async def test_14_ocsp_unsupported_certid_hash(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """Only sha1/sha256 CertIDs are precomputed, anything else is UNAUTHORIZED"""
    der = _ocsp_der(*leaf_and_issuer, algorithm=hashes.SHA384())
    _, ocsp_resp = await _post_ocsp(session_with_testcas, der)
    assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.UNAUTHORIZED


@pytest.mark.asyncio
async def test_15_revoke_user(module_user: EnrolledUser, admin_jwt_session: aiohttp.ClientSession) -> None:
    """Admin revokes (deletes) the user, test_16 then checks OCSP caught up"""
    client = admin_jwt_session
    url = f"{API}/{VER}/people/{module_user.callsign}"
    resp = await client.delete(url, timeout=DEFAULT_TIMEOUT)
    resp.raise_for_status()
    payload = await resp.json()
    assert payload["success"]


@pytest.mark.asyncio
async def test_16_ocsp_revoked(
    session_with_testcas: aiohttp.ClientSession, leaf_and_issuer: tuple[x509.Certificate, x509.Certificate]
) -> None:
    """After revocation OCSP reports REVOKED with a reason and timestamp"""
    der = _ocsp_der(*leaf_and_issuer)
    ocsp_resp = None
    for _ in range(5):
        _, ocsp_resp = await _post_ocsp(session_with_testcas, der)
        assert ocsp_resp.response_status == ocsp.OCSPResponseStatus.SUCCESSFUL
        if ocsp_resp.certificate_status == ocsp.OCSPCertStatus.REVOKED:
            break
        await asyncio.sleep(1.0)
    assert ocsp_resp is not None
    assert ocsp_resp.certificate_status == ocsp.OCSPCertStatus.REVOKED
    assert ocsp_resp.revocation_time_utc is not None
    assert ocsp_resp.revocation_reason == x509.ReasonFlags.privilege_withdrawn
