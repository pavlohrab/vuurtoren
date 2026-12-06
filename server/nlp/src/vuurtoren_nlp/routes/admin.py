"""Health, data packs, SyntaxDot and the pack archives phones fetch."""

from __future__ import annotations

from fastapi import APIRouter
from fastapi.responses import FileResponse, JSONResponse, Response

from vuurtoren_nlp import packs
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.health import health_report

router = APIRouter()


@router.get("/health")
def health() -> dict[str, object]:
    """Liveness plus version and data presence (vuurtoren_nlp.health)."""
    return health_report()


@router.get("/admin/packs")
def packs_status() -> dict[str, object]:
    """Data pack state (also part of ``/health``)."""
    return {"mode": packs.mode(), "busy": packs.busy(), "items": packs.status()}


@router.post("/admin/packs")
def packs_update(force: bool = False) -> dict[str, object]:
    """Install missing or outdated data packs now (in the background; poll ``GET``).

    ``force`` also replaces unversioned data. Works in every ``VUURTOREN_PACKS`` mode except that
    local builds need ``auto``. Behind the sign-in like every /nlp/ route.
    """
    started = packs.ensure_in_background(force=force)
    return {"started": started, **packs_status()}


@router.post("/admin/packs/{name}")
def pack_install(name: str) -> dict[str, object]:
    """Fetch one on-request pack now, in the background (``asr-nl``: speaking, about 160 MB;
    poll ``GET /admin/packs``). Behind the sign-in like every /nlp/ route."""
    try:
        started = packs.install_on_demand(name)
    except KeyError as e:
        raise ServiceError(404, f"No pack to fetch on request: {name}.") from e
    except packs.NoRuntime as e:
        raise ServiceError(503, f"{e}.") from e
    return {"started": started, **packs_status()}


@router.get("/admin/syntaxdot")
def syntaxdot_status() -> dict[str, object]:
    """SyntaxDot on this server: can it run here (Linux x86_64), is it in, how a download goes."""
    from vuurtoren_nlp import syntaxdot_get

    return syntaxdot_get.status()


@router.post("/admin/syntaxdot")
def syntaxdot_install() -> dict[str, object]:
    """Download SyntaxDot in the background (about 250 MB to download, 620 MB unpacked; poll
    ``GET``). Settings on a Linux computer uses it (SX4). Behind the sign-in like every /nlp/
    route."""
    from vuurtoren_nlp import syntaxdot_get

    started = syntaxdot_get.start()
    return {"started": started, **syntaxdot_get.status()}


@router.get("/packs/{file}")
def phone_pack(file: str) -> Response:
    """The archive of a pack the Android app keeps (``dictionary-nl-<version>.tar.gz``).

    Behind the sign-in like every /nlp/ route, so a paired phone fetches it with its sync token.
    Ranges work, so a broken download goes on where it stopped. 404 when this server has no copy
    at the manifest version (the phone then uses the public packs release).
    """
    path = packs.phone_archive(file)
    if path is None:
        return JSONResponse({"detail": "This server has no copy of that pack."}, status_code=404)
    return FileResponse(path, media_type="application/gzip", filename=file)
