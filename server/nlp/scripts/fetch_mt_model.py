"""Build the offline Dutch -> English translation model (data pack ``mt-nl-en``).

Usage (from server/nlp)::

    uv run python scripts/fetch_mt_model.py                    # into data/mt-nl-en/
    python scripts/fetch_mt_model.py --output /out/mt-nl-en    # (needs ctranslate2 + pyyaml)
    uv run python scripts/fetch_mt_model.py --pair en-nl --output ~/models/mt-en-nl

The model is Helsinki-NLP's OPUS-MT ``opus-mt-nl-en`` (opus-2019-12-05; Apache-2.0 / CC BY 4.0,
see DATA_LICENSES.md). The original Marian release (~290 MB zip, pinned SHA-256) is downloaded
and converted with CTranslate2's OPUS-MT converter to **int8 weights on disk**
(~85 MB). The zip is deleted afterwards.

``--pair en-nl`` fetches ``opus-mt-en-nl`` (opus-2019-12-04) the same way, for development only
(the translation checks' round trip, ``VUURTOREN_MT_EN_NL_DIR``); it is not a data pack.
"""

from __future__ import annotations

import argparse
import shutil
import sys
import tempfile
import zipfile
from pathlib import Path
from typing import NamedTuple

sys.path.insert(0, str(Path(__file__).resolve().parent))
from pinned_download import PinMismatchError, download_verified  # noqa: E402


class Pin(NamedTuple):
    url: str
    sha256: str
    size: int


PAIRS = {
    "nl-en": Pin(
        "https://object.pouta.csc.fi/OPUS-MT-models/nl-en/opus-2019-12-05.zip",
        "47c0c30cfaa2030b8b676ce0d01c013208539bd87960a5166154356fa718f64b",
        291_933_433,
    ),
    "en-nl": Pin(
        "https://object.pouta.csc.fi/OPUS-MT-models/en-nl/opus-2019-12-04.zip",
        "d5a2a0782a894170c0ad539f1911c4027cc21fb431d30949040da4dc970f71e7",
        292_323_581,
    ),
}
KEEP = ("decoder.yml", "source.spm", "target.spm")
DATA = Path(__file__).resolve().parents[1] / "data"


def convert(src: Path, out: Path) -> None:
    """OPUS-MT (Marian npz) -> CTranslate2 int8, plus the SentencePiece models."""
    from ctranslate2.converters import OpusMTConverter

    tmp = out.with_name(out.name + ".tmp")
    shutil.rmtree(tmp, ignore_errors=True)
    OpusMTConverter(str(src)).convert(str(tmp), quantization="int8", force=True)
    for name in ("source.spm", "target.spm"):
        shutil.copyfile(src / name, tmp / name)
    shutil.rmtree(out, ignore_errors=True)
    tmp.replace(out)


def parse_args(argv: list[str] | None = None) -> argparse.Namespace:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawTextHelpFormatter)
    ap.add_argument("--pair", choices=sorted(PAIRS), default="nl-en", help="language pair")
    ap.add_argument("--output", type=Path, help="model directory (default: data/mt-<pair>)")
    ap.add_argument("--zip", type=Path, help="use this local copy of the OPUS-MT zip")
    return ap.parse_args(argv)


def output_of(args: argparse.Namespace) -> Path:
    return args.output or DATA / f"mt-{args.pair}"


def main(argv: list[str] | None = None) -> int:
    args = parse_args(argv)
    pin = PAIRS[args.pair]
    output = output_of(args)
    with tempfile.TemporaryDirectory(dir=output.parent if output.parent.exists() else None) as d:
        tmp = Path(d)
        archive = args.zip
        if archive is None:
            archive = tmp / "opus.zip"
            try:
                download_verified(
                    pin.url,
                    archive,
                    f"OPUS-MT {args.pair}",
                    pin.sha256,
                    pin.size,
                    False,
                    "vuurtoren-mt",
                )
            except PinMismatchError as e:
                print(e, file=sys.stderr)
                return 1
        src = tmp / "src"
        with zipfile.ZipFile(archive) as z:
            names = z.namelist()
            model = next(n for n in names if n.endswith(".npz"))
            vocab = next(n for n in names if n.endswith(".vocab.yml"))
            for n in (*KEEP, model, vocab):
                z.extract(n, src)
        if archive.parent == tmp:
            archive.unlink()
        output.parent.mkdir(parents=True, exist_ok=True)
        convert(src, output)
    size = sum(f.stat().st_size for f in output.iterdir())
    print(f"Model written to {output} ({size / 1e6:.0f} MB)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
