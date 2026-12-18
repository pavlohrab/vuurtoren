"""Build the desktop sidecar: `vuurtoren_nlp` + Python as a PyInstaller one-directory bundle.

    uv run --no-project python server/nlp/desktop/build_sidecar.py [--out DIR] [--packs]

Steps: a fresh build venv from uv.lock (no dev tools), trimmed by scripts/trim_site_packages.py
with the lists in pack_policy.json, as the Docker image is, then PyInstaller with
vuurtoren-nlp.spec. The result goes to ``apps/desktop/src-tauri/sidecar/vuurtoren-nlp/`` (bundled as
a Tauri resource by ``tauri.sidecar.conf.json``). OCR is included: RapidOCR with its bundled
PaddleOCR models (the ``ocr`` extra) and the scan engine's PP-OCRv5 mobile and PP-DocLayoutV4
models (``scripts/fetch_scan_models.py``), so photo and scan import work offline from the first
start and ``/health`` reports ``"ocr": true``.

``--packs DIR`` also copies the data pack archives (``<name>-<version>.tar.gz`` for the packs of
the "desktop-offline" bundle in ``pack_policy.json``, and the grammar-example cache
``grammar-examples-nl-*.tar.gz``) to
``sidecar/packs/`` for the offline installer (``tauri.packs.conf.json``).
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
NLP = HERE.parent
REPO = NLP.parents[1]
DEFAULT_OUT = REPO / "apps" / "desktop" / "src-tauri" / "sidecar"
PYTHON = "3.12"
PYINSTALLER = "pyinstaller==6.22.3"


def run(cmd: list[str], **kw: object) -> None:
    print("+", " ".join(str(c) for c in cmd), flush=True)
    subprocess.run(cmd, check=True, **kw)  # type: ignore[call-overload]


def site_packages(venv: Path) -> Path:
    if os.name == "nt":
        return venv / "Lib" / "site-packages"
    return next((venv / "lib").glob("python3*/site-packages"))


def dir_size(path: Path) -> int:
    return sum(f.stat().st_size for f in path.rglob("*") if f.is_file())


def copy_packs(src: Path, out: Path) -> None:
    """The packs of the "desktop-offline" bundle in pack_policy.json (its "optional" ones may be
    missing), at the versions in packs.json."""
    pkg = NLP / "src" / "vuurtoren_nlp"
    manifest = json.loads((pkg / "packs.json").read_text())["packs"]
    bundle = json.loads((pkg / "pack_policy.json").read_text())["bundles"]["desktop-offline"]
    optional = set(bundle.get("optional", []))
    dest = out / "packs"
    shutil.rmtree(dest, ignore_errors=True)
    dest.mkdir(parents=True)
    for name in bundle["packs"]:
        file = f"{name}-{manifest[name]['version']}.tar.gz"
        if not (src / file).is_file():
            if name in optional:
                print(f"leaving out the optional {name} pack (not in {src})")
                continue
            sys.exit(f"missing pack archive {src / file}")
        shutil.copyfile(src / file, dest / file)
    # The grammar-example cache (scripts/build_packs.py --grammar-from), so the offline app does
    # not build it at first start; the server checks that it fits.
    grammar = sorted(src.glob("grammar-examples-nl-*.tar.gz")) if bundle.get("grammar") else []
    if bundle.get("grammar") and not grammar:
        sys.exit(f"missing grammar-examples-nl-*.tar.gz in {src} (build_packs.py --grammar-from)")
    for f in grammar:
        shutil.copyfile(f, dest / f.name)
    print(f"packs: {dir_size(dest) / 1e6:.0f} MB in {dest}")


def copy_licenses(target: Path) -> None:
    """The Apache-2.0 text and DATA_LICENSES.md into the sidecar, as the Docker image has them:
    the layout detector's ported code and model are Apache-2.0 (section 4(a))."""
    shutil.copytree(NLP / "LICENSES", target / "LICENSES", dirs_exist_ok=True)
    shutil.copyfile(NLP / "DATA_LICENSES.md", target / "DATA_LICENSES.md")


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    ap.add_argument("--out", type=Path, default=DEFAULT_OUT)
    ap.add_argument("--packs", type=Path, help="directory with the pack archives to bundle")
    ap.add_argument("--keep-venv", action="store_true", help="reuse the build venv")
    args = ap.parse_args()

    build = NLP / "build"
    venv = build / "sidecar-venv"
    if not args.keep_venv:
        shutil.rmtree(venv, ignore_errors=True)
    env = {**os.environ, "UV_PROJECT_ENVIRONMENT": str(venv), "UV_LINK_MODE": "copy"}
    run(
        [
            "uv",
            "sync",
            "--locked",
            "--no-dev",
            "--no-editable",
            "--extra",
            "ocr",
            "--extra",
            "speech",
        ]
        # Our own package keeps its version between builds, so uv would reuse a cached wheel of
        # older code: always build it from the source tree.
        + ["--reinstall-package", "vuurtoren-nlp"]
        + ["--python", PYTHON],
        cwd=NLP,
        env=env,
    )
    py = venv / ("Scripts/python.exe" if os.name == "nt" else "bin/python")
    run(["uv", "pip", "install", "--python", str(py), PYINSTALLER], cwd=NLP, env=env)
    run([sys.executable, str(NLP / "scripts" / "trim_site_packages.py"), str(site_packages(venv))])
    # The scan engine's models (PP-OCRv5 mobile, 12.7 MB, and the PP-DocLayoutV4 page layout
    # detector, 136.8 MB; checksums checked) next to the installed package, where the server
    # looks and PyInstaller collects them.
    run(
        [
            sys.executable,
            str(NLP / "scripts" / "fetch_scan_models.py"),
            str(site_packages(venv) / "vuurtoren_nlp" / "scan_models"),
        ]
    )
    built = site_packages(venv) / "vuurtoren_nlp" / "pairs.py"
    if not built.is_file() and (NLP / "src" / "vuurtoren_nlp" / "pairs.py").is_file():
        sys.exit(
            "The build venv holds an old vuurtoren_nlp (no pairs.py); the sidecar would be stale."
        )

    target = args.out / "vuurtoren-nlp"
    shutil.rmtree(target, ignore_errors=True)
    run(
        [
            str(py),
            "-m",
            "PyInstaller",
            "--noconfirm",
            "--clean",
            "--log-level",
            "WARN",
            "--distpath",
            str(args.out),
            "--workpath",
            str(build / "pyinstaller"),
            str(HERE / "vuurtoren-nlp.spec"),
        ],
        cwd=HERE,
        env=env,
    )
    copy_licenses(target)
    print(f"sidecar: {dir_size(target) / 1e6:.0f} MB in {target}")
    if args.packs:
        copy_packs(args.packs, args.out)


if __name__ == "__main__":
    main()
