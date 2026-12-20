"""Translation runs: every item of the test set through one named setting, on the app's own
code path (``clean_source``, the engine, ``clean_output``, ``plausible``), batched as the app's
requests are, plus the setting's clean-up and rescue decode. Rows are kept per item, so a run
of one half leaves the other half's rows."""

from __future__ import annotations

import dataclasses
import hashlib
import json
import os
import platform
import statistics
import subprocess
import time
from collections.abc import Iterator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, TypedDict

from mt_eval.cleanup import clean_source_v2
from mt_eval.context import translate_paragraphs, translate_prevs
from mt_eval.settings import Setting
from mt_eval.testset import Item, Paragraphs, paragraph_of
from vuurtoren_nlp import translate
from vuurtoren_nlp.translate import Translator, clean_output, clean_source, plausible

BATCH_SIZE = 64
KERNEL_FLAGS = frozenset(
    {
        # x86: the instruction sets CTranslate2 picks its kernels by
        "avx",
        "avx2",
        "avx512f",
        "avx512bw",
        "avx512_vnni",
        "avx_vnni",
        "fma",
        # ARM: NEON, dot product, int8 matrix multiply
        "asimd",
        "asimddp",
        "i8mm",
        "bf16",
        "sve",
    }
)


class RunRow(TypedDict):
    """One item's result. ``en`` is what the app shows ("" when ``plausible`` rejects it),
    ``mt`` the model's cleaned output before that check, ``ms`` the item's share of its batch
    time. ``cut_ok`` is whether the context cut-back worked, ``None`` for an item read
    without context, and ``False`` for a rescued item (its context English was not used).
    ``rescued`` is whether ``en`` and ``mt`` come from the rescue decode (only when the first
    output was rejected and the rescue output passed); ``mt_first`` is then the rejected first
    output, ``None`` otherwise."""

    id: str
    en: str
    mt: str
    rejected: bool
    cut_ok: bool | None
    rescued: bool
    mt_first: str | None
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


def _paragraph(it: Item, paras: Paragraphs) -> list[str] | None:
    """The item's paragraph, or ``None`` without one. Refuses an item that is not the
    paragraph's sentence at its index (it would get a neighbor's English)."""
    para = paragraph_of(it, paras)
    if para is None or it.idx is None:
        return None
    if it.idx >= len(para) or para[it.idx] != it.nl:
        raise ValueError(f"{it.id}: not sentence {it.idx} of its paragraph")
    return para


def _translate(
    engine: Translator, batch: list[Item], paras: Paragraphs, setting: Setting
) -> list[tuple[str, bool | None]]:
    """The model's English of each item and whether its context cut-back worked (``None``
    when the item was read without context)."""
    clean = clean_source_v2 if setting.cleanup == "v2" else clean_source
    texts = [clean(it.nl) for it in batch]
    if setting.context == "none":
        return [(en, None) for en in engine.translate(texts, setting.decode)]
    if setting.context == "prev":
        prevs = [
            clean(para[it.idx - 1]) if (para := _paragraph(it, paras)) and it.idx else None
            for it in batch
        ]
        found = translate_prevs(engine, list(zip(prevs, texts, strict=True)), setting.decode)
        return [(en, ok if p else None) for p, (en, ok) in zip(prevs, found, strict=True)]
    # each item's paragraph key, or None when it is read alone (no paragraph, or one sentence)
    item_keys: list[tuple[str, int] | None] = []
    keys: dict[tuple[str, int], list[str]] = {}
    wanted: dict[tuple[str, int], list[int]] = {}
    for it in batch:
        para = _paragraph(it, paras)
        if para is None or len(para) < 2:
            item_keys.append(None)
            continue
        key = (it.doc or "", it.para or 0)
        item_keys.append(key)
        keys.setdefault(key, [clean(s) for s in para])
        wanted.setdefault(key, []).append(it.idx or 0)
    found = translate_paragraphs(
        engine, list(keys.values()), setting.decode, [wanted[k] for k in keys]
    )
    done = {
        key: dict(zip(wanted[key], zip(ens, oks, strict=True), strict=True))
        for key, (ens, oks) in zip(keys, found, strict=True)
    }
    alone = [k for k, key in enumerate(item_keys) if key is None]
    english = engine.translate([texts[k] for k in alone], setting.decode) if alone else []
    by_item = dict(zip(alone, english, strict=True))
    out: list[tuple[str, bool | None]] = []
    for k, (it, key) in enumerate(zip(batch, item_keys, strict=True)):
        out.append((by_item[k], None) if key is None else done[key][it.idx or 0])
    return out


