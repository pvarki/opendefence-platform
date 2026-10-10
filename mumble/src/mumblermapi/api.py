"""mumblermapi: the Deploy App product integration for voice"""

from __future__ import annotations

import json
import logging
import os
from dataclasses import asdict
from pathlib import Path
from typing import Annotated, Any

import yaml
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.responses import PlainTextResponse
from libpvarki.middleware import MTLSHeader
from libpvarki.schemas.generic import OperationResultResponse
from libpvarki.schemas.product import ProductDescription, ProductHealthCheckResponse, UserCRUDRequest
from pydantic import BaseModel, Field

from .channels import ChannelPlanError, ChannelSpec, load_plan, parse_plan
from .store import Channel, Store, StoreError

LOGGER = logging.getLogger(__name__)
SHORTNAME = "mumble"


class Settings(BaseModel):
    """Where things are and who the peers are; all from the environment"""

    database: Path = Path("/data/mumblermapi.db")
    seed_plan: Path | None = None  # channel plan imported into an empty store
    # Linkerd identities of the only callers of the user and agent endpoints
    rmapi_identity: str = "rmapi.opendefence-system.serviceaccount.identity.linkerd.cluster.local"
    agent_identity: str = "murmur.app-mumble.serviceaccount.identity.linkerd.cluster.local"

    @classmethod
    def from_env(cls) -> Settings:
        """MUMBLERMAPI_* variables"""
        env = os.environ
        seed = env.get("MUMBLERMAPI_SEED_PLAN")
        return cls(
            database=Path(env.get("MUMBLERMAPI_DATABASE", cls().database)),
            seed_plan=Path(seed) if seed else None,
            rmapi_identity=env.get("MUMBLERMAPI_RMAPI_IDENTITY", cls().rmapi_identity),
            agent_identity=env.get("MUMBLERMAPI_AGENT_IDENTITY", cls().agent_identity),
        )


# ---- request bodies
class NewChannel(BaseModel):
    """A channel to create"""

    name: str = Field(min_length=1, max_length=100)
    description: str = ""
    parent: int = 0


class VoiceSetting(BaseModel):
    """Whether a callsign may use voice"""

    enabled: bool


# ---- identity checks
def _cn(request: Request) -> str:
    return str(request.state.mtlsdn.get("CN", ""))


def from_rmapi(request: Request) -> None:
    """Only rmapi may send user lifecycle events"""
    if _cn(request) != request.app.state.settings.rmapi_identity:
        raise HTTPException(status_code=403)


def from_agent(request: Request) -> None:
    """Only the murmur pod's agent may read the desired state"""
    if _cn(request) != request.app.state.settings.agent_identity:
        raise HTTPException(status_code=403)


def admin_callsign(request: Request) -> str:
    """The caller must be a Deploy App admin"""
    callsign = _cn(request)
    user = request.app.state.store.user(callsign)
    if user is None or not user.admin or user.revoked:
        raise HTTPException(status_code=403)
    return callsign


def get_store(request: Request) -> Store:
    """The app's store"""
    store: Store = request.app.state.store
    return store


StoreDep = Annotated[Store, Depends(get_store)]
AdminDep = Annotated[str, Depends(admin_callsign)]


# ---- routes
users = APIRouter(dependencies=[Depends(MTLSHeader(auto_error=True)), Depends(from_rmapi)])


@users.post("/created")
def user_created(user: UserCRUDRequest, store: StoreDep) -> OperationResultResponse:
    """A user got a certificate"""
    store.upsert_user(user.callsign, user.uuid)
    store.set_user_flag(user.callsign, "revoked", False)
    LOGGER.info("User %s created", user.callsign)
    return OperationResultResponse(success=True)


@users.post("/revoked")
def user_revoked(user: UserCRUDRequest, store: StoreDep) -> OperationResultResponse:
    """A user's certificate was revoked: murmur-agent disconnects them on its next poll"""
    store.set_user_flag(user.callsign, "revoked", True, uuid=user.uuid)
    LOGGER.info("User %s revoked", user.callsign)
    return OperationResultResponse(success=True)


@users.post("/promoted")
def user_promoted(user: UserCRUDRequest, store: StoreDep) -> OperationResultResponse:
    """A user became an admin"""
    store.set_user_flag(user.callsign, "admin", True, uuid=user.uuid)
    return OperationResultResponse(success=True)


@users.post("/demoted")
def user_demoted(user: UserCRUDRequest, store: StoreDep) -> OperationResultResponse:
    """A user is no longer an admin"""
    store.set_user_flag(user.callsign, "admin", False, uuid=user.uuid)
    return OperationResultResponse(success=True)


@users.put("/updated")
def user_updated(user: UserCRUDRequest, store: StoreDep) -> OperationResultResponse:
    """A user's details changed"""
    store.upsert_user(user.callsign, user.uuid)
    return OperationResultResponse(success=True)


agent = APIRouter(dependencies=[Depends(MTLSHeader(auto_error=True)), Depends(from_agent)])


def _channel_dict(channel: Channel) -> dict[str, Any]:
    return asdict(channel)


@agent.get("/state")
def agent_state(request: Request, store: StoreDep) -> Response:
    """Everything murmur-agent enforces; 304 while nothing has changed"""
    version = str(store.version())
    if request.headers.get("if-none-match") == version:
        return Response(status_code=304, headers={"ETag": version})
    all_users = store.users()
    body = {
        "version": int(version),
        "refused": sorted(u.callsign for u in all_users if u.revoked or u.voice_disabled),
        "units": [_channel_dict(c) for c in store.tree()],
    }
    return Response(json.dumps(body), media_type="application/json", headers={"ETag": version})


