"""The MT model fetch script: the shipped nl-en pack, and en-nl for development only."""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import fetch_mt_model  # noqa: E402


def test_default_pair_is_nl_en() -> None:
    args = fetch_mt_model.parse_args([])
    assert args.pair == "nl-en"
    assert fetch_mt_model.output_of(args) == fetch_mt_model.DATA / "mt-nl-en"
    assert "/nl-en/" in fetch_mt_model.PAIRS["nl-en"].url


def test_en_nl_pair_is_pinned_and_lands_in_its_own_folder() -> None:
    args = fetch_mt_model.parse_args(["--pair", "en-nl"])
    pin = fetch_mt_model.PAIRS["en-nl"]
    assert pin.url.endswith("/en-nl/opus-2019-12-04.zip")
    assert len(pin.sha256) == 64 and pin.size > 0
    assert fetch_mt_model.output_of(args) == fetch_mt_model.DATA / "mt-en-nl"


def test_output_flag_wins() -> None:
    args = fetch_mt_model.parse_args(["--pair", "en-nl", "--output", "/x/y"])
    assert fetch_mt_model.output_of(args) == Path("/x/y")
