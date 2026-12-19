"""pack_policy.json: the trim lists the image and the desktop helper share."""

from __future__ import annotations

import ast
import hashlib
import http.server
import importlib.util
import json
import subprocess
import sys
import threading
from collections.abc import Iterator
from pathlib import Path

import pytest

from vuurtoren_nlp import detect

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "desktop"))
import build_packs  # noqa: E402
import build_sidecar  # noqa: E402

NLP = Path(__file__).resolve().parents[1]
POLICY = NLP / "src" / "vuurtoren_nlp" / "pack_policy.json"
SCRIPT = NLP / "scripts" / "trim_site_packages.py"
SIMPLEMMA = Path("simplemma", "strategies", "dictionaries", "data")
WORDFREQ = Path("wordfreq", "data")

# What the images and the desktop helper ship today. Pinned here, not read from the policy, so a
# typo in the policy shows up as a failing test.
TODAY_WORDFREQ = {
    "large_nl.msgpack.gz",
    *(
        f"small_{lang}.msgpack.gz"
        for lang in ("nl", "en", "de", "fr", "es", "it", "pt", "pl", "uk", "ru")
    ),
}
TODAY_SIMPLEMMA = {"nl.plzma"}


def _data_names(package: str, sub: Path) -> set[str]:
    """File names in an installed package's data dir (the dev venv is not trimmed)."""
    spec = importlib.util.find_spec(package)
    assert spec and spec.origin
    root = Path(spec.origin).parent.parent / sub
    return {f.name for f in root.iterdir() if f.is_file()}


def _fake_site_packages(sp: Path) -> None:
    wordfreq = _data_names("wordfreq", WORDFREQ) | {"large_en.msgpack.gz", "small_ja.msgpack.gz"}
    simplemma = _data_names("simplemma", SIMPLEMMA) | {"en.plzma"}
    for sub, names in ((WORDFREQ, wordfreq), (SIMPLEMMA, simplemma)):
        (sp / sub).mkdir(parents=True)
        for name in names:
            (sp / sub / name).write_bytes(b"x")
    (sp / "spacy" / "tests").mkdir(parents=True)
    (sp / "spacy" / "tests" / "test_x.py").write_text("")
    (sp / "spacy" / "__pycache__").mkdir()
    (sp / "spacy" / "lang.py").write_text("")
    for name in ("setuptools", "pkg_resources", "_distutils_hack", "setuptools-80.0.dist-info"):
        (sp / name).mkdir()
        (sp / name / "__init__.py").write_text("")
    (sp / "distutils-precedence.pth").write_text("")


def test_trim_keeps_exactly_todays_files(tmp_path: Path) -> None:
    sp = tmp_path / "site-packages"
    _fake_site_packages(sp)
    subprocess.run([sys.executable, str(SCRIPT), str(sp)], check=True, capture_output=True)
    assert {f.name for f in (sp / WORDFREQ).iterdir()} == TODAY_WORDFREQ
    assert {f.name for f in (sp / SIMPLEMMA).iterdir()} == TODAY_SIMPLEMMA
    assert not (sp / "spacy" / "tests").exists()
    assert not (sp / "spacy" / "__pycache__").exists()
    assert (sp / "spacy" / "lang.py").is_file()
    for name in ("setuptools", "pkg_resources", "_distutils_hack", "setuptools-80.0.dist-info"):
        assert not (sp / name).exists(), name
    assert not (sp / "distutils-precedence.pth").exists()


def test_expect_lists_the_kept_files() -> None:
    """--expect prints what the CI image check compares the image with."""
    out = subprocess.run(
        [sys.executable, str(SCRIPT), "--expect"], check=True, capture_output=True, text=True
    ).stdout.split()
    assert sorted(out) == sorted(
        [f"wordfreq/data/{n}" for n in TODAY_WORDFREQ]
        + [f"simplemma/strategies/dictionaries/data/{n}" for n in TODAY_SIMPLEMMA]
    )


def test_wordfreq_small_is_what_detect_knows() -> None:
    trim = json.loads(POLICY.read_text())["trim"]
    assert sorted(trim["wordfreq_small"]) == sorted(detect.LANGS)
    assert len(trim["wordfreq_small"]) == len(set(trim["wordfreq_small"]))


