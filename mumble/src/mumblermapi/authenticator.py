"""Murmur's authentication decisions, independent of Ice"""

from __future__ import annotations

import logging
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Protocol

from .identity import CertVerifier, Identity, IdentityError, bind, parse_username
from .ocsp import OcspUnavailable
from .userids import UserIds

LOGGER = logging.getLogger(__name__)

# Murmur's ServerAuthenticator return codes
REJECT = -1
UNKNOWN = -2


class RevocationCheck(Protocol):
    """Answers whether a verified certificate is revoked"""

    def is_revoked(self, identity: Identity, now: datetime) -> bool:
        """True when revoked; raises OcspUnavailable when it cannot tell"""


def _utcnow() -> datetime:
    return datetime.now(UTC)


class Authenticator:
    """Accepts a connection only on a valid, unrevoked platform certificate whose CN is the username's callsign"""

    def __init__(
        self,
        verifier: CertVerifier,
        revocation: RevocationCheck,
        ids: UserIds,
        clock: Callable[[], datetime] = _utcnow,
    ) -> None:
        self._verifier = verifier
        self._revocation = revocation
        self._ids = ids
        self._clock = clock

    def refusal(self, name: str, certificates: list[bytes]) -> str | None:
        """Why this connection must not be in, or None when it may"""
        now = self._clock()
        try:
            username = parse_username(name)
            identity = self._verifier.verify(certificates, now)
            bind(username, identity)
            if self._revocation.is_revoked(identity, now):
                return "certificate revoked"
        except (IdentityError, OcspUnavailable) as exc:
            return str(exc)
        return None

    def authenticate(self, name: str, certificates: list[bytes]) -> int:
        """Murmur's authenticate(): a user id, or REJECT"""
        reason = self.refusal(name, certificates)
        if reason is not None:
            LOGGER.warning("Refused %r: %s", name, reason)
            return REJECT
        user_id = self._ids.get_or_assign(name)
        LOGGER.info("Accepted %r as user %d", name, user_id)
        return user_id

    def name_to_id(self, name: str) -> int:
        """Murmur's nameToId(): our id, or UNKNOWN"""
        user_id = self._ids.id_for(name)
        return UNKNOWN if user_id is None else user_id

    def id_to_name(self, user_id: int) -> str:
        """Murmur's idToName(): our name, or "" when the id is not ours"""
        return self._ids.name_for(user_id) or ""
