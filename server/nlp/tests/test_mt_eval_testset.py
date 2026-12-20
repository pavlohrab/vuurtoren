"""The translation test set: buckets, the fixed split, the article's text, the context lookups."""

from __future__ import annotations

import json
import sqlite3
import sys
from collections import Counter
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.testset import (  # noqa: E402
    Item,
    NewsCacheMissing,
    bucket_of,
    build_testset,
    group_of,
    load_items,
    load_paragraphs,
    paragraph_of,
    pick_salt,
    previous_of,
    split_items,
    wiki_paragraphs,
)


def _item(id: str, source: str = "tatoeba", words: int = 5, **kw: object) -> Item:
    base: dict[str, object] = {
        "id": id,
        "nl": f"Zin {id}.",
        "source": source,
        "level": None,
        "words": words,
        "bucket": bucket_of(words),
        "split": "test",
        "doc": None,
        "para": None,
        "idx": None,
        "ref_en": None,
        "ref_kind": "none",
        "licence": "CC BY 2.0 FR",
    }
    base.update(kw)
    return Item(**base)  # type: ignore[arg-type]


def test_bucket_edges() -> None:
    assert bucket_of(10) == "short"
    assert bucket_of(11) == "medium"
    assert bucket_of(20) == "medium"
    assert bucket_of(21) == "long"


def _story(doc: str, n: int, words: int = 5, **kw: object) -> Item:
    return _item(f"{doc}:{n}", source="story", words=words, doc=doc, para=0, idx=n, **kw)


def _mixed() -> list[Item]:
    items = [_item(f"tatoeba:{n}", words=5 + n) for n in range(20)]
    for d in range(8):
        items += [_story(f"story:s{d}", n, words=5 + 4 * n) for n in range(5)]
    for p in range(6):
        items += [
            _item(f"vuurtoren:1:{3 * p + k}", source="vuurtoren", doc="vuurtoren:1", para=p, idx=k)
            for k in range(3)
        ]
    return items


def _copy(items: list[Item]) -> list[Item]:
    return [Item(**vars(it)) for it in items]


def test_split_is_stable() -> None:
    first = split_items(_copy(_mixed()))
    second = split_items(_copy(_mixed()))
    assert [it.split for it in first] == [it.split for it in second]
    assert {it.split for it in first} == {"build", "test"}


def test_half_of_a_group_does_not_change_when_items_change_elsewhere() -> None:
    before = {it.id: it.split for it in split_items(_copy(_mixed()))}
    changed = [it for it in _copy(_mixed()) if it.id not in ("tatoeba:4", "story:s2:0")]
    changed += [_item("tatoeba:999"), _story("story:new", 0, words=30)]
    after = {it.id: it.split for it in split_items(changed)}
    kept = {"tatoeba:4", "story:s2:0"}
    assert {i: h for i, h in after.items() if i in before} == {
        i: h for i, h in before.items() if i not in kept
    }


def test_no_document_or_article_paragraph_spans_both_halves() -> None:
    items = split_items(_copy(_mixed()))
    halves: dict[str, set[str]] = {}
    for it in items:
        halves.setdefault(group_of(it), set()).add(it.split)
    assert all(len(h) == 1 for h in halves.values())
    assert group_of(items[0]) == "tatoeba:0"
    story = next(it for it in items if it.source == "story")
    assert group_of(story) == story.doc
    article = [it for it in items if it.source == "vuurtoren"]
    assert len({group_of(it) for it in article}) == 6
    assert {it.split for it in article} == {"build", "test"}


def test_a_build_mark_takes_its_whole_group_to_build() -> None:
    items = _copy(_mixed())
    for salt_try in range(50):
        trial = split_items(_copy(items), salt=f"t{salt_try}")
        para = next(it for it in trial if it.id == "vuurtoren:1:4")
        if para.split == "test":
            break
    salt = f"t{salt_try}"
    marked = _copy(items)
    next(it for it in marked if it.id == "vuurtoren:1:4").split = "build"
    out = {it.id: it.split for it in split_items(marked, salt=salt)}
    assert {out[f"vuurtoren:1:{k}"] for k in (3, 4, 5)} == {"build"}


def test_pick_salt_balances_the_halves() -> None:
    items = [_item(f"tatoeba:{n}", words=5) for n in range(20)]
    items += [_item(f"tatoeba:{n}", words=25) for n in range(20, 40)]
    salt = pick_salt(_copy(items), base="b", tries=200)
    out = split_items(_copy(items), salt=salt)
    strata = Counter((it.bucket, it.split) for it in out)
    for bucket in ("short", "long"):
        assert abs(strata[(bucket, "build")] - strata[(bucket, "test")]) <= 1
    assert pick_salt(_copy(items), base="b", tries=200) == salt


