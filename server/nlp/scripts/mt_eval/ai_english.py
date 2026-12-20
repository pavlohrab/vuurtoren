"""Stage 3: AI English for the sentences the kept checks flag or the model rejects, and the
both-fail rule. The prompt, the batch size and the reply parsing are the app's
(``packages/ai/src/tasks.ts``, ``translateSentences``). The AI English comes from a
translating subagent (``judge.write_translate_job``). No provider call is wired, so the
``ai`` command refuses to run when ``MT_AI_API_KEY`` is set."""

from __future__ import annotations

from collections.abc import Callable, Mapping, Sequence
from typing import Any

from .judge import _NUMBERED, APP_TRANSLATE_SYSTEM, TRANSLATE_BATCH, Verdict
from .testset import Item

AI_SYSTEM_PROMPT = APP_TRANSLATE_SYSTEM
ARTICLE_SOURCES = ("vuurtoren", "pavlo")


def parse_numbered(text: str, n: int) -> list[str]:
    """The reply read as the app reads it: ``N.`` or ``N)`` lines, a missing one ``""``."""
    lines: dict[int, str] = {}
    for line in text.split("\n"):
        m = _NUMBERED.match(line)
        if m:
            lines[int(m.group(1))] = m.group(2)
    return [lines.get(k + 1, "") for k in range(n)]


def ai_translate(sentences: Sequence[str], call: Callable[[str, str], str]) -> list[str]:
    """``call(system, user)`` once per batch of :data:`TRANSLATE_BATCH`, as the app sends."""
    out: list[str] = []
    for k in range(0, len(sentences), TRANSLATE_BATCH):
        batch = sentences[k : k + TRANSLATE_BATCH]
        user = "\n".join(f"{i + 1}. {s}" for i, s in enumerate(batch))
        out += parse_numbered(call(AI_SYSTEM_PROMPT, user), len(batch))
    return out


def in_scope(it: Item) -> bool:
    """The test half, and every sentence of the Vuurtoren article."""
    return it.split == "test" or it.source in ARTICLE_SOURCES


def flagged_ids(
    items: Sequence[Item],
    offline: Mapping[str, Mapping[str, Any]],
    is_flagged: Callable[[Item, str], bool],
) -> list[str]:
    """In-scope ids whose offline English is rejected or empty, or that a kept check flags."""
    out = []
    for it in items:
        row = offline.get(it.id)
        if row is None or not in_scope(it):
            continue
        if row.get("rejected") or not row["en"] or is_flagged(it, row["en"]):
            out.append(it.id)
    return out


def _min(v: Verdict) -> int:
    return min(v["complete"], v["meaning"], v["natural"])


def _share(xs: list[bool]) -> float | None:
    return round(sum(xs) / len(xs), 4) if xs else None


def summarize_ai(
    items: Sequence[Item],
    offline: Mapping[str, Verdict],
    flagged: Sequence[str],
    ai_en: Mapping[str, str],
    ai_verdicts: Mapping[str, Verdict],
    ai_flagged: set[str],
    offline_empty: frozenset[str] | set[str] = frozenset(),
) -> dict[str, Any]:
    """AI acceptable share on the flagged sentences; where the AI English is flagged too, how
    often the judge rates AI or offline better by the lowest score; and the acceptable share of
    the English shown on the test half and the article, offline alone versus with the
    fallback. The fallback follows the app's rule: AI English with no flag is shown; flagged
    AI English is shown when the offline English is empty (``offline_empty``), else
    ``both_fail_keep`` decides (``"ai"`` unless offline is rated better more often)."""
    judged = [i for i in flagged if i in ai_verdicts]
    # The rule only chooses where both have English, so a rejected sentence is not compared.
    both = [i for i in judged if i in ai_flagged and i in offline and i not in offline_empty]
    ai_better = sum(_min(ai_verdicts[i]) > _min(offline[i]) for i in both)
    offline_better = sum(_min(ai_verdicts[i]) < _min(offline[i]) for i in both)
    keep = "offline" if offline_better > ai_better else "ai"
    flagged_set = set(flagged)

    def shown(it: Item) -> bool:
        off = offline[it.id]
        en = ai_en.get(it.id, "")
        if it.id not in flagged_set or not en or it.id not in ai_verdicts:
            return off["acceptable"]
        if it.id in ai_flagged and it.id not in offline_empty and keep == "offline":
            return off["acceptable"]
        return ai_verdicts[it.id]["acceptable"]

    def block(part: list[Item]) -> dict[str, Any]:
        part = [it for it in part if it.id in offline]
        return {
            "n": len(part),
            "offline": _share([offline[it.id]["acceptable"] for it in part]),
            "with_fallback": _share([shown(it) for it in part]),
        }

    return {
        "flagged": len(flagged),
        "ai_judged": len(judged),
        "ai_acceptable_on_flagged": _share([ai_verdicts[i]["acceptable"] for i in judged]),
        "both_flagged": {
            "n": len(both),
            "ai_better": ai_better,
            "offline_better": offline_better,
            "same": len(both) - ai_better - offline_better,
        },
        "both_fail_keep": keep,
        "projected": {
            "test": block([it for it in items if it.split == "test"]),
            "article": block([it for it in items if it.source in ARTICLE_SOURCES]),
        },
    }
