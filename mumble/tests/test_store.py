"""The mumblermapi store"""

from pathlib import Path

import pytest

from mumblermapi.channels import ChannelSpec
from mumblermapi.store import Store, StoreError


@pytest.fixture(name="store")
def store_fixture(tmp_path: Path) -> Store:
    """A fresh store"""
    return Store(tmp_path / "state.db")


def test_users_and_flags(store: Store) -> None:
    """Users arrive from rmapi; flags change them and bump the version"""
    v0 = store.version()
    store.upsert_user("ALPHA 1", "uuid-a")
    store.set_user_flag("ALPHA 1", "admin", True)
    store.set_user_flag("BRAVO 2", "revoked", True, uuid="uuid-b")  # created event was missed
    store.upsert_user("ALPHA 1", "uuid-a2")
    alpha, bravo = store.users()
    assert (alpha.callsign, alpha.uuid, alpha.admin, alpha.revoked) == ("ALPHA 1", "uuid-a2", True, False)
    assert (bravo.callsign, bravo.revoked, bravo.voice_disabled) == ("BRAVO 2", True, False)
    assert store.user("BRAVO 2") == bravo
    assert store.user("NOBODY") is None
    assert store.version() == v0 + 4
    with pytest.raises(StoreError):
        store.set_user_flag("ALPHA 1", "root", True)


def test_channel_tree_and_members(store: Store) -> None:
    """Channels nest, carry members, and go away with their subtree"""
    assert store.is_empty()
    platoon = store.add_channel("10", "Alfa-joukkue")
    squad = store.add_channel("101", "Ryhmä 1", parent=platoon)
    store.add_channel("20")
    store.set_member(squad, "ALPHA 1", True)
    store.set_member(squad, "BRAVO 2", True)
    store.set_member(squad, "BRAVO 2", False)
    tree = store.tree()
    assert [c.name for c in tree] == ["10", "20"]
    assert tree[0].children[0].name == "101"
    assert tree[0].children[0].members == ["ALPHA 1"]
    with pytest.raises(StoreError):
        store.add_channel("10")
    with pytest.raises(StoreError):
        store.add_channel("x", parent=999)
    store.remove_channel(platoon)
    assert [c.name for c in store.tree()] == ["20"]
    with pytest.raises(StoreError):
        store.remove_channel(platoon)
    with pytest.raises(StoreError):
        store.set_member(squad, "ALPHA 1", True)


def test_import_plan_is_idempotent(store: Store) -> None:
    """Importing the same plan twice adds nothing the second time"""
    plan = (ChannelSpec("10", "A", (ChannelSpec("101"), ChannelSpec("102"))), ChannelSpec("07 TJ"))
    assert store.import_plan(plan) == 4
    assert store.import_plan(plan) == 0
    assert not store.is_empty()


def test_persists(tmp_path: Path) -> None:
    """State survives a restart"""
    first = Store(tmp_path / "state.db")
    first.add_channel("10")
    assert [c.name for c in Store(tmp_path / "state.db").tree()] == ["10"]


def test_missions(tmp_path: Path) -> None:
    """Missions are replaced as a whole; only a change bumps the version; missions without subscribers are dropped"""
    store = Store(tmp_path / "db.sqlite")
    before = store.version()
    assert store.set_missions({"RECON": frozenset({"VOICE1", "VOICE3"}), "EMPTY": frozenset()})
    assert store.missions() == {"RECON": frozenset({"VOICE1", "VOICE3"})}
    assert store.version() == before + 1
    assert not store.set_missions({"RECON": frozenset({"VOICE3", "VOICE1"})})
    assert store.version() == before + 1
    assert store.set_missions({})
    assert store.missions() == {}


def test_channel_ids_are_never_reused(tmp_path: Path) -> None:
    """A stale reference to a removed channel cannot reach a channel made after it"""
    store = Store(tmp_path / "db.sqlite")
    first = store.add_channel("10")
    store.remove_channel(first)
    assert store.add_channel("20") > first
