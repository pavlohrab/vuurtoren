"""Translation runs per named setting: the app's code path, batches per document, kept rows."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import pytest

from vuurtoren_nlp import translate as mt

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mt_bench  # noqa: E402
from mt_eval.run import run_setting, write_run  # noqa: E402
from mt_eval.settings import SETTINGS  # noqa: E402
from mt_eval.testset import Item, bucket_of  # noqa: E402


class FakeEngine:
    """Upper-cases the text, except the texts in ``dutch`` (answered in unrelated Dutch);
    records the batches it was given."""

    def __init__(self, dutch: tuple[str, ...] = ()) -> None:
        self.batches: list[list[str]] = []
        self.dutch = dutch

    def translate(self, texts: list[str]) -> list[str]:
        self.batches.append(texts)
        return [
            "Het weer is vandaag heel mooi en zonnig." if t in self.dutch else t.upper()
            for t in texts
        ]


def _item(id: str, nl: str, doc: str | None = None, idx: int | None = None, **kw: object) -> Item:
    base: dict[str, object] = {
        "id": id,
        "nl": nl,
        "source": "tatoeba" if doc is None else "story",
        "level": None,
        "words": len(nl.split()),
        "bucket": bucket_of(len(nl.split())),
        "split": "build",
        "doc": doc,
        "para": None if doc is None else 0,
        "idx": idx,
        "ref_en": None,
        "ref_kind": "none",
        "licence": "CC BY 2.0 FR",
    }
    base.update(kw)
    return Item(**base)  # type: ignore[arg-type]


TEXTS = ["- Ik bel op.", "Hij komt – denk ik – morgen.", "Goedemorgen . . . . ."]


def test_baseline_matches_translate_texts(monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: fake)
    app = [r["translation"] for r in mt.translate_texts("nl", "en", TEXTS)]
    items = [_item(f"tatoeba:{k}", t) for k, t in enumerate(TEXTS)]
    rows = run_setting(fake, items, {}, SETTINGS["baseline"])
    assert [r["en"] for r in rows] == app
    assert [r["id"] for r in rows] == ["tatoeba:0", "tatoeba:1", "tatoeba:2"]
    assert all(r["rejected"] is False and r["cut_ok"] is None for r in rows)


def test_rejected_is_marked() -> None:
    fake = FakeEngine(dutch=("Ik bel op.",))
    items = [_item("tatoeba:0", "Ik bel op."), _item("tatoeba:1", "Goedemorgen.")]
    rows = run_setting(fake, items, {}, SETTINGS["baseline"])
    assert rows[0]["rejected"] is True
    assert rows[0]["en"] == ""
    assert rows[1] == {**rows[1], "rejected": False, "en": "GOEDEMORGEN."}


def test_batches_follow_documents() -> None:
    fake = FakeEngine()
    items = [
        _item("story:a:0:0", "Een.", doc="story:a", idx=0),
        _item("story:b:0:0", "Drie.", doc="story:b", idx=0),
        _item("story:a:0:1", "Twee.", doc="story:a", idx=1),
    ]
    rows = run_setting(fake, items, {}, SETTINGS["baseline"])
    assert fake.batches == [["Een.", "Twee."], ["Drie."]]
    assert [r["id"] for r in rows] == ["story:a:0:0", "story:b:0:0", "story:a:0:1"]
    assert all(r["ms"] >= 0 for r in rows)


def test_sentences_without_a_document_go_by_source_64_at_a_time() -> None:
    fake = FakeEngine()
    items = [_item(f"tatoeba:{k:03}", f"Zin {k}.") for k in range(70, 0, -1)]
    items.append(_item("starter:1", "Een woord.", source="starter"))
    run_setting(fake, items, {}, SETTINGS["baseline"])
    assert sorted(len(b) for b in fake.batches) == [1, 6, 64]
    tatoeba = [b for b in fake.batches if b[0].startswith("Zin")]
    assert tatoeba[0][:2] == ["Zin 1.", "Zin 2."]  # id order


def test_a_test_half_run_keeps_the_build_rows(tmp_path: Path) -> None:
    run_dir = tmp_path / "runs" / "baseline"
    build = [{"id": "a", "en": "A.", "rejected": False, "cut_ok": None, "ms": 1.0}]
    test = [{"id": "b", "en": "B.", "rejected": False, "cut_ok": None, "ms": 2.0}]
    write_run(run_dir, SETTINGS["baseline"], "build", build, total_s=0.1, meta={})
    write_run(run_dir, SETTINGS["baseline"], "test", test, total_s=0.2, meta={})
    again = [{**build[0], "en": "A again."}]
    write_run(run_dir, SETTINGS["baseline"], "build", again, total_s=0.1, meta={})
    lines = (run_dir / "translations.jsonl").read_text().splitlines()
    assert [json.loads(x) for x in lines] == [again[0], test[0]]
    build_run = json.loads((run_dir / "run-build.json").read_text())
    assert build_run["setting"] == "baseline"
    assert build_run["split"] == "build"
    assert build_run["n"] == 1
    assert json.loads((run_dir / "run-test.json").read_text())["median_ms"] == 2.0


def test_pick_salt_refuses_once_a_result_exists(tmp_path: Path) -> None:
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    (run_dir / "translations.jsonl").write_text("{}\n")
    with pytest.raises(SystemExit, match="result"):
        mt_bench.main(["testset", "--wiki-revision", "1", "--out", str(tmp_path), "--pick-salt"])
