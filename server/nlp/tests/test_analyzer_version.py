"""The analyzer version moves with what shapes a token, never with the grammar detectors: a
detector change must not analyse stored texts again (their extras stay valid). Detectors have
their own versions: GRAMMAR_VERSION on the device and ``detector_version()`` for the cache."""

from pathlib import Path

import pytest

from vuurtoren_nlp import analyzer, grammar, grammar_examples


def test_a_detector_change_leaves_the_analyzer_version(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    analyzer.reset()
    before = analyzer.analyzer_version()
    detectors_before = grammar_examples.detector_version()
    changed = tmp_path / "grammar.py"
    changed.write_bytes(Path(grammar.__file__).read_bytes() + b"\n# a changed detector\n")
    monkeypatch.setattr(grammar, "__file__", str(changed))
    analyzer.reset()
    try:
        assert analyzer.analyzer_version() == before
        assert grammar_examples.detector_version() != detectors_before
    finally:
        monkeypatch.undo()
        analyzer.reset()
