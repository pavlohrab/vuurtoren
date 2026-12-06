"""Helpers the routers share."""

from __future__ import annotations

from vuurtoren_nlp.errors import ServiceError
from vuurtoren_nlp.models import MAX_TOTAL_CHARS


def check_total(texts: list[str], limit: int = MAX_TOTAL_CHARS) -> None:
    """Reject a request whose strings together exceed ``limit`` characters (HTTP 413)."""
    if sum(map(len, texts)) > limit:
        raise ServiceError(413, f"Request too large (limit {limit} characters in total).")
