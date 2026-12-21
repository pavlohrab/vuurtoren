"""The named translation settings a run can use. ``baseline`` is what the app does today."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Literal

from vuurtoren_nlp.translate import DEFAULT_DECODE, DecodeOptions


@dataclass(frozen=True)
class Setting:
    """How sentences are translated in one run.

    ``context`` is what the model reads with the sentence (``none``: the sentence alone,
    ``prev``: the sentence before it, ``para``: its paragraph). ``cleanup`` is the version of
    the source and output clean-up (``v1``: ``clean_source`` and ``clean_output`` as shipped,
    ``v2``: ``mt_eval.cleanup.clean_source_v2`` and ``clean_output``).
    ``decode`` is how the model searches; ``rescue``, when set, the options of a second decode
    for a translation that ``plausible`` rejects."""

    name: str
    context: Literal["none", "prev", "para"] = "none"
    cleanup: Literal["v1", "v2"] = "v1"
    decode: DecodeOptions = DEFAULT_DECODE
    rescue: DecodeOptions | None = None


SETTINGS: dict[str, Setting] = {
    s.name: s
    for s in (
        Setting("baseline"),
        Setting("beam6", decode=DecodeOptions(beam_size=6)),
        Setting("beam8", decode=DecodeOptions(beam_size=8)),
        Setting("lp1.2", decode=DecodeOptions(length_penalty=1.2)),
        Setting("rp1.1", decode=DecodeOptions(repetition_penalty=1.1)),
        Setting("rp1.2", decode=DecodeOptions(repetition_penalty=1.2)),
        Setting("nr3", decode=DecodeOptions(no_repeat_ngram_size=3)),
        Setting("nr4", decode=DecodeOptions(no_repeat_ngram_size=4)),
        Setting("ctx-prev", context="prev"),
        Setting("ctx-para", context="para"),
        Setting("clean2", cleanup="v2"),
        Setting(
            "rescue",
            rescue=DecodeOptions(beam_size=8, repetition_penalty=1.2, no_repeat_ngram_size=3),
        ),
    )
}
