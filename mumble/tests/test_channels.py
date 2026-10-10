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
        ({"channels": [{"name": "a", "channels": [{"name": True}]}]}, r"channels\[0\]\.channels\[0\]"),
    ],
)
def test_parse_plan_rejects(data: object, match: str) -> None:
    """Malformed plans are refused with a pointer to the problem"""
    with pytest.raises(ChannelPlanError, match=match):
        parse_plan(data)


def test_desired_tree() -> None:
    """Units/ carries the plan; Teams/ and Roles/ are fixed"""
    units, teams, roles = desired_tree((ChannelSpec("10"),))
    assert units == ChannelSpec("Units", "Organisation nets", (ChannelSpec("10"),))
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
        self.existing.append(ExistingChannel(channel_id, parent, name))
        self.descriptions[channel_id] = description
        return channel_id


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
