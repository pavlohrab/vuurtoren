"""Stage 3: AI English for the sentences the kept checks flag, and the both-fail rule. The AI
here is a fake ``call``."""

from __future__ import annotations

import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from mt_eval.ai_english import (  # noqa: E402
    AI_SYSTEM_PROMPT,
    ai_translate,
    flagged_ids,
    parse_numbered,
    summarize_ai,
)
from mt_eval.judge import Verdict  # noqa: E402
from mt_eval.testset import Item, bucket_of  # noqa: E402

ROOT = Path(__file__).resolve().parents[3]


def _item(id: str, split: str = "test", source: str = "tatoeba") -> Item:
    return Item(
        id=id,
        nl="Een zin.",
        source=source,  # type: ignore[arg-type]
        level=None,
        words=2,
        bucket=bucket_of(2),
        split=split,  # type: ignore[arg-type]
        doc=None,
        para=None,
        idx=None,
        ref_en=None,
        ref_kind="none",
        licence="CC BY 2.0 FR",
    )


def _v(c: int, m: int, n: int) -> Verdict:
    ok = c >= 4 and m >= 4 and n >= 3
    return {"complete": c, "meaning": m, "natural": n, "acceptable": ok, "reason": ""}


def test_prompt_matches_the_app() -> None:
    src = (ROOT / "packages" / "ai" / "src" / "tasks.ts").read_text()
    body = src[src.index("export async function translateSentences") :]
    system = body[body.index("system:") : body.index("messages:")]
    assert "".join(re.findall(r'"((?:[^"\\]|\\.)*)"', system)) == AI_SYSTEM_PROMPT


def test_parse_numbered() -> None:
    assert parse_numbered("1. A\n3) C", 3) == ["A", "", "C"]


def test_ai_translate_sends_batches_of_40_as_the_app() -> None:
    calls: list[tuple[str, str]] = []

    def call(system: str, user: str) -> str:
        calls.append((system, user))
        lines = user.split("\n")
        return "\n".join(f"{k + 1}. EN {line.split('. ', 1)[1]}" for k, line in enumerate(lines))

    sentences = [f"zin {k}" for k in range(85)]
    got = ai_translate(sentences, call)
    assert [len(u.split("\n")) for _, u in calls] == [40, 40, 5]
    assert all(s == AI_SYSTEM_PROMPT for s, _ in calls)
    assert calls[1][1].split("\n")[0] == "1. zin 40"
    assert got == [f"EN zin {k}" for k in range(85)]


def test_flagged_ids_are_test_half_and_article_sentences_flagged_or_rejected() -> None:
    items = [
        _item("t:ok"),
        _item("t:rej"),
        _item("t:flag"),
        _item("b:flag", split="build"),
        _item("v:flag", split="build", source="vuurtoren"),
    ]
    offline = {
        "t:ok": {"en": "Fine.", "rejected": False},
        "t:rej": {"en": "", "rejected": True},
        "t:flag": {"en": "Bad.", "rejected": False},
        "b:flag": {"en": "Bad.", "rejected": False},
        "v:flag": {"en": "Bad.", "rejected": False},
    }
    got = flagged_ids(items, offline, lambda it, en: en == "Bad.")
    assert got == ["t:rej", "t:flag", "v:flag"]


def test_nothing_flagged_projects_offline_alone() -> None:
    items = [_item("t:1"), _item("t:2"), _item("v:1", source="vuurtoren")]
    offline = {"t:1": _v(5, 5, 5), "t:2": _v(3, 3, 3), "v:1": _v(5, 5, 5)}
    s = summarize_ai(items, offline, flagged=[], ai_en={}, ai_verdicts={}, ai_flagged=set())
    assert s["flagged"] == 0
    assert s["projected"]["test"] == {"n": 3, "offline": 0.6667, "with_fallback": 0.6667}
    assert s["projected"]["article"] == {"n": 1, "offline": 1.0, "with_fallback": 1.0}
    assert s["ai_acceptable_on_flagged"] is None