def test_wiki_paragraphs_drops_noise() -> None:
    html = """
    <div class="mw-parser-output">
    <table class="infobox"><tr><td><p>Infobox tekst.</p></td></tr></table>
    <p>Een toren.<sup>[1]</sup></p>
    <figure><img src="x.jpg"/><figcaption>Een foto.</figcaption></figure>
    <div id="toc" class="toc"><h2 id="mw-toc-heading">Inhoud</h2>
      <ul><li>Geschiedenis.</li></ul></div>
    <table><tr><td>Cel.</td></tr></table>
    <ul><li>Vuurtoren van Texel</li><li>Een lijst met een zin.</li></ul>
    <h2>Literatuur</h2><ul><li>Een boek.</li></ul>
    <h2>Zie ook</h2><p>Weg</p>
    </div>
    """
    assert wiki_paragraphs(html) == ["Een toren.", "Een lijst met een zin."]


def test_wiki_paragraphs_stops_at_the_zie_ook_heading() -> None:
    html = "<p>Een toren.</p><h2>Zie ook</h2><p>Weg.</p>"
    assert wiki_paragraphs(html) == ["Een toren."]


def test_previous_and_paragraph(tmp_path: Path) -> None:
    paras_path = tmp_path / "paragraphs.jsonl"
    sentences = ["Een.", "Twee.", "Drie."]
    paras_path.write_text(json.dumps({"doc": "story:s", "para": 0, "sentences": sentences}) + "\n")
    items_path = tmp_path / "testset.jsonl"
    rows = [
        _item(f"story:s:{n}", source="story", nl=s, doc="story:s", para=0, idx=n)
        for n, s in enumerate(sentences)
    ]
    items_path.write_text("".join(json.dumps(vars(r)) + "\n" for r in rows))

    items = load_items(items_path)
    paras = load_paragraphs(paras_path)

    assert previous_of(items[0], paras) is None
    assert previous_of(items[1], paras) == "Een."
    assert paragraph_of(items[2], paras) == sentences
    assert paragraph_of(_item("tatoeba:1"), paras) is None
    assert previous_of(_item("tatoeba:1"), paras) is None


# Synthetic stand-ins for the two sentences the app got wrong; the test passes their starts.
PAVLO_LOOP = "De wachter stak hier elke avond een groot vuur aan, en de rook was overdag te zien."
PAVLO_EMPTY = "Na vele eeuwen is de oude toren aan de kust helemaal verdwenen."
PAVLO_STARTS = ("De wachter stak hier elke avond", "Na vele eeuwen is de oude toren")


def _fake_analyze(texts: list[str]) -> list[list[tuple[str, int]]]:
    """Sentences end at ". "; words are the space-separated pieces."""
    out = []
    for text in texts:
        parts = [p if p.endswith(".") else p + "." for p in text.split(". ") if p]
        out.append([(p, len(p.split())) for p in parts])
    return out


def _fixtures(tmp_path: Path) -> dict[str, Path]:
    out = tmp_path / "out"
    (out / "sources" / "news").mkdir(parents=True)
    (out / "sources" / "vuurtoren-nlwiki-7.txt").write_text(
        "# header\n"
        f"Een vuurtoren is een toren. {PAVLO_LOOP} {PAVLO_EMPTY}\n"
        "Een tweede alinea met een zin. En nog een zin hier.\n"
    )

    def entry(slug: str, level: str, sentences: list[str]) -> dict[str, object]:
        content, spans = "", []
        for k, s in enumerate(sentences):
            if k:
                content += "\n\n" if k == 2 else " "
            spans.append([len(content), len(content) + len(s), "EN"])
            content += s
        return {"slug": slug, "level": level, "content": content, "sentences": spans}

    long = " ".join(["woord"] * 22) + "."
    stories = [
        entry(
            f"s{lv}{n}", lv, [f"Verhaal {lv} {n} zin {k}." for k in range(3)] + [long + lv + str(n)]
        )
        for lv in ("A1", "A2", "B1", "B2")
        for n in range(2)
    ]
    stories_path = tmp_path / "stories.json"
    stories_path.write_text(json.dumps({"stories": stories}))
    days = ["2026-12-20", "2026-12-19"]
    (out / "sources" / "news" / "index.json").write_text(
        json.dumps({"days": [{"date": d} for d in days]})
    )
    for d in days:
        items = [
            entry(f"n{n}", "A2", [f"Nieuws {d} {n} zin {k}." for k in range(4)]) for n in range(2)
        ]
        (out / "sources" / "news" / f"{d}.json").write_text(json.dumps({"items": items}))
    starter_path = tmp_path / "starter.json"
    starter_path.write_text(
        json.dumps(
            {
                "words": [
                    {
                        "rank": r,
                        "sentence": f"Starterzin nummer {r}.",
                        "translation": "EN",
                        "tatoeba": r if r % 2 else None,
                    }
                    for r in (5, 1500, 3000)
                ]
            }
        )
    )
    db = tmp_path / "sentences.sqlite"
    con = sqlite3.connect(db)
    con.execute(
        "CREATE TABLE sentences"
        " (id INTEGER PRIMARY KEY, text TEXT, translation TEXT, n_words INTEGER)"
    )
    rows = [(i, " ".join(["kort"] * 9) + f" {i}.", "EN", 10) for i in range(1, 6)]
    rows += [(i, " ".join(["lang"] * 24) + f" {i}.", "EN", 25) for i in range(10, 30)]
    con.executemany("INSERT INTO sentences VALUES (?, ?, ?, ?)", rows)
    con.commit()
    con.close()
    return {"out": out, "stories": stories_path, "starter": starter_path, "db": db}


