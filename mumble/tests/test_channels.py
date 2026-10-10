"""Channel plan parsing and reconciliation"""

from __future__ import annotations

from pathlib import Path

import pytest

from mumblermapi.channels import (
    ROLES,
    TEAM_COLOURS,
    ChannelPlanError,
    ChannelSpec,
    ExistingChannel,
    desired_tree,
    load_plan,
    parse_plan,
    prune,
    reconcile,
)

PLAN = """
channels:
  - name: 00A TIKE
    description: "Tilannepäivystys"
  - name: 10
    description: "Alfa-joukkue"
    channels:
      - name: 101
        description: "Alfa-Ryhmä1"
      - name: 102
"""


def test_load_plan(tmp_path: Path) -> None:
    """The 2022 schema loads, numeric names included"""
    plan = tmp_path / "channels.yaml"
    plan.write_text(PLAN, encoding="utf-8")
    assert load_plan(plan) == (
        ChannelSpec("00A TIKE", "Tilannepäivystys"),
        ChannelSpec("10", "Alfa-joukkue", (ChannelSpec("101", "Alfa-Ryhmä1"), ChannelSpec("102"))),
    )


@pytest.mark.parametrize(
    ("data", "match"),
    [
        (None, "top-level"),
        ({"nets": []}, "top-level"),
        ({"channels": {}}, "expected a list"),
        ({"channels": ["101"]}, "expected a mapping"),
        ({"channels": [{"description": "x"}]}, "invalid name"),
        ({"channels": [{"name": "a/b"}]}, "invalid name"),
        ({"channels": [{"name": "x" * 101}]}, "invalid name"),
        ({"channels": [{"name": "a", "description": 3}]}, "description"),
        ({"channels": [{"name": "a"}, {"name": "a"}]}, "duplicate"),
        ({"channels": [{"name": "a", "access": "secret"}]}, "access must be"),
        ({"channels": [{"name": "a", "channels": [{"name": True}]}]}, r"channels\[0\]\.channels\[0\]"),
    ],
)
def test_parse_plan_rejects(data: object, match: str) -> None:
    """Malformed plans are refused with a pointer to the problem"""
    with pytest.raises(ChannelPlanError, match=match):
        parse_plan(data)


def test_desired_tree() -> None:
    """Units/ carries the plan and Missions/ TAK's missions; Teams/ and Roles/ are fixed"""
    units, missions, teams, roles = desired_tree((ChannelSpec("10"),), (ChannelSpec("RECON"),))
    assert units == ChannelSpec("Units", "Organisation nets", (ChannelSpec("10"),))
    assert missions.name == "Missions" and missions.children == (ChannelSpec("RECON"),)
    assert desired_tree(())[1].children == ()
    assert [c.name for c in teams.children] == list(TEAM_COLOURS)
    assert len(TEAM_COLOURS) == 14
    assert [c.name for c in roles.children] == list(ROLES)


class FakeServer:
    """An in-memory Murmur channel list; 0 is the root"""

    def __init__(self, existing: list[ExistingChannel] | None = None) -> None:
        self.existing = existing or []
        self.descriptions: dict[int, str] = {}

    def channels(self) -> list[ExistingChannel]:
        return [ExistingChannel(0, -1, "Root"), *self.existing]

    def add_channel(self, name: str, parent: int, description: str) -> int:
        channel_id = len(self.existing) + 1
        self.existing.append(ExistingChannel(channel_id, parent, name, description=description))
        self.descriptions[channel_id] = description
        return channel_id

    def set_description(self, channel_id: int, description: str) -> None:
        self.descriptions[channel_id] = description
        self.existing = [
            ExistingChannel(c.id, c.parent, c.name, c.temporary, description) if c.id == channel_id else c
            for c in self.existing
        ]

    def remove_channel(self, channel_id: int) -> None:
        gone = {channel_id}
        while True:
            more = {c.id for c in self.existing if c.parent in gone} - gone
            if not more:
                break
            gone |= more
        self.existing = [c for c in self.existing if c.id not in gone]


