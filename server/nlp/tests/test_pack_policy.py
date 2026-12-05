"""pack_policy.json: the trim lists the image and the desktop helper share (ARCH5)."""

from __future__ import annotations

import ast
import importlib.util
import json
import subprocess
import sys
from pathlib import Path

from vuurtoren_nlp import detect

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