def run_setting(
    engine: Translator, items: list[Item], paras: Paragraphs, setting: Setting
) -> list[RunRow]:
    """Translate ``items`` with ``setting``; the rows come back in the order of ``items``.
    With a rescue, the sentences of a batch that ``plausible`` rejects are decoded once more,
    alone and with the rescue options, and the second output is used when it passes."""
    clean = clean_source_v2 if setting.cleanup == "v2" else clean_source
    rows: dict[str, RunRow] = {}
    for batch in batches(items):
        start = time.perf_counter()
        out = _translate(engine, batch, paras, setting)
        ens = [clean_output(raw) for raw, _ in out]
        oks = [plausible(it.nl, en) for it, en in zip(batch, ens, strict=True)]
        rescued = [False] * len(batch)
        firsts: list[str | None] = [None] * len(batch)
        failed = [k for k, ok in enumerate(oks) if not ok]
        if setting.rescue is not None and failed:
            again = engine.translate([clean(batch[k].nl) for k in failed], setting.rescue)
            for k, raw in zip(failed, again, strict=True):
                en = clean_output(raw)
                if plausible(batch[k].nl, en):
                    firsts[k] = ens[k]
                    ens[k], oks[k], rescued[k] = en, True, True
        ms = (time.perf_counter() - start) * 1000 / len(batch)
        for k, (it, (_, cut_ok)) in enumerate(zip(batch, out, strict=True)):
            rows[it.id] = {
                "id": it.id,
                "en": ens[k] if oks[k] else "",
                "mt": ens[k],
                "rejected": not oks[k],
                "cut_ok": False if rescued[k] and cut_ok is not None else cut_ok,
                "rescued": rescued[k],
                "mt_first": firsts[k],
                "ms": round(ms, 3),
            }
    return [rows[it.id] for it in items]


def cpu_flags(cpuinfo: str) -> list[str]:
    """The kernel-relevant flags of ``/proc/cpuinfo`` (``flags`` on x86, ``Features`` on ARM)."""
    found: set[str] = set()
    for line in cpuinfo.splitlines():
        key, _, value = line.partition(":")
        if key.strip() in ("flags", "Features"):
            found.update(f for f in value.split() if f in KERNEL_FLAGS)
    return sorted(found)


def _cpu_name(cpuinfo: str) -> str:
    for line in cpuinfo.splitlines():
        key, _, value = line.partition(":")
        if key.strip() in ("model name", "Model", "Hardware"):
            return value.strip()
    return platform.processor() or platform.machine()


def _git(*args: str, strip: bool = True) -> str:
    """Git's output, or ``""`` when git fails. ``strip=False`` keeps the leading space that
    ``status --porcelain`` puts in a line's first status column."""
    try:
        out = subprocess.run(
            ["git", *args], cwd=Path(__file__).parent, capture_output=True, text=True, check=True
        )
    except (OSError, subprocess.CalledProcessError):
        return ""
    return out.stdout.strip() if strip else out.stdout


