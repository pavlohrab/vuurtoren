"""Translation runs per named setting: the app's code path, batches per document, kept rows."""

from __future__ import annotations

import dataclasses
import itertools
import json
import sys
from pathlib import Path

import pytest

from vuurtoren_nlp import translate as mt

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
import mt_bench  # noqa: E402
from mt_eval.cleanup import clean_source_v2  # noqa: E402
from mt_eval.run import cpu_flags, machine_record, run_setting, write_run  # noqa: E402
from mt_eval.settings import SETTINGS  # noqa: E402
from mt_eval.testset import Item, bucket_of  # noqa: E402


class FakeEngine:
    """Upper-cases the text, except the texts in ``dutch`` (answered in unrelated Dutch);
    records the batches it was given."""

    def __init__(self, dutch: tuple[str, ...] = (), fixed_by: object = None) -> None:
        self.batches: list[list[str]] = []
        self.options: list[object] = []
        self.dutch = dutch
        self.fixed_by = fixed_by

    def translate(self, texts: list[str], options: object = mt.DEFAULT_DECODE) -> list[str]:
        self.batches.append(texts)
        self.options.append(options)
        return [
            "Het weer is vandaag heel mooi en zonnig."
            if t in self.dutch and options != self.fixed_by
            else t.upper()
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


X86_CPUINFO = """processor\t: 0
model name\t: Some x86 CPU
flags\t\t: fpu sse4_2 avx avx2 fma avx_vnni avx512f avx512_vnni pdpe1gb
"""
ARM_CPUINFO = """processor\t: 0
Features\t: fp asimd aes asimddp sve i8mm bf16
CPU implementer\t: 0x41
"""


def test_cpu_flags_keep_the_kernel_flags_of_x86_and_arm() -> None:
    assert cpu_flags(X86_CPUINFO) == ["avx", "avx2", "avx512_vnni", "avx512f", "avx_vnni", "fma"]
    assert cpu_flags(ARM_CPUINFO) == ["asimd", "asimddp", "bf16", "i8mm", "sve"]
    assert cpu_flags("") == []


class _Model:
    compute_type = "int8_float32"


class _Engine:
    intra_threads = 3
    _model = _Model()


def test_a_run_record_tells_machines_apart(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    model = tmp_path / "mt-nl-en"
    model.mkdir()
    names = ["config.json", "model.bin", "shared_vocabulary.json", "source.spm", "target.spm"]
    for name in names:
        (model / name).write_text(name)
    monkeypatch.setenv("CT2_FORCE_CPU_ISA", "AVX2")
    rec = machine_record(_Engine(), SETTINGS["baseline"], model, cpuinfo=X86_CPUINFO)
    assert rec["arch"]
    assert rec["cpu"] == "Some x86 CPU"
    assert "avx2" in rec["cpu_flags"]
    assert rec["ct2_env"] == {"CT2_FORCE_CPU_ISA": "AVX2"}
    assert rec["ctranslate2"]["version"]
    assert "int8" in rec["ctranslate2"]["compute_types"]
    assert rec["compute_type"] == "int8_float32"
    assert rec["threads"] == 3
    assert rec["options"] == {
        "name": "baseline",
        "context": "none",
        "cleanup": "v1",
        "decode": {
            "beam_size": 4,
            "length_penalty": 1.0,
            "repetition_penalty": 1.0,
            "no_repeat_ngram_size": 0,
        },
        "rescue": None,
    }
    assert rec["decode"] == {
        "beam_size": mt.BEAM_SIZE,
        "max_input_length": mt.MAX_INPUT_TOKENS,
        "max_decoding_length": mt.MAX_OUTPUT_TOKENS,
    }
    assert sorted(rec["model"]["files"]) == names
    assert all(len(h) == 64 for h in rec["model"]["files"].values())
    assert rec["model"]["name"] == "mt-nl-en"
    assert len(rec["commit"]) >= 40
    assert rec["os"] and rec["python"] and rec["sentencepiece"]
    write_run(tmp_path / "run", SETTINGS["baseline"], "all", [], total_s=0.0, meta=rec)
    written = json.loads((tmp_path / "run" / "run-all.json").read_text())
    assert written["setting"] == "baseline"
    assert written["options"] == rec["options"]


def test_a_run_record_names_its_dirty_paths(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The changed paths go in the record whole (git's first line starts with a space);
    untracked run files under measurements/ do not."""
    import subprocess

    from mt_eval import run

    status = (
        " M server/nlp/scripts/mt_bench.py\n"
        "?? measurements/translations/runs/beam8/run-build.json\n"
        "?? server/nlp/scripts/new.py\n"
    )

    def fake_run(cmd: list[str], **kwargs: object) -> subprocess.CompletedProcess[str]:
        out = status if cmd[1] == "status" else "c" * 40 + "\n"
        return subprocess.CompletedProcess(cmd, 0, stdout=out)

    monkeypatch.setattr(run.subprocess, "run", fake_run)
    model = tmp_path / "mt-nl-en"
    model.mkdir()
    rec = machine_record(_Engine(), SETTINGS["baseline"], model, cpuinfo=X86_CPUINFO)
    assert rec["dirty"] is True
    assert rec["dirty_paths"] == ["server/nlp/scripts/mt_bench.py", "server/nlp/scripts/new.py"]


def test_pick_salt_refuses_once_a_result_exists(tmp_path: Path) -> None:
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    (run_dir / "translations.jsonl").write_text("{}\n")
    with pytest.raises(SystemExit, match="result"):
        mt_bench.main(["testset", "--wiki-revision", "1", "--out", str(tmp_path), "--pick-salt"])


def test_pick_salt_refuses_on_a_clone_with_only_a_committed_summary(tmp_path: Path) -> None:
    run_dir = tmp_path / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    (run_dir / "run-all.json").write_text("{}\n")
    with pytest.raises(SystemExit, match="result"):
        mt_bench.main(["testset", "--wiki-revision", "1", "--out", str(tmp_path), "--pick-salt"])


def test_a_setting_decodes_with_its_options() -> None:
    fake = FakeEngine()
    items = [_item("t1", "Ik bel op."), _item("t2", "Hij komt morgen.")]
    run_setting(fake, items, {}, SETTINGS["beam8"])
    assert fake.options == [mt.DecodeOptions(beam_size=8)]
    run_setting(fake, items, {}, SETTINGS["baseline"])
    assert fake.options[-1] == mt.DEFAULT_DECODE


def test_registered_decode_settings() -> None:
    d = mt.DecodeOptions
    expected = {
        "baseline": mt.DEFAULT_DECODE,
        "beam6": d(beam_size=6),
        "beam8": d(beam_size=8),
        "lp1.2": d(length_penalty=1.2),
        "rp1.1": d(repetition_penalty=1.1),
        "rp1.2": d(repetition_penalty=1.2),
        "nr3": d(no_repeat_ngram_size=3),
        "nr4": d(no_repeat_ngram_size=4),
    }
    assert {name: SETTINGS[name].decode for name in expected} == expected
    assert all(SETTINGS[name].rescue is None for name in expected)
    assert (
        d(beam_size=4, length_penalty=1.0, repetition_penalty=1.0, no_repeat_ngram_size=0)
        == mt.DEFAULT_DECODE
    )


def test_the_run_record_names_the_settings_decoding(tmp_path: Path) -> None:
    model = tmp_path / "mt-nl-en"
    model.mkdir()
    rec = machine_record(_Engine(), SETTINGS["beam8"], model, cpuinfo=X86_CPUINFO)
    assert rec["decode"]["beam_size"] == 8
    assert rec["options"]["decode"]["beam_size"] == 8


def test_rescue_only_on_rejection() -> None:
    rescue = SETTINGS["rescue"].rescue
    assert rescue == mt.DecodeOptions(beam_size=8, repetition_penalty=1.2, no_repeat_ngram_size=3)
    assert SETTINGS["rescue"].decode == mt.DEFAULT_DECODE
    items = [_item("t1", "Ik bel op."), _item("t2", "Goedemorgen.")]
    fake = FakeEngine(dutch=("Ik bel op.",), fixed_by=rescue)
    rows = run_setting(fake, items, {}, SETTINGS["rescue"])
    assert [r["en"] for r in rows] == ["IK BEL OP.", "GOEDEMORGEN."]
    assert [r["rejected"] for r in rows] == [False, False]
    assert [r["rescued"] for r in rows] == [True, False]
    assert [r["mt_first"] for r in rows] == ["Het weer is vandaag heel mooi en zonnig.", None]
    assert fake.batches == [["Ik bel op.", "Goedemorgen."], ["Ik bel op."]]
    assert fake.options == [mt.DEFAULT_DECODE, rescue]

    passing = FakeEngine(fixed_by=rescue)
    rows = run_setting(passing, items, {}, SETTINGS["rescue"])
    assert len(passing.batches) == 1
    assert all(r["rescued"] is False for r in rows)


def test_a_failed_rescue_keeps_the_rejection() -> None:
    items = [_item("t1", "Ik bel op.")]
    fake = FakeEngine(dutch=("Ik bel op.",))
    rows = run_setting(fake, items, {}, SETTINGS["rescue"])
    assert len(fake.batches) == 2
    assert rows[0]["rejected"] is True
    assert rows[0]["en"] == ""
    assert rows[0]["rescued"] is False
    assert rows[0]["mt_first"] is None


def test_rescue_reads_the_sentence_alone_in_a_context_setting() -> None:
    rescue = mt.DecodeOptions(beam_size=8, repetition_penalty=1.2, no_repeat_ngram_size=3)
    setting = dataclasses.replace(SETTINGS["ctx-prev"], rescue=rescue)
    items = [_item("t1", "Ik bel op.")]
    fake = FakeEngine(dutch=("Ik bel op.",), fixed_by=rescue)
    rows = run_setting(fake, items, {}, setting)
    assert rows[0]["en"] == "IK BEL OP."
    assert fake.batches[-1] == ["Ik bel op."]


def test_clean2_reads_the_v2_source() -> None:
    assert SETTINGS["clean2"].cleanup == "v2"
    assert SETTINGS["clean2"].decode == mt.DEFAULT_DECODE
    assert SETTINGS["clean2"].rescue is None
    fake = FakeEngine()
    run_setting(fake, [_item("t1", "„Ja” zei hij\u00a0toen.")], {}, SETTINGS["clean2"])
    assert fake.batches == [['"Ja" zei hij toen.']]
    run_setting(fake, [_item("t1", "„Ja” zei hij\u00a0toen.")], {}, SETTINGS["baseline"])
    assert fake.batches[-1] == ["„Ja” zei hij\u00a0toen."]


def test_the_run_record_says_the_rescue_time_is_in(tmp_path: Path) -> None:
    timing = {}
    for name in ("baseline", "rescue"):
        write_run(tmp_path / name, SETTINGS[name], "build", [], total_s=0.0, meta={})
        timing[name] = json.loads((tmp_path / name / "run-build.json").read_text())["timing"]
    assert "rescue" not in timing["baseline"]
    assert timing["rescue"].startswith(timing["baseline"])
    assert "rescue decode" in timing["rescue"]


def test_paired_check_limits_the_candidate_to_1_5_times_the_paired_baseline() -> None:
    from mt_eval.run import paired_check

    ok = paired_check(baseline_s=10.0, candidate_s=14.0)
    assert ok == {
        "baseline_total_s": 10.0,
        "candidate_total_s": 14.0,
        "limit_factor": 1.5,
        "limit_s": 15.0,
        "ratio": 1.4,
        "within_limit": True,
    }
    assert paired_check(baseline_s=10.0, candidate_s=15.5)["within_limit"] is False


def _paired_set(tmp_path: Path) -> None:
    items = [
        _item("tatoeba:1", "Ik bel op.", split="test"),
        _item("tatoeba:2", "Hij komt morgen.", split="test"),
        _item("tatoeba:3", "Goedemorgen.", split="build"),
    ]
    (tmp_path / "testset.jsonl").write_text(
        "\n".join(json.dumps(dataclasses.asdict(it)) for it in items) + "\n"
    )
    (tmp_path / "paragraphs.jsonl").write_text("")
    base = tmp_path / "runs" / "baseline"
    base.mkdir(parents=True)
    rows = [
        {"id": "tatoeba:1", "en": "IK BEL OP.", "rejected": False, "cut_ok": None, "ms": 1.0},
        {"id": "tatoeba:2", "en": "Judged before.", "rejected": False, "cut_ok": None, "ms": 1.0},
    ]
    (base / "translations.jsonl").write_text("\n".join(json.dumps(r) for r in rows) + "\n")


def test_paired_run_times_the_baseline_then_the_candidate(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    _paired_set(tmp_path)
    before = (tmp_path / "runs" / "baseline" / "translations.jsonl").read_text()
    fake = FakeEngine()
    monkeypatch.setattr(mt, "get_engine", lambda: fake)
    monkeypatch.setattr(mt, "model_dir", lambda: tmp_path)
    monkeypatch.setattr(mt_bench.run, "machine_record", lambda *a, **k: {"cpu": "fake"})
    # a clock of whole seconds: the fake engine takes no time, and rounding would hide which is less
    clock = itertools.count()
    monkeypatch.setattr(mt_bench.run.time, "perf_counter", lambda: float(next(clock)))
    mt_bench.main(
        ["run", "--setting", "beam8", "--split", "test", "--dir", str(tmp_path), "--paired"]
    )
    # an untimed warm-up, then the baseline, then the candidate, each over the same items
    assert fake.options == [mt.DEFAULT_DECODE, mt.DEFAULT_DECODE, mt.DecodeOptions(beam_size=8)]
    assert fake.batches == [["Ik bel op.", "Hij komt morgen."]] * 3
    # the judged baseline English stays as it was; the candidate's rows are written as usual
    assert (tmp_path / "runs" / "baseline" / "translations.jsonl").read_text() == before
    cand = (tmp_path / "runs" / "beam8" / "translations.jsonl").read_text().splitlines()
    assert [json.loads(x)["id"] for x in cand] == ["tatoeba:1", "tatoeba:2"]
    rec = json.loads((tmp_path / "runs" / "beam8" / "paired-test.json").read_text())
    assert rec["baseline"] == "baseline" and rec["setting"] == "beam8"
    assert rec["split"] == "test" and rec["n"] == 2
    assert rec["order"] == ["baseline", "beam8"]
    assert rec["warmup"] == 2
    assert rec["limit_s"] == round(1.5 * rec["baseline_total_s"], 3)
    assert rec["baseline_total_s"] > 0
    assert rec["within_limit"] is (rec["candidate_total_s"] <= rec["limit_s"])
    assert isinstance(rec["loadavg_1m_before"], float)
    # tatoeba:2's English differs from the judged baseline row, so the record says so
    assert rec["baseline_english_changed"] == ["tatoeba:2"]
    assert rec["cpu"] == "fake"


def test_paired_run_refuses_the_baseline_itself(tmp_path: Path) -> None:
    _paired_set(tmp_path)
    with pytest.raises(SystemExit, match="paired"):
        mt_bench.main(
            ["run", "--setting", "baseline", "--split", "test", "--dir", str(tmp_path), "--paired"]
        )


def test_clean_source_v2_keeps_length() -> None:
    text = "„Hij zei” – ‘ja’ nu"
    out = clean_source_v2(text)
    assert len(out) == len(text)
    assert out == "\"Hij zei\" , 'ja' nu"
    base = mt.clean_source(text)
    mapped = {i for i, c in enumerate(text) if c in "„”‘’"}
    assert all(out[i] == base[i] for i in range(len(text)) if i not in mapped)


def test_clean_source_v2_maps_quotes_and_spaces() -> None:
    text = "‚a‛ “b” 10 km 5 m 3 s"
    assert clean_source_v2(text) == "'a' \"b\" 10 km 5 m 3 s"
    assert clean_source_v2("- Ik bel op.") == mt.clean_source("- Ik bel op.")


def test_clean_source_v2_keeps_a_soft_hyphenated_word_whole() -> None:
    text = "Een lan­ge­re zin."
    assert clean_source_v2(text) == text
    assert len(clean_source_v2(text).split()) == 3
