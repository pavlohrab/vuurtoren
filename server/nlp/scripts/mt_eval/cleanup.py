"""Clean-up v2, measured at Gate 2 and not shipped: the app keeps ``clean_source``. It stays
here so the ``clean2`` setting can be run again."""

from __future__ import annotations

from vuurtoren_nlp.translate import clean_source

_V2_MAP = str.maketrans(
    {
        "‘": "'",  # left single quote
        "’": "'",  # right single quote
        "‚": "'",  # low single quote
        "‛": "'",  # reversed single quote
        "“": '"',  # left double quote
        "”": '"',  # right double quote
        "„": '"',  # low double quote
        " ": " ",  # no-break space
        " ": " ",  # thin space
        " ": " ",  # narrow no-break space
    }
)


def clean_source_v2(text: str) -> str:
    """:func:`clean_source`, then curly and low quotes as straight ones and the odd spaces as
    plain spaces. Each character maps to one, so every position stays valid. A soft hyphen
    stays: as a space it would split its word in two."""
    return clean_source(text).translate(_V2_MAP)
