"""The translation test set: buckets, the fixed split, the article's text, the context lookups."""

from __future__ import annotations

import json
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.testset import (  # noqa: E402
    Item,
    bucket_of,
    load_items,
    load_paragraphs,
    paragraph_of,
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


def test_split_is_stable_and_balanced() -> None:
    items = [_item(f"tatoeba:{n}", words=5) for n in range(20)]
    items += [_item(f"story:s:{n}", source="story", words=25) for n in range(20)]
    for it in items:
        it.split = ""  # type: ignore[assignment]
    items[3].split = "build"
    items[25].split = "build"

    first = split_items([Item(**vars(it)) for it in items])
    second = split_items([Item(**vars(it)) for it in items])

    assert [it.split for it in first] == [it.split for it in second]
    by_id = {it.id: it for it in first}
    assert by_id["tatoeba:3"].split == "build"
    assert by_id["story:s:5"].split == "build"
    strata = Counter((it.source, it.bucket, it.split) for it in first)
    for source, bucket in {("tatoeba", "short"), ("story", "long")}:
        assert abs(strata[(source, bucket, "build")] - strata[(source, bucket, "test")]) <= 1
    assert {it.split for it in first} == {"build", "test"}


def test_split_depends_on_the_salt_not_the_order() -> None:
    items = [_item(f"tatoeba:{n}") for n in range(30)]
    for it in items:
        it.split = ""  # type: ignore[assignment]
    forward = {it.id: it.split for it in split_items([Item(**vars(i)) for i in items])}
    backward = {it.id: it.split for it in split_items([Item(**vars(i)) for i in reversed(items)])}
    other = {it.id: it.split for it in split_items([Item(**vars(i)) for i in items], salt="x")}
    assert forward == backward
    assert forward != other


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
