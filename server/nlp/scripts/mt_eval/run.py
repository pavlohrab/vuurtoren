"""Translation runs: every item of the test set through one named setting, on the app's own
code path (``clean_source``, the engine, ``clean_output``, ``plausible``), batched as the app's
requests are. Rows are kept per item, so a run of one half leaves the other half's rows."""

from __future__ import annotations

import json
import statistics
import time
from collections.abc import Iterator
from pathlib import Path
from typing import Any, TypedDict

from mt_eval.settings import Setting
from mt_eval.testset import Item, Paragraphs
from vuurtoren_nlp.translate import Translator, clean_output, clean_source, plausible

BATCH_SIZE = 64


class RunRow(TypedDict):
    """One item's result. ``en`` is what the app shows ("" when ``plausible`` rejects it),
    ``mt`` the model's cleaned output before that check, ``ms`` the item's share of its batch
    time. ``cut_ok`` is ``None`` for a setting without context."""

    id: str
    en: str
    mt: str
    rejected: bool
    cut_ok: bool | None
    ms: float


def batches(items: list[Item]) -> Iterator[list[Item]]:
    """One document's sentences per batch, in reading order, at most :data:`BATCH_SIZE`;
    sentences without a document by source, in id order."""
    groups: dict[str, list[Item]] = {}
    for it in items:
        groups.setdefault(it.doc if it.doc is not None else f"source:{it.source}", []).append(it)
    for key, group in groups.items():
        if key.startswith("source:"):
            group = sorted(group, key=lambda it: it.id)
        else:
            group = sorted(group, key=lambda it: (it.para or 0, it.idx or 0))
        for k in range(0, len(group), BATCH_SIZE):
            yield group[k : k + BATCH_SIZE]


def run_setting(
    engine: Translator, items: list[Item], paras: Paragraphs, setting: Setting
) -> list[RunRow]:
    """Translate ``items`` with ``setting``; the rows come back in the order of ``items``."""
    if setting.context != "none" or setting.cleanup != "v1":
        raise ValueError(f"setting {setting.name}: context or clean-up not supported yet")
    rows: dict[str, RunRow] = {}
    for batch in batches(items):
        start = time.perf_counter()
        out = engine.translate([clean_source(it.nl) for it in batch])
        ms = (time.perf_counter() - start) * 1000 / len(batch)
        for it, raw in zip(batch, out, strict=True):
            en = clean_output(raw)
            ok = plausible(it.nl, en)
            rows[it.id] = {
                "id": it.id,
                "en": en if ok else "",
                "mt": en,
                "rejected": not ok,
                "cut_ok": None,
                "ms": round(ms, 3),
            }
    return [rows[it.id] for it in items]


def write_run(
    run_dir: Path,
    setting: Setting,
    split: str,
    rows: list[RunRow] | list[dict[str, Any]],
    total_s: float,
    meta: dict[str, Any],
) -> None:
    """Merge ``rows`` into ``run_dir/translations.jsonl`` by id (a rerun replaces those ids,
    the other rows stay) and write the timing to ``run_dir/run-<split>.json``."""
    run_dir.mkdir(parents=True, exist_ok=True)
    path = run_dir / "translations.jsonl"
    kept: dict[str, Any] = {}
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            row = json.loads(line)
            kept[row["id"]] = row
    kept.update((r["id"], r) for r in rows)
    lines = [json.dumps(r, ensure_ascii=False) for r in kept.values()]
    path.write_text("\n".join(lines) + "\n", encoding="utf-8")
    ms = sorted(float(r["ms"]) for r in rows)
    run = {
        "setting": setting.name,
        "split": split,
        "n": len(rows),
        "total_s": round(total_s, 3),
        "median_ms": round(statistics.median(ms), 3) if ms else 0.0,
        "p95_ms": round(ms[round(0.95 * (len(ms) - 1))], 3) if ms else 0.0,
        **meta,
    }
    (run_dir / f"run-{split}.json").write_text(json.dumps(run, indent=2) + "\n", encoding="utf-8")