def test_policy_has_trim_and_bundles() -> None:
    policy = json.loads(POLICY.read_text())
    assert set(policy) == {"trim", "bundles"}
    assert set(policy["trim"]) == {"simplemma", "wordfreq_large", "wordfreq_small"}
    assert policy["bundles"]["full-image"] == {
        "packs": ["dictionary-nl", "sentences-nl", "mt-nl-en"],
        "grammar": True,
    }
    assert policy["bundles"]["desktop-offline"] == {
        "packs": ["dictionary-nl", "sentences-nl", "mt-nl-en", "tts-nl", "audio-nl"],
        "optional": ["audio-nl"],
        "grammar": True,
    }


def test_trim_script_imports_stdlib_only() -> None:
    """It runs in the Docker venv stage before the project's dependencies are usable."""
    tree = ast.parse(SCRIPT.read_text())
    modules = set()
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            modules |= {a.name.split(".")[0] for a in node.names}
        elif isinstance(node, ast.ImportFrom):
            assert node.level == 0 and node.module
            modules.add(node.module.split(".")[0])
    assert modules
    assert modules <= set(sys.stdlib_module_names) | {"__future__"}, modules


# ---- bundles -------------------------------------------------------------------------------

# What the published -full image ships (images.yml nlp-full: dist/packs into full.Dockerfile).
FULL_IMAGE = {"dictionary-nl", "sentences-nl", "mt-nl-en"}
# Every pack published today, so a bundle that grows by accident shows up.
ALL = ("dictionary-nl", "sentences-nl", "mt-nl-en", "audio-nl", "tts-nl", "levels-nl", "asr-nl")


def test_every_bundle_pack_is_in_packs_json() -> None:
    manifest = json.loads((NLP / "src" / "vuurtoren_nlp" / "packs.json").read_text())["packs"]
    for name, bundle in json.loads(POLICY.read_text())["bundles"].items():
        assert set(bundle["packs"]) <= set(manifest), name
        assert set(bundle.get("optional", [])) <= set(bundle["packs"]), name


@pytest.fixture
def host(tmp_path: Path) -> Iterator[tuple[str, dict]]:
    """A data host on localhost with every pack at packs-<version>/, and its manifest."""
    root = tmp_path / "host"
    manifest: dict = {"format": 1, "packs": {}}
    for i, name in enumerate(ALL):
        version = f"1.0.{i}"
        src = tmp_path / "src" / name
        src.mkdir(parents=True)
        (src / "data").write_text(name)
        (root / f"packs-{version}").mkdir(parents=True)
        archive = root / f"packs-{version}" / f"{name}-{version}.tar.gz"
        build_packs.make_archive(src, archive)
        manifest["packs"][name] = {
            "version": version,
            "sha256": hashlib.sha256(archive.read_bytes()).hexdigest(),
            "size": archive.stat().st_size,
        }

    class Handler(http.server.SimpleHTTPRequestHandler):
        def __init__(self, *a, **kw) -> None:  # type: ignore[no-untyped-def]
            super().__init__(*a, directory=str(root), **kw)

        def log_message(self, *a) -> None:  # type: ignore[no-untyped-def]
            pass

    server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
    threading.Thread(target=server.serve_forever, daemon=True).start()
    try:
        yield f"http://127.0.0.1:{server.server_port}/packs-{{version}}", manifest
    finally:
        server.shutdown()
        server.server_close()


def _fake_grammar(monkeypatch: pytest.MonkeyPatch) -> list[Path]:
    """build_grammar runs spaCy over the sentences: here it only leaves a file."""
    seen: list[Path] = []

    def fake(sentences: Path, out: Path) -> Path:
        seen.append(sentences)
        dest = out / "grammar-examples-nl-test.tar.gz"
        dest.write_bytes(b"g")
        return dest

    monkeypatch.setattr(build_packs, "build_grammar", fake)
    return seen


def _drop(host: tuple[str, dict], tmp_path: Path, name: str) -> None:
    version = host[1]["packs"][name]["version"]
    (tmp_path / "host" / f"packs-{version}" / f"{name}-{version}.tar.gz").unlink()


