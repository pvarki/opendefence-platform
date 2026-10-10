"""Units/ access rules and the sessions that break them"""

from __future__ import annotations

from types import SimpleNamespace

from mumblermapi.channels import ExistingChannel
from mumblermapi.enforce import (
    OPEN,
    Access,
    Actions,
    Session,
    acl_of,
    combine,
    members_only,
    plan,
    refused,
    shadows,
    violations,
)
from mumblermapi.policy import Policy, Unit

CHANNELS = [
    ExistingChannel(0, -1, "Root"),
    ExistingChannel(1, 0, "Units"),
    ExistingChannel(2, 1, "10"),
    ExistingChannel(3, 2, "101"),
    ExistingChannel(4, 2, "102"),
    ExistingChannel(5, 1, "07 TJ"),
    ExistingChannel(6, 2, "huddle", temporary=True),
    ExistingChannel(7, 0, "Teams"),
]
POLICY = Policy(
    version=3,
    refused=frozenset({"CHARLIE 3"}),
    units=(
        Unit(
            1,
            "10",
            members=frozenset({"LEADER"}),
            children=(Unit(2, "101", members=frozenset({"ALPHA 1"})), Unit(3, "102")),
        ),
        Unit(4, "07 TJ"),
        Unit(5, "not yet created", members=frozenset({"LEADER"})),
    ),
)
NAMES = {"LEADER---vs1": 1, "LEADER---vs2": 2, "ALPHA_1---vs1": 3, "BRAVO_2---vs1": 4, "bad name ": 5}


def test_plan() -> None:
    """Members get their nets and their sub-nets; open nets get no rules; temporary channels are left to Murmur"""
    access = plan(POLICY.units, CHANNELS, root=1, names=NAMES)
    assert access.acls == {2: members_only([1, 2]), 3: members_only([1, 2, 3]), 4: OPEN, 5: OPEN}
    assert access.admitted == {
        2: {"LEADER"},
        3: {"LEADER", "ALPHA_1"},
        4: {"LEADER"},
        6: {"LEADER"},
    }


def test_acl_of_matches_what_was_set() -> None:
    """Murmur's answer for a channel set to members_only() compares equal; inherited entries do not count"""
    inherit, rules, groups = members_only([2, 1])
    acls = [
        SimpleNamespace(applyHere=r[0], applySubs=r[1], inherited=False, userid=r[2], group=r[3], allow=r[4], deny=r[5])
        for r in rules
    ]
    acls.insert(
        0, SimpleNamespace(applyHere=True, applySubs=True, inherited=True, userid=-1, group="auth", allow=0x400, deny=0)
    )
    mgroups = [
        SimpleNamespace(name=g[0], inherited=False, inherit=g[1], inheritable=g[2], add=[2, 1], remove=[])
        for g in groups
    ]
    mgroups.append(SimpleNamespace(name="admin", inherited=True, inherit=True, inheritable=True, add=[], remove=[]))
    assert acl_of(acls, mgroups, inherit) == members_only([1, 2])
    assert acl_of([], [], True) == OPEN
    assert acl_of(acls, mgroups, inherit) != members_only([1])


def test_refused() -> None:
    """Revoked or voice-disabled callsigns, in username form, whatever net they are in"""
    sessions = [Session(13, "BRAVO_2---vs2", 5), Session(14, "CHARLIE_3---vs1", 3), Session(15, "bad name ", 0)]
    assert refused(POLICY, sessions) == (14,)


def test_violations() -> None:
    """Sessions leave nets and stop listening to nets that do not admit them"""
    access = plan(POLICY.units, CHANNELS, root=1, names=NAMES)
    sessions = [
        Session(10, "LEADER---vs1", 3),
        Session(11, "ALPHA_1---vs1", 2),
        Session(12, "BRAVO_2---vs1", 6),
        Session(13, "BRAVO_2---vs2", 5),
    ]
    actions = violations(access, sessions, {3: [11, 12, 99], 5: [12]})
    assert actions == Actions(move=((11, 0), (12, 0)), unlisten=((12, 3), (99, 3)))


def test_mission_shadows() -> None:
    """A temporary channel named like a mission net sends subscribers to the net and others to the root"""
    channels = [
        *CHANNELS,
        ExistingChannel(8, 0, "Missions"),
        ExistingChannel(9, 8, "RECON"),
        ExistingChannel(10, 0, "RECON", temporary=True),  # XVoice's stand-in
        ExistingChannel(11, 9, "RECON", temporary=True),  # inside the gated net: fine
        ExistingChannel(12, 0, "OTHER", temporary=True),
    ]
    shadowed = shadows(channels, missions_root=8)
    assert shadowed == {10: 9}
    access = plan((Unit(0, "RECON", members=frozenset({"ALPHA 1"})),), channels, root=8, names=NAMES)
    sessions = [Session(1, "ALPHA_1---vs1", 10), Session(2, "BRAVO_2---vs1", 10), Session(3, "BRAVO_2---vs2", 12)]
    assert violations(access, sessions, {}, shadowed).move == ((1, 9), (2, 0))


def test_mission_nets_admit_subscribers() -> None:
    """A mission net admits its subscribers' every slot; the branches combine without touching each other"""
    channels = [*CHANNELS, ExistingChannel(8, 0, "Missions"), ExistingChannel(9, 8, "RECON")]
    missions = (Unit(0, "RECON", members=frozenset({"ALPHA 1", "BRAVO 2"})),)
    access = combine(
        plan(POLICY.units, channels, root=1, names=NAMES),
        plan(missions, channels, root=8, names=NAMES),
    )
    assert access.acls[9] == members_only([3, 4])
    assert access.admitted[9] == {"ALPHA_1", "BRAVO_2"}
    assert access.acls[2] == members_only([1, 2])


def test_nothing_to_do_without_rules() -> None:
    """A policy from a plan file restricts nobody"""
    assert violations(Access(acls={}, admitted={}), [Session(1, "X---vs1", 2)], {}) == Actions()
