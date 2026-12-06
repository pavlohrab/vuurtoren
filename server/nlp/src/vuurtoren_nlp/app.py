"""FastAPI entry point: stateless analysis, import (URL/PDF/OCR) and gloss endpoints."""

from __future__ import annotations

import logging
import os
import secrets
import threading
import time
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from vuurtoren_nlp import __version__, packs
from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.routes import admin, imports, speech, text
from vuurtoren_nlp.syntax import supported as syntax_supported
from vuurtoren_nlp.syntax import syntaxdot_dir, syntaxdot_target
from vuurtoren_nlp.translate import translate_texts


def parse_origins(raw: str) -> list[str]:
    """Comma-separated origins -> list; whitespace is stripped and empty entries dropped."""
    return [o.strip() for o in raw.split(",") if o.strip()]


WARMUP_TEXT = "Ik lees elke avond een boek."


def warm_up() -> None:
    """Load the analysis and translation models before the first request needs them.

    They load on first use, which made the first analysis after a start take 1.6-2 s and the
    first word tap about 1.2 s (A9). This runs once, in the background, after any pack install
    has finished; a missing model is simply skipped (it loads, or fails, on first use as before).
    """
    while packs.busy():
        time.sleep(0.5)
    for step in (
        lambda: analyze_texts("nl", [WARMUP_TEXT]),
        lambda: translate_texts("nl", "en", [WARMUP_TEXT]),
    ):
        try:
            step()
        except Exception:  # noqa: BLE001 - a warm-up must never take the server down
            continue


log = logging.getLogger("vuurtoren_nlp")


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncIterator[None]:
    # Data packs (vuurtoren_nlp.packs): install missing/outdated ones in the background, so the
    # service answers /health at once and features light up as their data arrives.
    if packs.mode() != "off":
        packs.ensure_in_background()
    # Then the models, also in the background (not in tests, and not when switched off).
    if syntaxdot_dir() is None and syntax_supported():
        log.error(
            "SyntaxDot is missing (%s): sentence structures fall back to spaCy's parse. "
            "Install it with scripts/get_syntaxdot.py.",
            syntaxdot_target(),
        )
    elif syntaxdot_dir() is None:
        log.info("SyntaxDot doesn't run on this system: sentence structures use spaCy's parse.")
    if os.environ.get("VUURTOREN_WARMUP", "1") != "0" and "PYTEST_CURRENT_TEST" not in os.environ:
        threading.Thread(target=warm_up, name="vuurtoren-warmup", daemon=True).start()
    yield


TOKEN_HEADER = "x-vuurtoren-token"


async def require_token(request: Request, call_next):  # type: ignore[no-untyped-def]
    """Desktop sidecar: with ``$VUURTOREN_NLP_TOKEN`` set, every request must carry it.

    The desktop app starts this server on a random localhost port and sends the token from its
    own process, so other programs and web pages on this computer cannot use the server.
    """
    token = os.environ.get("VUURTOREN_NLP_TOKEN")
    if token and not secrets.compare_digest(request.headers.get(TOKEN_HEADER, ""), token):
        return JSONResponse({"detail": "Missing or wrong token."}, status_code=401)
    return await call_next(request)


def service_error_handler(_: Request, exc: ServiceError) -> JSONResponse:
    return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)


def create_app() -> FastAPI:
    """Build the app. The routers' module state (caches, the OCR job store, the pack hook) lives
    in the router modules, so a second app shares it."""
    application = FastAPI(title="Vuurtoren NLP", version=__version__, lifespan=lifespan)
    application.middleware("http")(require_token)
    # Added after the token check, so CORS is the outer layer: a 401 still carries its headers.
    application.add_middleware(
        CORSMiddleware,
        allow_origins=parse_origins(
            os.environ.get("VUURTOREN_CORS_ORIGINS", "http://localhost:5173")
        ),
        allow_methods=["GET", "POST"],
        allow_headers=["Content-Type"],
    )
    application.add_exception_handler(ServiceError, service_error_handler)  # type: ignore[arg-type]
    for module in (text, imports, speech, admin):
        application.include_router(module.router)
    return application


app = create_app()
