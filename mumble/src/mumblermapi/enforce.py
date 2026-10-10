"""Who may use which Units/ net, as Murmur ACLs, and the connected sessions that break the rules"""

from __future__ import annotations

from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from typing import Any

from .channels import ExistingChannel
from .identity import IdentityError, normalize_callsign, parse_username
from .policy import Policy, Unit

# Murmur ACL bits a restricted net keeps for its members. Traverse stays, so everyone still sees the tree.
ENTER, SPEAK, WHISPER, TEXT_MESSAGE, MAKE_TEMP_CHANNEL, LISTEN = 0x04, 0x08, 0x100, 0x200, 0x400, 0x800
MEMBERS_ONLY = ENTER | SPEAK | WHISPER | TEXT_MESSAGE | MAKE_TEMP_CHANNEL | LISTEN
MEMBERS_GROUP = "members"

# A channel's own ACL, as getACL() reports it once inherited entries are dropped:
# (inherit, ((applyHere, applySubs, userid, group, allow, deny), ...), ((name, inherit, inheritable, add, remove), ...))
AclRule = tuple[bool, bool, int, str, int, int]
AclGroup = tuple[str, bool, bool, tuple[int, ...], tuple[int, ...]]
Acl = tuple[bool, tuple[AclRule, ...], tuple[AclGroup, ...]]
OPEN: Acl = (True, (), ())


def members_only(user_ids: Iterable[int]) -> Acl:
    """Everyone is denied, then the channel's own members group is allowed; sub-channels inherit both.

    The group is defined on the channel with inherit off, so in a restricted sub-net the name resolves to that
    sub-net's own group, which already holds the parent's members.
    """
    return (
        True,
        ((True, True, -1, "all", 0, MEMBERS_ONLY), (True, True, -1, MEMBERS_GROUP, MEMBERS_ONLY, 0)),
        ((MEMBERS_GROUP, False, True, tuple(sorted(user_ids)), ()),),
    )


def acl_of(acls: Iterable[Any], groups: Iterable[Any], inherit: bool) -> Acl:
    """A channel's own ACL from Murmur's getACL() answer, comparable with members_only() and OPEN"""
    return (
        inherit,
        tuple((a.applyHere, a.applySubs, a.userid, a.group, a.allow, a.deny) for a in acls if not a.inherited),
        tuple(
            sorted(
                (g.name, g.inherit, g.inheritable, tuple(sorted(g.add)), tuple(sorted(g.remove)))
                for g in groups
                if not g.inherited
            )
        ),
    )


def callsign_of(name: str) -> str | None:
    """The callsign in a Mumble username, in username form"""
    try:
        return parse_username(name).callsign
    except IdentityError:
        return None


@dataclass(frozen=True)
class Access:
    """The policy mapped onto Murmur's channel ids"""

    acls: dict[int, Acl]  # every permanent channel under Units/: the ACL it must have
    admitted: dict[int, frozenset[str]]  # every channel inside a restricted net: callsigns (username form) let in


def plan(units: tuple[Unit, ...], channels: list[ExistingChannel], root: int, names: Mapping[str, int]) -> Access:
    """What Murmur should enforce. names maps every username the authenticator has seen to its user id.

    A net with members admits them and everyone its restricted parent nets admit, so platoon members can use
    their squads' nets. A net without members has no rules of its own and inherits its parent's.
    """
    index = {(c.parent, c.name): c.id for c in channels}
    restricted: dict[int, frozenset[str]] = {}

    def walk(units: tuple[Unit, ...], parent: int, inherited: frozenset[str]) -> None:
        for unit in units:
            channel_id = index.get((parent, unit.name))
            if channel_id is None:
                continue  # not created yet
            admitted = frozenset(normalize_callsign(m) for m in unit.members) | inherited
            if unit.members:
                restricted[channel_id] = admitted
            walk(unit.children, channel_id, admitted)

    walk(units, root, frozenset())

    children: dict[int, list[ExistingChannel]] = {}
    for channel in channels:
        children.setdefault(channel.parent, []).append(channel)
    acls: dict[int, Acl] = {}
    admitted: dict[int, frozenset[str]] = {}

    def spread(parent: int, inherited: frozenset[str] | None) -> None:
        for channel in children.get(parent, []):
            here = restricted.get(channel.id, inherited)
            if here is not None:
                admitted[channel.id] = here
            # Temporary channels keep what Murmur gave their creator; the sessions check below covers them.
            if not channel.temporary:
                own = restricted.get(channel.id)
                acls[channel.id] = (
                    OPEN
                    if own is None
                    else members_only(user_id for name, user_id in names.items() if callsign_of(name) in own)
                )
            spread(channel.id, here)

    spread(root, None)
    return Access(acls=acls, admitted=admitted)


def combine(*parts: Access) -> Access:
    """Several branches' rules as one; their channels never overlap"""
    return Access(
        acls={k: v for part in parts for k, v in part.acls.items()},
        admitted={k: v for part in parts for k, v in part.admitted.items()},
    )


@dataclass(frozen=True)
class Session:
    """A connected user"""

    session: int
    name: str
    channel: int


@dataclass(frozen=True)
class Actions:
    """What to do about sessions that break the policy"""

    kick: tuple[int, ...] = ()  # refused callsigns
    move: tuple[int, ...] = ()  # in a net that does not admit them: to the root channel
    unlisten: tuple[tuple[int, int], ...] = ()  # (session, channel) listening to a net that does not admit them


def violations(
    policy: Policy, access: Access, sessions: list[Session], listeners: Mapping[int, Iterable[int]]
) -> Actions:
    """Sessions to kick, move out or stop listening. listeners maps restricted channels to listening sessions.

    Murmur checks ACLs only when someone enters or starts listening, and routes audio to listeners without
    checking again, so whoever lost access since has to be removed here.
    """
    refused = {normalize_callsign(c) for c in policy.refused}
    callsigns = {s.session: callsign_of(s.name) for s in sessions}
    kick = tuple(s.session for s in sessions if callsigns[s.session] in refused)
    move = tuple(
        s.session
        for s in sessions
        if s.session not in kick
        and s.channel in access.admitted
        and callsigns[s.session] not in access.admitted[s.channel]
    )
    unlisten = tuple(
        (session, channel)
        for channel, listening in listeners.items()
        if channel in access.admitted
        for session in listening
        if session not in kick and callsigns.get(session) not in access.admitted[channel]
    )
    return Actions(kick=kick, move=move, unlisten=unlisten)