admin = APIRouter(dependencies=[Depends(MTLSHeader(auto_error=True))])


@admin.get("/channels")
def list_channels(_: AdminDep, store: StoreDep) -> list[dict[str, Any]]:
    """The Units/ tree with members"""
    return [_channel_dict(c) for c in store.tree()]


@admin.post("/channels")
def create_channel(channel: NewChannel, who: AdminDep, store: StoreDep) -> dict[str, int]:
    """Create a Units/ channel"""
    try:
        parse_plan({"channels": [{"name": channel.name, "description": channel.description}]})
        channel_id = store.add_channel(channel.name, channel.description, channel.parent)
    except (StoreError, ChannelPlanError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    LOGGER.info("%s created channel %r", who, channel.name)
    return {"id": channel_id}


@admin.delete("/channels/{channel_id}")
def delete_channel(channel_id: int, who: AdminDep, store: StoreDep) -> None:
    """Remove a channel and everything under it"""
    try:
        store.remove_channel(channel_id)
    except StoreError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    LOGGER.info("%s removed channel %d", who, channel_id)


@admin.put("/channels/{channel_id}/members/{callsign}")
def add_member(channel_id: int, callsign: str, _: AdminDep, store: StoreDep) -> None:
    """Make a callsign a member of a channel"""
    if store.user(callsign) is None:
        raise HTTPException(status_code=404, detail=f"unknown callsign {callsign}")
    try:
        store.set_member(channel_id, callsign, True)
    except StoreError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


@admin.delete("/channels/{channel_id}/members/{callsign}")
def remove_member(channel_id: int, callsign: str, _: AdminDep, store: StoreDep) -> None:
    """Take a callsign off a channel"""
    try:
        store.set_member(channel_id, callsign, False)
    except StoreError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc


def _plan_of(channels: list[Channel]) -> list[dict[str, Any]]:
    return [
        {"name": c.name, "description": c.description} | ({"channels": _plan_of(c.children)} if c.children else {})
        for c in channels
    ]


@admin.get("/channels/export", response_class=PlainTextResponse)
def export_channels(_: AdminDep, store: StoreDep) -> str:
    """The tree in the 2022 channel plan schema"""
    return str(yaml.safe_dump({"channels": _plan_of(store.tree())}, allow_unicode=True, sort_keys=False))


@admin.post("/channels/import")
async def import_channels(request: Request, who: AdminDep, store: StoreDep) -> dict[str, int]:
    """Add a channel plan (YAML, 2022 schema); existing channels are kept"""
    # The browser sends the client certificate to any site's request, so refuse the content types a cross-site
    # form can POST without a CORS preflight.
    if request.headers.get("content-type", "").split(";")[0].strip() not in ("application/yaml", "application/x-yaml"):
        raise HTTPException(status_code=415, detail="send the plan as application/yaml")
    try:
        plan: tuple[ChannelSpec, ...] = parse_plan(yaml.safe_load(await request.body()))
    except (ChannelPlanError, yaml.YAMLError) as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    created = store.import_plan(plan)
    LOGGER.info("%s imported a channel plan, %d new channels", who, created)
    return {"created": created}


@admin.get("/users")
def list_users(_: AdminDep, store: StoreDep) -> list[dict[str, Any]]:
    """Every known callsign, for the member picker"""
    return [asdict(u) | {"uuid": None} for u in store.users()]


@admin.put("/users/{callsign}/voice")
def set_voice(callsign: str, setting: VoiceSetting, who: AdminDep, store: StoreDep) -> None:
    """Turn voice off or on for one callsign, without touching their Deploy App identity"""
    if store.user(callsign) is None:
        raise HTTPException(status_code=404, detail=f"unknown callsign {callsign}")
    store.set_user_flag(callsign, "voice_disabled", not setting.enabled)
    LOGGER.info("%s set voice %s for %s", who, "on" if setting.enabled else "off", callsign)


public = APIRouter()


@public.get("/healthcheck")
def healthcheck() -> ProductHealthCheckResponse:
    """Liveness for rmapi and the kubelet"""
    return ProductHealthCheckResponse(healthy=True, extra="")


@public.get("/description/{language}")
def description(language: str) -> ProductDescription:
    """What rmui shows for this product"""
    texts = {
        "fi": "Puheryhmät TAKiin: PTT-kanavat ryhmälle, joukkueelle ja komppanialle",
        "sv": "Röstkanaler för TAK: tryck-och-tala för grupp, pluton och kompani",
        "en": "Voice for TAK: push-to-talk channels for squad, platoon and company",
    }
    if language not in texts:
        raise HTTPException(status_code=404)
    return ProductDescription(
        shortname=SHORTNAME, title="Voice", icon=None, description=texts[language], language=language
    )


def create_app(settings: Settings | None = None) -> FastAPI:
    """The FastAPI app"""
    settings = settings or Settings.from_env()
    store = Store(settings.database)
    if settings.seed_plan and store.is_empty():
        created = store.import_plan(load_plan(settings.seed_plan))
        LOGGER.info("Seeded %d channels from %s", created, settings.seed_plan)
    app = FastAPI(docs_url="/api/docs", openapi_url="/api/openapi.json")
    app.state.settings = settings
    app.state.store = store
    app.include_router(users, prefix="/api/v1/users")
    app.include_router(agent, prefix="/api/v1/agent")
    app.include_router(admin, prefix="/api/v1/admin")
    app.include_router(public, prefix="/api/v1")
    return app
