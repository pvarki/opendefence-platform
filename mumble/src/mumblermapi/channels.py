"""The channel tree the agent keeps in Murmur"""

from __future__ import annotations

import re
from dataclasses import dataclass
from pathlib import Path
from typing import Protocol

import yaml

# ATAK's team colours and roles. They are self-asserted in ATAK, so their channels are open to every user.
TEAM_COLOURS = (
    "White",
    "Yellow",
    "Orange",
    "Magenta",
    "Red",
    "Maroon",
    "Purple",
    "Dark Blue",
    "Blue",
    "Cyan",
    "Teal",
    "Green",
    "Dark Green",
    "Brown",
)
ROLES = ("Team Member", "Team Lead", "HQ", "Sniper", "Medic", "Forward Observer", "RTO", "K9")

# The emergency net among the mission nets: always there and open to every user, so anyone can call for help.
# A TAK mission of the same name is ignored rather than allowed to gate it.
GUARD = "Guard"

# Murmur's default channelname pattern, so the agent never asks for a name Murmur would refuse.
NAME_RE = re.compile(r"^[ \-=\w#\[\]{}()@|]{1,100}$")


# Who may use a Units/ net: everyone, only its members (and those of invite-only nets above it), or the same
# as the net above it. A top-level net has nothing above it, so "inherit" there means open.
ACCESS = ("open", "invite", "inherit")


class ChannelPlanError(ValueError):
    """The channel plan is malformed"""


@dataclass(frozen=True)
class ChannelSpec:
    """A channel and its children; access is one of ACCESS, or "" for the default. members are callsigns, so
    an exported plan restores who was invited."""

    name: str
    description: str = ""
    children: tuple[ChannelSpec, ...] = ()
    access: str = ""
    members: tuple[str, ...] = ()


def _parse_list(items: object, where: str) -> tuple[ChannelSpec, ...]:
    if not isinstance(items, list):
        raise ChannelPlanError(f"{where}: expected a list")
    specs: list[ChannelSpec] = []
    seen: set[str] = set()
    for index, item in enumerate(items):
        at = f"{where}[{index}]"
        if not isinstance(item, dict):
            raise ChannelPlanError(f"{at}: expected a mapping")
        name, description = item.get("name"), item.get("description", "")
        # bool is an int to Python, and YAML reads yes/no as booleans
        if isinstance(name, bool) or not isinstance(name, str | int) or not NAME_RE.match(str(name)):
            raise ChannelPlanError(f"{at}: invalid name {name!r}")
        name = str(name)  # YAML reads "101" as a number
        if name in seen:
            raise ChannelPlanError(f"{at}: duplicate name {name!r}")
        if not isinstance(description, str):
            raise ChannelPlanError(f"{at}: description must be text")
        access = item.get("access", "")
        if access not in ("", *ACCESS):
            raise ChannelPlanError(f"{at}: access must be one of {', '.join(ACCESS)}")
        members = item.get("members", [])
        if not isinstance(members, list) or not all(
            isinstance(m, str) and 0 < len(m) <= 64 and m.isprintable() for m in members
        ):
            raise ChannelPlanError(f"{at}: members must be a list of callsigns")
        seen.add(name)
        children = _parse_list(item["channels"], f"{at}.channels") if "channels" in item else ()
        specs.append(
            ChannelSpec(name=name, description=description, children=children, access=access, members=tuple(members))
        )
    return tuple(specs)


def parse_plan(data: object) -> tuple[ChannelSpec, ...]:
    """Parse the channel plan schema used since 2022: channels: [{name, description, channels}]"""
    if not isinstance(data, dict) or "channels" not in data:
        raise ChannelPlanError("channel plan needs a top-level 'channels' list")
    return _parse_list(data["channels"], "channels")


def load_plan(path: Path) -> tuple[ChannelSpec, ...]:
    """Read a channel plan YAML file"""
    return parse_plan(yaml.safe_load(path.read_text(encoding="utf-8")))


def desired_tree(units: tuple[ChannelSpec, ...], missions: tuple[ChannelSpec, ...] = ()) -> tuple[ChannelSpec, ...]:
    """Units/ from the plan and Missions/ from TAK, plus the fixed Teams/ and Roles/ branches"""
    return (
        ChannelSpec("Units", "Organisation nets", units),
        ChannelSpec("Missions", "TAK missions, for their subscribers, and the open Guard net", missions),
        ChannelSpec("Teams", "ATAK team colours", tuple(ChannelSpec(colour) for colour in TEAM_COLOURS)),
        ChannelSpec("Roles", "ATAK roles", tuple(ChannelSpec(role) for role in ROLES)),
    )


@dataclass(frozen=True)
class ExistingChannel:
    """A channel as Murmur reports it"""

    id: int
    parent: int
    name: str
    temporary: bool = False
    description: str = ""
    links: tuple[int, ...] = ()


class ChannelServer(Protocol):
    """The part of Murmur the reconciler needs"""

    def channels(self) -> list[ExistingChannel]:
        """Every channel on the server"""

    def add_channel(self, name: str, parent: int, description: str) -> int:
        """Create a channel and return its id"""

    def set_description(self, channel_id: int, description: str) -> None:
        """Change a channel's description"""

    def remove_channel(self, channel_id: int) -> None:
        """Remove a channel and everything under it"""


def reconcile(server: ChannelServer, desired: tuple[ChannelSpec, ...], root: int = 0) -> list[str]:
    """Create the channels that are missing and return their paths; correct the descriptions of the others.

    Channels are matched by name, so a renamed net is a new channel and the old one is pruned. A temporary
    channel holding a net's name is replaced.
    """
    # ponytail: rename = recreate, which moves anyone in the net to its parent; keep a store-id map if renames
    # of busy nets become common
    existing = {(channel.parent, channel.name): channel for channel in server.channels()}
    created: list[str] = []

    def walk(specs: tuple[ChannelSpec, ...], parent: int, prefix: str) -> None:
        for spec in specs:
            path = f"{prefix}/{spec.name}"
            channel = existing.get((parent, spec.name))
            if channel is not None and channel.temporary:
                # A user's temporary channel must not stand in for a net: its creator keeps rights over it and
                # whatever is built inside. Murmur moves the people in it to the parent.
                server.remove_channel(channel.id)
                channel = None
            if channel is None:
                channel_id = server.add_channel(spec.name, parent, spec.description)
                created.append(path)
            else:
                channel_id = channel.id
                if channel.description != spec.description:
                    server.set_description(channel_id, spec.description)
            walk(spec.children, channel_id, path)

    walk(desired, root, "")
    return created


def prune(server: ChannelServer, desired: tuple[ChannelSpec, ...], root: int, prefix: str = "") -> list[str]:
    """Remove the permanent channels under root that desired no longer has, and return their paths.

    Temporary channels belong to the users in them, and Murmur removes them once they are empty.
    """
    children: dict[int, list[ExistingChannel]] = {}
    for channel in server.channels():
        children.setdefault(channel.parent, []).append(channel)
    removed: list[str] = []

    def walk(specs: tuple[ChannelSpec, ...], parent: int, prefix: str) -> None:
        wanted = {spec.name: spec for spec in specs}
        for channel in children.get(parent, []):
            path = f"{prefix}/{channel.name}"
            spec = wanted.get(channel.name)
            if spec is not None:
                walk(spec.children, channel.id, path)
            elif not channel.temporary:
                server.remove_channel(channel.id)
                removed.append(path)

    walk(desired, root, prefix)
    return removed