def test_fallback_and_both_fail_rule() -> None:
    items = [_item(f"t:{k}") for k in range(4)]
    offline = {
        "t:0": _v(5, 5, 5),
        "t:1": _v(3, 3, 3),  # flagged, AI fine
        "t:2": _v(4, 4, 2),  # flagged, AI flagged too and better (min 3 vs 2)
        "t:3": _v(4, 4, 4),  # flagged, AI flagged too and worse (min 2 vs 4)
    }
    ai = {"t:1": _v(5, 5, 4), "t:2": _v(4, 4, 3), "t:3": _v(2, 4, 4)}
    s = summarize_ai(
        items,
        offline,
        flagged=["t:1", "t:2", "t:3"],
        ai_en={"t:1": "a", "t:2": "b", "t:3": "c"},
        ai_verdicts=ai,
        ai_flagged={"t:2", "t:3"},
    )
    assert s["flagged"] == 3
    assert s["ai_acceptable_on_flagged"] == 0.6667
    assert s["both_flagged"] == {"n": 2, "ai_better": 1, "offline_better": 1, "same": 0}
    # A tie keeps the AI English: t:0 offline, t:1 AI, t:2 AI, t:3 AI (unacceptable).
    assert s["both_fail_keep"] == "ai"
    assert s["projected"]["test"] == {"n": 4, "offline": 0.5, "with_fallback": 0.75}


def test_both_fail_keeps_offline_only_when_offline_has_english() -> None:
    items = [_item("t:0"), _item("t:1")]
    no_en: Verdict = {"complete": 1, "meaning": 1, "natural": 1, "acceptable": False, "reason": ""}
    offline = {"t:0": _v(4, 4, 4), "t:1": no_en}
    ai = {"t:0": _v(2, 4, 4), "t:1": _v(4, 4, 3)}
    s = summarize_ai(
        items,
        offline,
        flagged=["t:0", "t:1"],
        ai_en={"t:0": "a", "t:1": "b"},
        ai_verdicts=ai,
        ai_flagged={"t:0", "t:1"},
        offline_empty={"t:1"},
    )
    assert s["both_fail_keep"] == "offline"
    # t:0 keeps the offline English; t:1 has no offline English, so the AI English shows.
    assert s["projected"]["test"]["with_fallback"] == 1.0


def _fixture(root: Path, kept: list[str], rejected: bool) -> None:
    import json

    items = [_item("tatoeba:1"), _item("tatoeba:2", split="build")]
    (root / "testset.jsonl").write_text(
        "\n".join(json.dumps(it.__dict__) for it in items) + "\n", encoding="utf-8"
    )
    run_dir = root / "runs" / "baseline"
    run_dir.mkdir(parents=True)
    rows = [
        {
            "id": "tatoeba:1",
            "en": "" if rejected else "A sentence.",
            "mt": "A sentence.",
            "rejected": rejected,
        },
        {"id": "tatoeba:2", "en": "A sentence.", "mt": "A sentence.", "rejected": False},
    ]
    (run_dir / "translations.jsonl").write_text(
        "\n".join(json.dumps(r) for r in rows) + "\n", encoding="utf-8"
    )
    verdicts = [{"id": r["id"], "judge": "sonnet-5-5", "rubric": 1, **_v(5, 5, 5)} for r in rows]
    (run_dir / "judge-sonnet-5-5.jsonl").write_text(
        "\n".join(json.dumps(v) for v in verdicts) + "\n", encoding="utf-8"
    )
    (root / "checks").mkdir()
    scores = {
        "run": "baseline",
        "judge": "sonnet-5-5",
        "kept": kept,
        "checks": {n: {"params": {}} for n in kept},
    }
    (root / "checks" / "scores.json").write_text(json.dumps(scores), encoding="utf-8")


def test_ai_command_with_nothing_flagged_writes_the_summary_and_no_job(tmp_path: Path) -> None:
    import json

    import mt_bench

    _fixture(tmp_path, kept=[], rejected=False)
    mt_bench.main(["ai", "--dir", str(tmp_path), "--model", "sonnet-5-5", "--job", "ai-t"])
    s = json.loads((tmp_path / "ai" / "sonnet-5-5" / "summary.json").read_text())
    assert s["flagged"] == 0
    assert s["projected"]["test"] == {"n": 1, "offline": 1.0, "with_fallback": 1.0}
    assert not (tmp_path / "ai-jobs" / "ai-t").exists()


def test_ai_command_writes_the_translate_job_for_flagged_sentences(tmp_path: Path) -> None:
    import json

    import mt_bench

    _fixture(tmp_path, kept=[], rejected=True)
    mt_bench.main(["ai", "--dir", str(tmp_path), "--model", "sonnet-5-5", "--job", "ai-t"])
    key = json.loads((tmp_path / "ai-jobs" / "ai-t" / "key.json").read_text())
    assert list(key.values()) == [["tatoeba:1"]]
    assert not (tmp_path / "ai" / "sonnet-5-5" / "summary.json").exists()