def test_build_testset_keeps_pavlos_sentences_and_whole_groups(tmp_path: Path) -> None:
    f = _fixtures(tmp_path)
    items, paras, notes = build_testset(
        7, f["out"], f["stories"], f["starter"], f["db"], _fake_analyze, pavlo=PAVLO_STARTS
    )
    texts = {it.nl: it for it in items}
    assert texts[PAVLO_LOOP].split == "build"
    assert texts[PAVLO_EMPTY].split == "build"
    assert len(notes["pavlo"]) == 2
    halves: dict[str, set[str]] = {}
    for it in items:
        halves.setdefault(group_of(it), set()).add(it.split)
    assert all(len(h) == 1 for h in halves.values())
    assert {it.source for it in items} == {"vuurtoren", "story", "news", "starter", "tatoeba"}
    assert sum(1 for it in items if it.bucket == "long") >= 0.3 * len(items)
    for it in items:
        if it.doc is not None and it.source != "news":
            assert paragraph_of(it, paras)[it.idx] == it.nl  # type: ignore[index]


def _news_set(tmp_path: Path) -> Path:
    """A one-item set whose item is a news sentence (text left out, as committed)."""
    row = _item("news:2026-12-01/n:1", source="news", nl="", doc="news:2026-12-01/n", para=0, idx=1)
    path = tmp_path / "set" / "testset.jsonl"
    path.parent.mkdir()
    path.write_text(json.dumps(vars(row)) + "\n")
    (path.parent / "paragraphs.jsonl").write_text("")
    return path


def _day_file(folder: Path) -> None:
    folder.mkdir(parents=True, exist_ok=True)
    entry = {
        "slug": "n",
        "level": "A2",
        "content": "Eerste nieuwszin. Tweede nieuwszin.",
        "sentences": [[0, 17, "EN"], [18, 35, "EN"]],
    }
    (folder / "2026-12-01.json").write_text(json.dumps({"items": [entry]}))


class _Gone:
    status_code = 404


def test_a_missing_news_cache_is_a_clear_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx

    monkeypatch.setattr(httpx, "get", lambda *a, **k: _Gone())
    path = _news_set(tmp_path)

    with pytest.raises(NewsCacheMissing) as err:
        load_items(path)

    text = str(err.value)
    assert str(path.parent / "sources" / "news") in text
    assert ".plan/notes/translations/news-cache" in text
    assert "--news-cache" in text


def test_an_unreachable_feed_is_the_same_clear_error(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    import httpx

    def down(*a: object, **k: object) -> None:
        raise httpx.ConnectError("no network")

    monkeypatch.setattr(httpx, "get", down)
    with pytest.raises(NewsCacheMissing, match="news-cache"):
        load_items(_news_set(tmp_path))


def test_news_text_comes_from_a_named_cache(tmp_path: Path) -> None:
    path = _news_set(tmp_path)
    _day_file(tmp_path / "elsewhere")

    items = load_items(path, news_cache=tmp_path / "elsewhere")
    paras = load_paragraphs(
        path.parent / "paragraphs.jsonl", items, news_cache=tmp_path / "elsewhere"
    )

    assert items[0].nl == "Tweede nieuwszin."
    assert paras[("news:2026-12-01/n", 0)] == ["Eerste nieuwszin.", "Tweede nieuwszin."]


def test_the_cli_takes_a_news_cache_and_stops_cleanly_without_one(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    import httpx

    sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
    import mt_bench

    path = _news_set(tmp_path)
    run_dir = path.parent / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    row = {"id": "news:2026-12-01/n:1", "en": "Second.", "mt": "Second.", "rejected": False}
    (run_dir / "translations.jsonl").write_text(json.dumps(row) + "\n")
    argv = ["judge-batch", "--dir", str(path.parent), "--run", "baseline", "--split", "all"]
    argv += ["--judges", "sonnet"]
    monkeypatch.setattr(httpx, "get", lambda *a, **k: _Gone())

    with pytest.raises(SystemExit, match="news-cache"):
        mt_bench.main([*argv, "--job", "a"])

    _day_file(tmp_path / "backup")
    mt_bench.main([*argv, "--job", "b", "--news-cache", str(tmp_path / "backup")])
    assert "1 candidates, 1 batches" in capsys.readouterr().out
