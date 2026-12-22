"""``/grammar`` and ``/grammar/examples`` over the real pipeline on a tiny corpus."""

import sqlite3
import sys
from collections.abc import Iterable
from pathlib import Path

import pytest
from fastapi.testclient import TestClient

from vuurtoren_nlp import app as app_module
from vuurtoren_nlp import grammar_examples, packs
from vuurtoren_nlp.app import app
from vuurtoren_nlp.grammar_examples import GrammarExamples
from vuurtoren_nlp.pipeline import analyze_texts
from vuurtoren_nlp.sentences import build_sentence_db

client = TestClient(app)

PAIRS = [
    (1, "Morgen ga ik naar school.", "I am going to school tomorrow."),
    (2, "Gisteren kocht hij een nieuwe fiets.", "Yesterday he bought a new bike."),
    (3, "Ik blijf thuis omdat het regent.", "I stay home because it rains."),
    (4, "Ik ben moe.", "I am tired."),
    (5, "Zij heeft de brief gisteren gelezen.", "She read the letter yesterday."),
    (6, "Vandaag werkt hij thuis.", "Today he works at home."),
]


def use_ids(monkeypatch: pytest.MonkeyPatch, ids: Iterable[int]) -> None:
    """The list of read sentences holds Tatoeba ids, so made-up sentences need their own."""
    monkeypatch.setattr(grammar_examples, "EXAMPLE_IDS", frozenset(ids))


@pytest.fixture
def sentence_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    path = tmp_path / "sentences.sqlite"
    build_sentence_db(PAIRS, lambda texts: analyze_texts("nl", texts), path)
    use_ids(monkeypatch, (i for i, _, _ in PAIRS))
    monkeypatch.setenv("VUURTOREN_SENTENCES_PATH", str(path))
    monkeypatch.setenv("VUURTOREN_GRAMMAR_CACHE_PATH", str(tmp_path / "cache.sqlite"))
    return path


def test_grammar_endpoint() -> None:
    texts = ["Morgen ga ik naar school. Ik ben moe.", "Hij heeft het boek gelezen.", ""]
    res = client.post("/grammar", json={"lang": "nl", "texts": texts})
    assert res.status_code == 200
    first, second, third = res.json()
    inversion = [h for h in first if h["topic"] == "inversion"]
    assert len(inversion) == 1
    assert inversion[0]["sentence"] == "Morgen ga ik naar school."
    assert (inversion[0]["start"], inversion[0]["end"]) == (0, 25)
    assert any(h["topic"] == "perfect-tense" for h in second)
    assert third == []


def test_grammar_tokens_index_the_analysis() -> None:
    text = "Gisteren heb ik de kinderen gezien."
    (analysis,) = analyze_texts("nl", [text])
    hits = client.post("/grammar", json={"lang": "nl", "texts": [text]}).json()[0]
    perfect = next(h for h in hits if h["topic"] == "perfect-tense")
    assert [analysis.tokens[i].text for i in perfect["tokens"]] == ["heb", "gezien"]


def test_grammar_validates_input() -> None:
    assert client.post("/grammar", json={"lang": "xx", "texts": []}).status_code == 422
    assert client.post("/grammar", json={"lang": "nl"}).status_code == 422


def test_examples_endpoint(sentence_db: Path) -> None:
    res = client.get("/grammar/examples", params={"topic": "inversion", "limit": 5})
    assert res.status_code == 200
    examples = res.json()
    texts = {e["text"] for e in examples}
    assert "Morgen ga ik naar school." in texts
    assert "Ik ben moe." not in texts
    first = next(e for e in examples if e["text"] == "Morgen ga ik naar school.")
    assert first["translation"] == "I am going to school tomorrow."
    assert [first["text"][a:b] for a, b in first["marks"]] == ["ga", "ik"]
    assert first["source"] == "tatoeba"


def test_examples_unknown_topic_and_bad_input(sentence_db: Path) -> None:
    assert client.get("/grammar/examples", params={"topic": "register"}).json() == []
    assert client.get("/grammar/examples", params={"topic": "Bad Topic"}).status_code == 422
    assert client.get("/grammar/examples", params={"topic": "er", "limit": 401}).status_code == 422


def test_examples_missing_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("VUURTOREN_SENTENCES_PATH", str(tmp_path / "nope.sqlite"))
    res = client.get("/grammar/examples", params={"topic": "inversion"})
    assert res.status_code == 503
    assert "build_sentences" in res.json()["detail"]


def test_examples_scan_is_cached_and_incremental(sentence_db: Path, tmp_path: Path) -> None:
    cache = tmp_path / "scan.sqlite"
    ex = GrammarExamples(sentence_db, cache)
    assert ex.examples("perfect-tense", 1)
    con = sqlite3.connect(cache)
    scanned = int(con.execute("SELECT value FROM meta WHERE key='cursor'").fetchone()[0])
    assert scanned > 0
    con.close()
    # A second request is answered from the cache without scanning further.
    again = GrammarExamples(sentence_db, cache).examples("perfect-tense", 1)
    assert [e["text"] for e in again] == ["Zij heeft de brief gisteren gelezen."]
    con = sqlite3.connect(cache)
    assert int(con.execute("SELECT value FROM meta WHERE key='cursor'").fetchone()[0]) == scanned
    con.close()


