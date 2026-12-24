"""SyntaxDot's parse in ``syn``; skipped where SyntaxDot isn't set up."""

from pathlib import Path

import pytest

from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.syntax import syntaxdot_dir

LOCAL = Path("~/.local/share/vuurtoren/syntaxdot").expanduser()


def test_without_syntaxdot_no_syn(monkeypatch):
    monkeypatch.delenv("VUURTOREN_SYNTAXDOT_DIR", raising=False)
    [a] = analyze_texts("nl", ["Er komt mist van de zee."])
    assert all(t.syn is None for t in a.tokens)


@pytest.mark.skipif(not (LOCAL / "bin" / "syntaxdot").exists(), reason="SyntaxDot not installed")
def test_syntaxdot_parse_on_the_same_words(monkeypatch):
    monkeypatch.setenv("VUURTOREN_SYNTAXDOT_DIR", str(LOCAL))
    assert syntaxdot_dir() is not None
    [a] = analyze_texts("nl", ["Er komt mist van de zee. Hij doet de deur open."])
    words = {t.text: t for t in a.tokens}
    # spaCy reads "mist" as a verb; SyntaxDot as the noun it is.
    assert words["mist"].syn is not None and words["mist"].syn.pos == "NOUN"
    assert words["komt"].syn.dep == "ROOT"
    # the split verb's particle, found by the usual code on SyntaxDot's parse
    assert words["open"].syn.particle_of == words["doet"].i
    assert [t.text for t in a.tokens] == [
        "Er",
        "komt",
        "mist",
        "van",
        "de",
        "zee",
        ".",
        "Hij",
        "doet",
        "de",
        "deur",
        "open",
        ".",
    ]


def test_one_root_per_sentence():
    from vuurtoren_nlp.syntax import _one_root

    # "Ze begroet meneer": two roots from SyntaxDot; the verb stays the root
    cols = [
        ["1", "Ze", "ze", "PRON", "_", "_", "2", "obj"],
        ["2", "begroet", "begroeten", "VERB", "_", "VerbForm=Fin", "0", "root"],
        ["3", "meneer", "meneer", "NOUN", "_", "_", "0", "root"],
    ]
    _one_root(cols)
    assert [c[6] for c in cols] == ["2", "0", "2"]
    assert cols[2][7] == "dep"


# --- SyntaxDot's own lemma as one more candidate (needs the Kaikki dictionary DB) ---
from vuurtoren_nlp.lexicon import get_lexicon  # noqa: E402
from vuurtoren_nlp.pipeline import syntax_lemma  # noqa: E402

needs_db = pytest.mark.skipif(not get_lexicon().available, reason="Kaikki dictionary DB not built")


@needs_db
@pytest.mark.parametrize(
    ("surface", "pos", "ours", "theirs", "primary"),
    [
        # ours is no word of its own: theirs wins
        ("geheugen", "NOUN", "geheug", "geheugen", "geheugen"),
        ("schiep", "VERB", "schapen", "scheppen", "scheppen"),
        ("weeks", "NOUN", "weeks", "week", "week"),
        ("voorbijgaat", "ADP", "voorbijgaat", "voorbijgaan", "voorbijgaan"),
        # what we do on purpose stays
        ("doet", "VERB", "dichtdoen", "doen", "dichtdoen"),
        ("broertjes", "NOUN", "broertje", "broer", "broertje"),
        ("beetje", "NOUN", "beetje", "beet", "beetje"),
        ("volgende", "VERB", "volgend", "volgen", "volgend"),
        # theirs is only a form, or no word: ignored
        ("lachten", "VERB", "meelachen", "lachten", "meelachen"),
        ("Ziet", "VERB", "zien", "zietn", "zien"),
        # both are words of their own: ours stays
        ("jongen", "NOUN", "jongen", "jong", "jongen"),
        ("mij", "PRON", "mij", "me", "mij"),
    ],
)
def test_syntax_lemma(surface, pos, ours, theirs, primary):
    got, alts = syntax_lemma("nl", surface, pos, ours, [], theirs)
    assert got == primary
    if got != ours:
        assert ours in alts  # ours is still tried by the matcher


def test_syntax_lemma_without_a_parse_changes_nothing():
    assert syntax_lemma("nl", "kat", "NOUN", "kat", ["x"], None) == ("kat", ["x"])


# --- Settings downloads SyntaxDot on a Linux computer ---
def test_syntaxdot_download_does_not_start_where_it_cannot_run(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from vuurtoren_nlp import syntaxdot_get
    from vuurtoren_nlp.app import app

    monkeypatch.setenv("VUURTOREN_SYNTAXDOT_DIR", str(tmp_path / "sd"))
    monkeypatch.setattr(syntaxdot_get, "supported", lambda: False)
    body = TestClient(app).post("/admin/syntaxdot").json()
    assert body["started"] is False
    assert body["supported"] is False and body["installed"] is False


def test_syntaxdot_download_does_not_start_when_it_is_in(monkeypatch, tmp_path):
    from fastapi.testclient import TestClient

    from vuurtoren_nlp import syntaxdot_get
    from vuurtoren_nlp.app import app

    sd = tmp_path / "sd"
    (sd / "bin").mkdir(parents=True)
    (sd / "nl").mkdir()
    (sd / "bin" / "syntaxdot").write_text("")
    (sd / "nl" / "syntaxdot.conf").write_text("")
    monkeypatch.setenv("VUURTOREN_SYNTAXDOT_DIR", str(sd))
    monkeypatch.setattr(syntaxdot_get, "supported", lambda: True)
    body = TestClient(app).post("/admin/syntaxdot").json()
    assert body["started"] is False and body["installed"] is True


def test_syntaxdot_download_needs_zstd(monkeypatch, tmp_path):
    from vuurtoren_nlp import syntaxdot_get

    monkeypatch.setattr(syntaxdot_get.shutil, "which", lambda _: None)
    with pytest.raises(RuntimeError, match="zstd"):
        syntaxdot_get.install(tmp_path / "sd")


def test_a_syntaxdot_that_cannot_run_keeps_spacys_parse(monkeypatch, tmp_path, caplog):
    """The 0.2.14 server image lacked libgomp: SyntaxDot exited 127 and every analysis was a
    500. A SyntaxDot that can't run now leaves spaCy's parse in place."""
    (tmp_path / "bin").mkdir()
    (tmp_path / "nl").mkdir()
    (tmp_path / "nl" / "syntaxdot.conf").write_text("")
    binary = tmp_path / "bin" / "syntaxdot"
    binary.write_text(
        "#!/bin/sh\necho 'libgomp.so.1: cannot open shared object file' >&2\nexit 127\n"
    )
    binary.chmod(0o755)
    monkeypatch.setenv("VUURTOREN_SYNTAXDOT_DIR", str(tmp_path))
    monkeypatch.setattr("vuurtoren_nlp.syntax.platform.system", lambda: "Linux")
    monkeypatch.setattr("vuurtoren_nlp.syntax.platform.machine", lambda: "x86_64")
    [a] = analyze_texts("nl", ["Er komt mist van de zee."])
    assert [t.text for t in a.tokens][:3] == ["Er", "komt", "mist"]
    assert all(t.syn is None for t in a.tokens)
    from vuurtoren_nlp.health import health_report

    assert "libgomp" in (health_report()["syntaxdotError"] or "")
    # A report can carry the log, and what SyntaxDot says can quote the sentence.
    assert "SyntaxDot failed" in caplog.text
    assert "127" in caplog.text
    assert "libgomp" not in caplog.text