def test_full_image_bundle_downloads_exactly_its_packs_and_grammar(
    host: tuple[str, dict], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    url, manifest = host
    seen = _fake_grammar(monkeypatch)
    out = tmp_path / "out"
    out.mkdir()
    assert build_packs.bundle(manifest, "full-image", out, url=url) == 0
    names = {f.name for f in out.iterdir()}
    want = {f"{n}-{manifest['packs'][n]['version']}.tar.gz" for n in FULL_IMAGE}
    assert names == want | {"grammar-examples-nl-test.tar.gz"}
    assert [p.name for p in seen] == ["sentences-nl.sqlite"]


def test_full_image_bundle_from_data(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    """full.Dockerfile's source build: no asr-nl in the data dir, and none is asked for."""
    seen = _fake_grammar(monkeypatch)
    data = tmp_path / "data"
    (data / "mt-nl-en").mkdir(parents=True)
    (data / "mt-nl-en" / "model.bin").write_text("m")
    for f in ("dictionary-nl.sqlite", "sentences-nl.sqlite"):
        (data / f).write_text(f)
    manifest = {"format": 1, "packs": {n: {"version": "2.0.0"} for n in ALL}}
    out = tmp_path / "out"
    out.mkdir()
    assert build_packs.bundle(manifest, "full-image", out, data=data) == 0
    names = {f.name for f in out.iterdir()}
    assert names == {f"{n}-2.0.0.tar.gz" for n in FULL_IMAGE} | {"grammar-examples-nl-test.tar.gz"}
    assert seen == [data / "sentences-nl.sqlite"]
    for n in FULL_IMAGE:
        assert manifest["packs"][n]["sha256"] and manifest["packs"][n]["size"]
    assert "sha256" not in manifest["packs"]["asr-nl"]


def test_desktop_offline_without_audio_works(
    host: tuple[str, dict], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    url, manifest = host
    _fake_grammar(monkeypatch)
    _drop(host, tmp_path, "audio-nl")
    out = tmp_path / "out"
    out.mkdir()
    assert build_packs.bundle(manifest, "desktop-offline", out, url=url) == 0
    got = {f.name.rsplit("-", 1)[0] for f in out.glob("*.tar.gz")}
    assert got == {"dictionary-nl", "sentences-nl", "mt-nl-en", "tts-nl", "grammar-examples-nl"}


def test_desktop_offline_without_tts_fails(
    host: tuple[str, dict], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    url, manifest = host
    _fake_grammar(monkeypatch)
    _drop(host, tmp_path, "tts-nl")
    out = tmp_path / "out"
    out.mkdir()
    assert build_packs.bundle(manifest, "desktop-offline", out, url=url) != 0


def test_bundle_checks_size_and_digest(
    host: tuple[str, dict], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    url, manifest = host
    _fake_grammar(monkeypatch)
    manifest["packs"]["mt-nl-en"]["size"] += 1
    out = tmp_path / "out"
    out.mkdir()
    assert build_packs.bundle(manifest, "full-image", out, url=url) != 0


def _sidecar_src(tmp_path: Path, leave_out: str) -> Path:
    manifest = json.loads((NLP / "src" / "vuurtoren_nlp" / "packs.json").read_text())["packs"]
    src = tmp_path / "packs"
    src.mkdir()
    for name, entry in manifest.items():
        if name != leave_out:
            (src / f"{name}-{entry['version']}.tar.gz").write_bytes(b"x")
    (src / "grammar-examples-nl-1-abc.tar.gz").write_bytes(b"g")
    return src


def test_sidecar_copies_the_desktop_offline_bundle(tmp_path: Path) -> None:
    out = tmp_path / "sidecar"
    build_sidecar.copy_packs(_sidecar_src(tmp_path, "audio-nl"), out)
    got = {f.name.rsplit("-", 1)[0] for f in (out / "packs").iterdir()}
    # Only the bundle: asr-nl and levels-nl in the source dir stay out.
    assert got == {"dictionary-nl", "sentences-nl", "mt-nl-en", "tts-nl", "grammar-examples-nl-1"}


def test_sidecar_needs_tts(tmp_path: Path) -> None:
    with pytest.raises(SystemExit):
        build_sidecar.copy_packs(_sidecar_src(tmp_path, "tts-nl"), tmp_path / "sidecar")


def test_full_dockerfile_reads_the_bundle() -> None:
    """Its URL and source paths fetch or build what the published -full image ships."""
    text = (NLP / "full.Dockerfile").read_text()
    code = [line for line in text.splitlines() if not line.lstrip().startswith("#")]
    calls = [line for line in code if "build_packs.py" in line and "--out" in line]
    assert len(calls) == 2
    assert all("--bundle full-image" in line for line in calls)
    assert "--grammar-from" not in text.split("FROM ${BASE} AS packs")[1]


# ---- guard: every build reads the policy ----------------------------------------------------

REPO = NLP.parents[1]
# Each file and what it must call instead of keeping its own list.
READERS = {
    ".github/workflows/ci.yml": ("--bundle full-image", "trim_site_packages.py --expect"),
    ".github/workflows/images.yml": ("--bundle full-image",),
    ".github/workflows/sidecar-check.yml": ("--bundle full-image",),
    ".github/actions/desktop-prep/action.yml": ("--bundle desktop-offline",),
    "server/nlp/full.Dockerfile": ("--bundle full-image",),
    "server/nlp/Dockerfile": ("trim_site_packages.py",),
    "server/nlp/desktop/build_sidecar.py": ("trim_site_packages.py", '["desktop-offline"]'),
}
# Signs of a list kept by hand: pack names passed one by one, a wordfreq regex, a skip list.
LISTS = ("--only", "small_(", "small_\\(", "large_nl", "nl.plzma", "levels-nl", "asr-nl")


def test_builds_read_the_policy() -> None:
    for path, calls in READERS.items():
        text = (REPO / path).read_text()
        for call in calls:
            assert call in text, f"{path} does not call {call}"
        code = text.replace("--only-shell", "")  # playwright's flag in ci.yml
        for sign in LISTS:
            assert sign not in code, f"{path} keeps its own list ({sign})"


def test_pack_caches_follow_the_policy() -> None:
    """A changed bundle must not ship the archives cached for the old one."""
    for path in (".github/workflows/ci.yml", ".github/workflows/images.yml"):
        keys = [
            line for line in (REPO / path).read_text().splitlines() if "key: nlp-packs-" in line
        ]
        assert keys, path
        assert all("server/nlp/src/vuurtoren_nlp/pack_policy.json" in k for k in keys), path


# ---- the frozen desktop helper can use the voice (start_check.py) ----------------------------


def test_start_check_fails_when_the_helper_cannot_use_the_voice() -> None:
    import start_check

    def health(tts: dict) -> dict:
        return {"status": "ok", "packs": {"mode": "off", "items": {"tts-nl": tts}}}

    assert start_check.voice_problem(health({"state": "missing", "usable": True})) == ""
    reason = "no runtime: tts-nl needs piper, which is not installed here"
    problem = start_check.voice_problem(health({"usable": False, "reason": reason}))
    assert "tts-nl" in problem and reason in problem
    # An older server without the key, or no tts-nl at all, is a failure too.
    assert start_check.voice_problem(health({"state": "missing"}))
    assert start_check.voice_problem({"status": "ok"})


def test_start_check_with_detector_fails_when_the_helper_has_no_layout_detector() -> None:
    import start_check

    assert start_check.detector_problem({"layoutDetector": True}) == ""
    problem = start_check.detector_problem(
        {
            "layoutDetector": False,
            "layoutDetectorError": "RuntimeError: the model could not be loaded",
        }
    )
    assert "layout detector" in problem and "RuntimeError" in problem
    # An older server without the key is a failure too.
    assert start_check.detector_problem({"status": "ok"})


def test_the_sidecar_ships_the_license_texts(tmp_path: Path) -> None:
    """Apache-2.0 4(a): the ported PaddleX code and the detector model go out with the license,
    as in the Docker image."""
    build_sidecar.copy_licenses(tmp_path)
    for name in ("LICENSES/Apache-2.0.txt", "DATA_LICENSES.md"):
        assert (tmp_path / name).read_bytes() == (NLP / name).read_bytes()