def test_examples_cache_resets_when_detectors_change(
    sentence_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    from vuurtoren_nlp import grammar_examples

    cache = tmp_path / "v.sqlite"
    GrammarExamples(sentence_db, cache).examples("inversion", 1)
    monkeypatch.setattr(grammar_examples, "detector_version", lambda: "changed")
    GrammarExamples(sentence_db, cache).examples("er", 1, budget_s=0)
    con = sqlite3.connect(cache)
    assert con.execute("SELECT value FROM meta WHERE key='version'").fetchone()[0] == "changed"
    assert con.execute("SELECT COUNT(*) FROM examples").fetchone()[0] == 0
    con.close()


def test_detector_version_covers_rule_lists(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The detectors read the word lists in rules/nl/, so a changed list changes the version."""
    import shutil

    from vuurtoren_nlp import grammar_examples, rules

    copy = tmp_path / "nl"
    shutil.copytree(rules._DIR, copy)
    before = grammar_examples.detector_version()
    monkeypatch.setattr(rules, "_DIR", copy)
    assert grammar_examples.detector_version() == before  # same bytes, same version
    days = copy / "days.txt"
    days.write_bytes(days.read_bytes() + b"\n# changed\n")
    assert grammar_examples.detector_version() != before


def test_examples_read_only_cache(
    sentence_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A precomputed cache in a read-only directory (the Docker /data) is read, never written."""
    from vuurtoren_nlp import grammar_examples

    cache = tmp_path / "ro" / "cache.sqlite"
    cache.parent.mkdir()
    full = GrammarExamples(sentence_db, cache).examples("inversion", 5)
    assert full
    scanned = GrammarExamples(sentence_db, cache).progress()[0]
    monkeypatch.setattr(grammar_examples.os, "access", lambda *_a, **_k: False)
    ro = GrammarExamples(sentence_db, cache)
    assert not ro.writable()
    assert ro.examples("inversion", 5) == full
    # No scanning: a topic missing from the cache simply has fewer (or no) examples.
    ro.examples("perfect-tense", 5)
    assert ro.progress()[0] == scanned
    # A cache built by other detectors is not trusted.
    monkeypatch.setattr(grammar_examples, "detector_version", lambda: "changed")
    assert ro.examples("inversion", 5) == []
    # No cache at all: empty, no error.
    assert GrammarExamples(sentence_db, tmp_path / "none" / "c.sqlite").examples("er", 3) == []


def test_app_module_exposes_routes() -> None:
    paths = set(app_module.app.openapi()["paths"])
    assert {"/grammar", "/grammar/examples"} <= paths
    # The router table too, so a route left out of the schema would still show.
    from vuurtoren_nlp.routes import text

    assert {"/grammar", "/grammar/examples"} <= {r.path for r in text.router.routes}


NAMES = ["Jan", "Piet", "Anna", "Sara", "Tom", "Eva", "Noor", "Daan", "Lotte"]
PLACES = ["school", "huis", "kantoor", "Amsterdam", "bed"]


@pytest.fixture
def negation_db(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    """45 sentences with "niet", more than the 40 a request without a limit gets."""
    texts = [f"{name} gaat vandaag niet naar {place}." for name in NAMES for place in PLACES]
    path = tmp_path / "negation.sqlite"
    pairs = [(i, text, "Not today.") for i, text in enumerate(texts, 1)]
    build_sentence_db(pairs, lambda t: analyze_texts("nl", t), path)
    use_ids(monkeypatch, (i for i, _, _ in pairs))
    monkeypatch.setenv("VUURTOREN_SENTENCES_PATH", str(path))
    monkeypatch.setenv("VUURTOREN_GRAMMAR_CACHE_PATH", str(tmp_path / "negation-cache.sqlite"))
    return path


def test_examples_up_to_400(negation_db: Path) -> None:
    res = client.get("/grammar/examples", params={"topic": "negation", "limit": 400})
    assert res.status_code == 200
    assert 40 < len(res.json()) <= 400
    over = client.get("/grammar/examples", params={"topic": "negation", "limit": 401})
    assert over.status_code == 422


def test_examples_without_a_limit_are_40(negation_db: Path) -> None:
    """The app of 0.4.8 and 0.4.9 asks without a limit or with 40."""
    client.get("/grammar/examples", params={"topic": "negation", "limit": 400})
    bare = client.get("/grammar/examples", params={"topic": "negation"}).json()
    asked = client.get("/grammar/examples", params={"topic": "negation", "limit": 40}).json()
    assert len(bare) == 40
    assert bare == asked
    assert set(bare[0]) == {"text", "translation", "marks", "note", "source"}


def test_a_cache_with_another_limit_is_built_again(
    negation_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    cache = tmp_path / "c.sqlite"
    monkeypatch.setattr(grammar_examples, "MAX_PER_TOPIC", 40)
    old = GrammarExamples(negation_db, cache)
    old.examples("negation", 40, budget_s=5)
    assert old.progress()[0] > 0
    monkeypatch.setattr(grammar_examples, "MAX_PER_TOPIC", 400)
    new = GrammarExamples(negation_db, cache)
    assert not new.cache_version_ok()
    new.examples("negation", 400, budget_s=0)
    assert new.progress()[0] == 0


def test_build_script_scans_all_sentences_by_default(
    sentence_db: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "scripts"))
    import build_grammar_examples

    scans = iter([(60_000, False), (97_108, True)])
    monkeypatch.setattr(GrammarExamples, "examples", lambda *_a, **_k: [])
    monkeypatch.setattr(GrammarExamples, "progress", lambda _self: next(scans))
    monkeypatch.setattr(sys, "argv", ["build_grammar_examples.py"])
    assert build_grammar_examples.main() == 0
    assert next(scans, None) is None  # it went on past 60,000 to the end


def test_build_script_prints_what_each_topic_has_at_the_end(
    sentence_db: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    """Every request moves the shared scan, so a topic counted early can have more at the end."""
    monkeypatch.syspath_prepend(str(Path(__file__).resolve().parents[1] / "scripts"))
    import build_grammar_examples

    found = 0

    def examples(_self: GrammarExamples, _topic: str, _limit: int, budget_s: float) -> list[None]:
        nonlocal found
        found += budget_s > 0
        return [None] * found

    monkeypatch.setattr(GrammarExamples, "examples", examples)
    monkeypatch.setattr(GrammarExamples, "progress", lambda _self: (45, True))
    monkeypatch.setattr(sys, "argv", ["build_grammar_examples.py"])
    assert build_grammar_examples.main() == 0
    assert {int(line.split()[1]) for line in capsys.readouterr().out.splitlines()} == {found}


def test_a_sentence_outside_the_list_is_never_stored_or_served(
    negation_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    listed = set(range(1, 46, 3))
    use_ids(monkeypatch, listed)
    served = client.get("/grammar/examples", params={"topic": "negation", "limit": 400}).json()
    con = sqlite3.connect(negation_db)
    want = {t for i, t in con.execute("SELECT id, text FROM sentences") if i in listed}
    con.close()
    assert {e["text"] for e in served} == want
    con = sqlite3.connect(tmp_path / "negation-cache.sqlite")
    assert {r[0] for r in con.execute("SELECT DISTINCT sid FROM examples")} == listed
    con.close()


def test_the_scan_keeps_its_order(
    negation_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The stored cursor counts into this order, so it must not move."""
    con = sqlite3.connect(negation_db)
    want = [
        r[0]
        for r in con.execute(
            "SELECT text FROM sentences WHERE n_words BETWEEN 5 AND 14"
            " ORDER BY (id * 2654435761) % 4294967296, id"
        )
    ]
    con.close()
    seen: list[str] = []

    def record(lang: str, texts: list[str]):
        seen.extend(texts)
        return analyze_texts(lang, texts)

    monkeypatch.setattr(grammar_examples, "analyze_texts", record)
    monkeypatch.setattr(grammar_examples, "BATCH", 4)
    cache = tmp_path / "order.sqlite"
    GrammarExamples(negation_db, cache).examples("negation", 3)  # stops early
    assert 0 < len(seen) < len(want)
    GrammarExamples(negation_db, cache).examples("negation", 400)  # resumes at the cursor
    assert seen == want


def test_only_listed_sentences_are_analysed_and_in_the_same_order(
    negation_db: Path, tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    listed = set(range(1, 46, 2))
    use_ids(monkeypatch, listed)
    con = sqlite3.connect(negation_db)
    want = [
        text
        for i, text in con.execute(
            "SELECT id, text FROM sentences WHERE n_words BETWEEN 5 AND 14"
            " ORDER BY (id * 2654435761) % 4294967296, id"
        )
        if i in listed
    ]
    con.close()
    seen: list[str] = []

    def record(lang: str, texts: list[str]):
        seen.extend(texts)
        return analyze_texts(lang, texts)

    monkeypatch.setattr(grammar_examples, "analyze_texts", record)
    monkeypatch.setattr(grammar_examples, "BATCH", 4)
    cache = GrammarExamples(negation_db, tmp_path / "listed.sqlite")
    cache.examples("negation", 400)
    assert seen == want
    assert cache.progress() == (len(listed), True)
    # Asking for more than the list holds does not scan again.
    assert len(cache.examples("negation", 400)) == len(listed)
    assert seen == want


def test_a_changed_id_list_builds_the_cache_again(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import shutil

    from vuurtoren_nlp import rules

    copy = tmp_path / "nl"
    shutil.copytree(rules._DIR, copy)
    monkeypatch.setattr(rules, "_DIR", copy)
    before = grammar_examples.detector_version()
    ids = copy / "example_ids.txt"
    ids.write_bytes(ids.read_bytes() + b"\n999999999\n")
    assert grammar_examples.detector_version() != before


def test_a_device_reads_the_whole_list() -> None:
    """The build on a device stops at GRAMMAR_SCAN_MAX, so the list has to be shorter."""
    assert 0 < len(grammar_examples.EXAMPLE_IDS) < packs.GRAMMAR_SCAN_MAX