def test_reconcile_creates_tree_once() -> None:
    """An empty server gets the whole tree; a second pass changes nothing"""
    server = FakeServer()
    desired = desired_tree(parse_plan({"channels": [{"name": 10, "description": "A", "channels": [{"name": 101}]}]}))
    created = reconcile(server, desired)
    assert created[:3] == ["/Units", "/Units/10", "/Units/10/101"]
    assert "/Teams/Dark Blue" in created and "/Roles/Medic" in created
    platoon = next(c for c in server.existing if c.name == "10")
    squad = next(c for c in server.existing if c.name == "101")
    assert squad.parent == platoon.id
    assert server.descriptions[platoon.id] == "A"
    assert reconcile(server, desired) == []


def test_reconcile_fills_gaps_only() -> None:
    """Existing channels are kept, and missing children land under them"""
    server = FakeServer([ExistingChannel(7, 0, "Units")])
    created = reconcile(server, (ChannelSpec("Units", children=(ChannelSpec("20"),)),))
    assert created == ["/Units/20"]
    assert server.existing[-1] == ExistingChannel(2, 7, "20")


def test_prune_removes_what_the_plan_dropped() -> None:
    """Dropped permanent channels go with their subtrees; kept ones and users' temporary channels stay"""
    server = FakeServer(
        [
            ExistingChannel(1, 0, "Units"),
            ExistingChannel(2, 1, "10"),
            ExistingChannel(3, 2, "101"),
            ExistingChannel(4, 2, "102"),
            ExistingChannel(5, 4, "102 A"),
            ExistingChannel(6, 1, "20"),
            ExistingChannel(7, 2, "huddle", temporary=True),
            ExistingChannel(8, 0, "Teams"),
        ]
    )
    removed = prune(server, (ChannelSpec("10", children=(ChannelSpec("101"),)),), root=1, prefix="/Units")
    assert removed == ["/Units/10/102", "/Units/20"]
    assert sorted(c.id for c in server.existing) == [1, 2, 3, 7, 8]
    assert prune(server, (ChannelSpec("10", children=(ChannelSpec("101"),)),), root=1) == []


def test_reconcile_corrects_descriptions() -> None:
    """An edited description reaches Murmur once; an unchanged one is left alone"""
    server = FakeServer([ExistingChannel(1, 0, "Units"), ExistingChannel(2, 1, "10", description="old")])
    plan = (ChannelSpec("Units", children=(ChannelSpec("10", "Alfa-joukkue"),)),)
    assert reconcile(server, plan) == []
    assert server.descriptions == {2: "Alfa-joukkue"}
    server.descriptions.clear()
    reconcile(server, plan)
    assert server.descriptions == {}


def test_parse_plan_access() -> None:
    """A plan may say who gets into each net; leaving it out keeps the default"""
    plan = parse_plan(
        {
            "channels": [
                {"name": "10", "access": "invite", "channels": [{"name": "101", "access": "inherit"}]},
                {"name": "20"},
            ]
        }
    )
    assert plan == (
        ChannelSpec("10", children=(ChannelSpec("101", access="inherit"),), access="invite"),
        ChannelSpec("20"),
    )


def test_parse_plan_members() -> None:
    """An exported plan carries members; anything but a list of callsigns is refused"""
    plan = parse_plan({"channels": [{"name": "10", "access": "invite", "members": ["VOICE1", "ALPHA 1"]}]})
    assert plan == (ChannelSpec("10", access="invite", members=("VOICE1", "ALPHA 1")),)
    for bad in ("VOICE1", [1], [""], ["a\nb"], ["x" * 65]):
        with pytest.raises(ChannelPlanError, match="members"):
            parse_plan({"channels": [{"name": "10", "members": bad}]})
