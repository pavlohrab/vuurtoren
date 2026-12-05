"""Delete what the language server never loads from a venv's site-packages.

    python scripts/trim_site_packages.py SITE_PACKAGES [--policy FILE]
    python scripts/trim_site_packages.py --expect [--policy FILE]

The Docker image and the desktop helper both run this, with the lists in
src/vuurtoren_nlp/pack_policy.json ("trim"): simplemma keeps only the listed languages, wordfreq
keeps the large lists of "wordfreq_large" and the small lists of "wordfreq_small" (the languages
/detect knows, vuurtoren_nlp/detect.py). Test suites, bytecode and setuptools go too.

--expect prints the data files a trimmed site-packages keeps, one relative path per line (the CI
image check compares the image with it).

Standard library only: the Docker stage runs it before the project's dependencies are usable.
Platform steps (strip, PyInstaller) stay with each build.
"""

from __future__ import annotations

import argparse
import json
import shutil
import sys
from pathlib import Path

POLICY = Path(__file__).resolve().parents[1] / "src" / "vuurtoren_nlp" / "pack_policy.json"
SIMPLEMMA = Path("simplemma", "strategies", "dictionaries", "data")
WORDFREQ = Path("wordfreq", "data")
SETUPTOOLS = ("setuptools", "pkg_resources", "_distutils_hack")


def keep(policy: Path) -> dict[Path, set[str]]:
    """The file names each data dir keeps."""
    trim = json.loads(policy.read_text())["trim"]
    return {
        SIMPLEMMA: {f"{lang}.plzma" for lang in trim["simplemma"]},
        WORDFREQ: {f"large_{lang}.msgpack.gz" for lang in trim["wordfreq_large"]}
        | {f"small_{lang}.msgpack.gz" for lang in trim["wordfreq_small"]},
    }


def trim(sp: Path, policy: Path) -> None:
    for sub, names in keep(policy).items():
        if not (sp / sub).is_dir():
            sys.exit(f"no {sub} in {sp}")
        missing = names - {f.name for f in (sp / sub).iterdir()}
        if missing:
            sys.exit(f"{sp / sub} lacks {sorted(missing)} (pack_policy.json)")
        for f in (sp / sub).rglob("*"):
            if f.is_file() and f.name not in names:
                f.unlink()
    for d in sorted(sp.rglob("*"), reverse=True):
        if d.is_dir() and d.name in ("tests", "__pycache__"):
            shutil.rmtree(d, ignore_errors=True)
    for name in SETUPTOOLS:
        shutil.rmtree(sp / name, ignore_errors=True)
    for d in sp.glob("setuptools-*.dist-info"):
        shutil.rmtree(d, ignore_errors=True)
    (sp / "distutils-precedence.pth").unlink(missing_ok=True)


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("site_packages", type=Path, nargs="?")
    ap.add_argument("--policy", type=Path, default=POLICY)
    ap.add_argument("--expect", action="store_true", help="print the kept data files")
    args = ap.parse_args()
    if args.expect:
        for sub, names in keep(args.policy).items():
            for name in sorted(names):
                print((sub / name).as_posix())
    elif args.site_packages:
        trim(args.site_packages, args.policy)
    else:
        ap.error("give SITE_PACKAGES or --expect")


if __name__ == "__main__":
    main()