def machine_record(
    engine: Any, setting: Setting, model: Path, cpuinfo: str | None = None
) -> dict[str, Any]:
    """What a run's English depends on besides the input: the machine (architecture, CPU and
    its kernel flags, ``CT2_*`` overrides), the engine (CTranslate2 version and compute types,
    the compute type and threads in use), the setting and decoding values, every model file's
    hash, and the code, OS and Python versions."""
    import ctranslate2
    import sentencepiece

    if cpuinfo is None:
        try:
            cpuinfo = Path("/proc/cpuinfo").read_text()
        except OSError:
            cpuinfo = ""
    files = [f for f in (*translate.MODEL_FILES, "config.json") if (model / f).is_file()]
    return {
        "arch": platform.machine(),
        "cpu": _cpu_name(cpuinfo),
        "cpu_flags": cpu_flags(cpuinfo),
        "ct2_env": {k: v for k, v in sorted(os.environ.items()) if k.startswith("CT2_")},
        "ctranslate2": {
            "version": ctranslate2.__version__,
            "compute_types": sorted(ctranslate2.get_supported_compute_types("cpu")),
        },
        "compute_type": engine._model.compute_type,
        "threads": engine.intra_threads,
        "options": dataclasses.asdict(setting),
        "decode": {
            "beam_size": setting.decode.beam_size,
            "max_input_length": translate.MAX_INPUT_TOKENS,
            "max_decoding_length": translate.MAX_OUTPUT_TOKENS,
        },
        "model": {
            "name": model.name,
            "files": {
                f: hashlib.sha256((model / f).read_bytes()).hexdigest() for f in sorted(files)
            },
        },
        "commit": _git("rev-parse", "HEAD"),
        "dirty": bool(status := _git("status", "--porcelain", strip=False)),
        "dirty_paths": dirty_paths(status),
        "os": platform.platform(),
        "python": platform.python_version(),
        "sentencepiece": sentencepiece.__version__,
        "date": datetime.now(UTC).isoformat(timespec="seconds"),
    }


def dirty_paths(status: str) -> list[str]:
    """The changed and untracked paths of ``git status --porcelain``, without the run files
    under ``measurements/`` (a run in progress leaves those untracked)."""
    paths = [line[3:].split(" -> ")[-1] for line in status.splitlines() if line.strip()]
    return [p for p in paths if not p.startswith("measurements/")]


TIMING = {
    "none": "each batch's time for its sentences translated alone, shared over its items",
    "prev": (
        "each batch's time for its items read after the sentence before them, plus the items "
        "translated alone when the English could not be cut, shared over its items"
    ),
    "para": (
        "each batch's time for the whole paragraph of its items (every sentence of it), plus "
        "the items translated alone when the English could not be cut, shared over its items"
    ),
}
"""What ``ms`` and ``total_s`` cover per context. Gate 2 compares a context setting's time
with the baseline's time for the same items translated alone."""
RESCUE_TIMING = "; the batch time includes the rescue decode of its rejected items"
"""Added to :data:`TIMING` for a setting with a rescue decode."""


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
    run: dict[str, Any] = {
        "setting": setting.name,
        "split": split,
        "n": len(rows),
        "total_s": round(total_s, 3),
        "median_ms": round(statistics.median(ms), 3) if ms else 0.0,
        "p95_ms": round(ms[round(0.95 * (len(ms) - 1))], 3) if ms else 0.0,
        "timing": TIMING[setting.context] + (RESCUE_TIMING if setting.rescue else ""),
    }
    run.update((k, v) for k, v in meta.items() if k not in run)
    (run_dir / f"run-{split}.json").write_text(json.dumps(run, indent=2) + "\n", encoding="utf-8")


PAIRED_FACTOR = 1.5
"""Gate 2's speed limit: a candidate's wall-clock total at most this times the baseline's,
both timed back-to-back in the same session (``run --paired``), so machine load cancels."""


def paired_check(baseline_s: float, candidate_s: float) -> dict[str, Any]:
    """The paired speed check of a candidate against the baseline timed just before it."""
    limit = PAIRED_FACTOR * baseline_s
    return {
        "baseline_total_s": round(baseline_s, 3),
        "candidate_total_s": round(candidate_s, 3),
        "limit_factor": PAIRED_FACTOR,
        "limit_s": round(limit, 3),
        "ratio": round(candidate_s / baseline_s, 3) if baseline_s else float("inf"),
        "within_limit": candidate_s <= limit,
    }
