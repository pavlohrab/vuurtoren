"""The named translation settings a run can use. ``baseline`` is what the app does today."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal


@dataclass(frozen=True)
class Setting:
    """How sentences are translated in one run.

    ``context`` is what the model reads with the sentence (``none``: the sentence alone,
    ``prev``: the sentence before it, ``para``: its paragraph). ``cleanup`` is the version of
    the source and output clean-up (``v1``: ``clean_source`` and ``clean_output`` as shipped)."""

    name: str
    context: Literal["none", "prev", "para"] = "none"
    cleanup: Literal["v1", "v2"] = "v1"


SETTINGS: dict[str, Setting] = {s.name: s for s in (Setting("baseline"),)}
