"""Pavlo's blind sheet: a sample of the test half, and one HTML file he rates it in.

The sheet shows each entry's Dutch and one English with the judges' rubric, and nothing
else: no id, no setting, no judge's score. ``key.json`` next to it lists the item ids in entry
order (entry ``n`` is ``key[n - 1]``) and is never opened by the sheet."""

from __future__ import annotations

import base64
import hashlib
import json
import random
import re
from collections.abc import Iterable, Sequence
from html import escape
from pathlib import Path
from typing import Any

from mt_eval.judge import RUBRIC, RUBRIC_VERSION, SCORES
from mt_eval.testset import SEED, Item

SHEET_SIZE = 40
ROOT = Path(__file__).resolve().parents[4]
FONTS = ROOT / "site" / "fonts"


def pick_sample(
    items: Iterable[Item],
    rows: Iterable[dict[str, Any]],
    n: int = SHEET_SIZE,
    seed: int = SEED,
    exclude: Iterable[str] = (),
    split: str = "test",
) -> list[str]:
    """``n`` ids of ``split`` with an English in ``rows``, never one in ``exclude`` (earlier
    rounds). Each source and length band gives its turn in a seeded round, so the sample mixes
    sources and lengths evenly while a group lasts. The ids come back in a seeded random
    order, the order of the sheet."""
    english = {r["id"]: r["en"] for r in rows}
    skip = set(exclude)
    pool = [it for it in items if it.split == split and it.id not in skip and english.get(it.id)]
    if len(pool) < n:
        raise ValueError(f"only {len(pool)} items to pick from, {n} wanted")
    rng = random.Random(seed)
    strata: dict[tuple[str, str], list[str]] = {}
    for it in sorted(pool, key=lambda it: it.id):
        strata.setdefault((it.source, it.bucket), []).append(it.id)
    groups = [strata[k] for k in sorted(strata)]
    for g in groups:
        rng.shuffle(g)
    rng.shuffle(groups)
    picked: list[str] = []
    while len(picked) < n:
        for g in groups:
            if g and len(picked) < n:
                picked.append(g.pop())
    rng.shuffle(picked)
    return picked


def rubric_scales() -> dict[str, Any]:
    """The rubric's three scales (``{score: {level: text}}``) and its acceptable rule, read
    from :data:`RUBRIC` so the sheet and the judges cannot drift apart."""
    lines = {k: v.strip() for k, _, v in (x.partition(":") for x in RUBRIC.splitlines())}
    scales = {}
    for s in SCORES:
        parts = re.split(r";\s*(?=\d )", lines[s])
        scales[s] = {p[0]: p[2:].strip().rstrip(".") for p in parts}
    rule = lines["acceptable"].removeprefix("true when ").split(";")[0]
    return {"version": RUBRIC_VERSION, "scales": scales, "rule": rule}


def _font_face(family: str, file: str, weight: str) -> str:
    path = FONTS / file
    if not path.exists():
        return ""
    data = base64.b64encode(path.read_bytes()).decode()
    return (
        f'@font-face{{font-family:"{family}";font-style:normal;font-weight:{weight};'
        f'font-display:swap;src:url(data:font/woff2;base64,{data}) format("woff2")}}'
    )


def _json_for_script(data: Any) -> str:
    """JSON that is safe inside a ``<script>`` element: no ``<``, ``>`` or ``&`` as such."""
    text = json.dumps(data, ensure_ascii=False)
    return text.replace("<", "\\u003c").replace(">", "\\u003e").replace("&", "\\u0026")


def _rubric_html(rubric: dict[str, Any]) -> str:
    parts = [f"<p>Rubric version {rubric['version']}. Give each score from 1 to 5.</p>"]
    for s in SCORES:
        rows = "".join(
            f"<li><b>{v}</b><span>{escape(rubric['scales'][s][v])}</span></li>" for v in "54321"
        )
        parts.append(f"<h2>{s.capitalize()}</h2><ol>{rows}</ol>")
    parts.append(
        f"<p>For reference, the rule on the scores: acceptable when {escape(rubric['rule'])}.</p>"
    )
    return "".join(parts)


def render_sheet(entries: Sequence[tuple[str, str]], round_no: int) -> str:
    """One self-contained HTML file for ``entries`` (Dutch, English) in sheet order."""
    data = [{"nl": nl, "en": en} for nl, en in entries]
    digest = hashlib.sha256(json.dumps(data, ensure_ascii=False).encode()).hexdigest()[:12]
    meta = {
        "round": round_no,
        "file": f"pavlo-round-{round_no}.json",
        "store": f"vuurtoren-mt-sheet-{round_no}-{digest}",
        "rubric": rubric_scales(),
    }
    fonts = _font_face("Bricolage Grotesque", "bricolage-grotesque-latin.woff2", "200 800")
    fonts += _font_face("Literata", "literata-latin.woff2", "200 900")
    return (
        TEMPLATE.replace("{{FONTS}}", fonts)
        .replace("{{ROUND}}", str(round_no))
        .replace("{{COUNT}}", str(len(data)))
        .replace("{{FILE}}", meta["file"])
        .replace("{{RUBRIC}}", _rubric_html(meta["rubric"]))
        .replace("{{META}}", _json_for_script(meta))
        .replace("{{ENTRIES}}", _json_for_script(data))
    )


TEMPLATE = """<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Translations, round {{ROUND}}</title>
<style>
{{FONTS}}
:root {
  --paper: #ece5d9; --sheet: #f7f2ea; --surface-2: #e5ddcf; --ink: #2e2721;
  --muted: #6e6457; --line: #ddd3c3; --line-strong: #cbbfac; --amber: #8f5a1f;
  --amber-ink: #f6f0e6; --amber-soft: #efe2cc; --tower: #5b4636; --known: #4a7a52;
  --known-ink: #477650;
  --sans: "Bricolage Grotesque", ui-sans-serif, system-ui, sans-serif;
  --serif: "Literata", Georgia, serif;
  --pad: clamp(14px, 2.8vw, 40px); --stack: 20px;
  color-scheme: light;
}
* { box-sizing: border-box; }
html { background: var(--paper); color: var(--ink); }
body { margin: 0; font: 400 1rem/1.5 var(--sans); font-variant-numeric: tabular-nums; }
::selection { background: var(--amber-soft); color: var(--ink); }
:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
.page { max-width: 1180px; margin: 0 auto; padding: var(--pad); }
header { border-bottom: 3px double var(--tower); padding-bottom: var(--stack); }
h1 { font-size: clamp(1.6rem, 1.2rem + 1.6vw, 2.4rem); line-height: 1.1; margin: 0 0 12px;
  letter-spacing: -0.02em; font-weight: 700; text-wrap: balance; }
header p { margin: 0; max-width: 66ch; color: var(--muted); }
header p.lead { color: var(--ink); font-weight: 600; margin-bottom: 8px; }
.layout { display: grid; gap: calc(var(--stack) * 1.6); margin-top: calc(var(--stack) * 1.6); }
@media (min-width: 960px) {
  .layout { grid-template-columns: minmax(0, 1fr) 320px; align-items: start; }
  aside { position: sticky; top: var(--pad); order: 2; max-height: calc(100vh - 2 * var(--pad));
    overflow: auto; }
}
.actions { display: grid; gap: 10px; background: var(--paper); }
@media (max-width: 959px) {
  .layout { gap: 14px; }
  details { margin-top: 0; }
  aside { display: contents; }
  .actions { position: sticky; top: 0; z-index: 2; padding: 10px 0;
    border-bottom: 1px solid var(--line-strong); grid-template-columns: 1fr 1fr; }
  .progress { grid-column: 1 / -1; }
  .entry { scroll-margin-top: 140px; }
}
.progress { font-weight: 600; margin: 0; }
.status { margin: 0; color: var(--muted); font-size: .9rem; min-height: 1.35em; }
@media (max-width: 959px) { .status { grid-column: 1 / -1; } .status:empty { display: none; } }
button { font: 600 1rem/1 var(--sans); padding: 12px 16px; border: 1px solid var(--ink);
  background: transparent; color: var(--ink); border-radius: 0; cursor: pointer; }
button:hover { background: var(--ink); color: var(--sheet); }
button.primary { background: var(--amber); border-color: var(--amber); color: var(--amber-ink); }
button.primary:hover { background: var(--tower); border-color: var(--tower); color: var(--sheet); }
details { margin-top: var(--stack); border-top: 1px solid var(--line-strong); padding-top: 12px; }
summary { font-weight: 600; cursor: pointer; }
.rubric h2 { font-size: .95rem; margin: 14px 0 4px; }
.rubric ol { margin: 0; padding: 0; list-style: none; font-size: .9rem; }
.rubric li { display: grid; grid-template-columns: 1.4em 1fr; color: var(--muted); }
.rubric li b { color: var(--ink); font-weight: 600; }
.rubric p { font-size: .9rem; margin: 14px 0 0; }
ol.entries { list-style: none; margin: 0; padding: 0; display: grid; gap: var(--stack); }
.entry { background: var(--sheet); border: 1px solid var(--line-strong); padding: var(--pad);
  scroll-margin-top: 96px; }
.entry-head { display: flex; justify-content: space-between; align-items: center;
  margin-bottom: 12px; }
.entry h2 { font-size: 1rem; margin: 0; color: var(--muted); font-weight: 600; }
.entry h2:focus { outline: none; }
.entry h2:focus-visible { outline: 2px solid var(--amber); outline-offset: 2px; }
.done { color: var(--known-ink); font-weight: 600; font-size: .9rem; }
.nl { font: 400 1.25rem/1.5 var(--serif); margin: 0 0 10px; max-width: 70ch; }
.en { font-size: 1.125rem; margin: 0; max-width: 70ch; padding-top: 10px;
  border-top: 1px solid var(--line); }
.form { margin-top: var(--stack); display: grid; gap: 14px; }
fieldset { border: 0; margin: 0; padding: 0; min-width: 0; }
.row { display: grid; grid-template-columns: 7.5rem auto; align-items: center; gap: 4px 12px; }
legend { float: left; font-weight: 600; padding: 0; }
.choices { display: inline-flex; flex-wrap: wrap; }
.choices label { position: relative; }
.choices input { position: absolute; opacity: 0; inset: 0; margin: 0; cursor: pointer; }
.choices span { display: block; min-width: 44px; padding: 10px 12px; text-align: center;
  border: 1px solid var(--line-strong); margin-left: -1px; background: var(--sheet);
  font-weight: 600; }
.choices label:first-child span { margin-left: 0; }
.choices input:hover + span { background: var(--surface-2); }
.choices input:checked + span { background: var(--amber); border-color: var(--amber);
  color: var(--amber-ink); position: relative; }
.choices input:focus-visible + span { outline: 2px solid var(--amber); outline-offset: 2px;
  position: relative; z-index: 1; }
.desc { grid-column: 2; margin: 0; font-size: .9rem; color: var(--muted); min-height: 1.35em; }
@media (min-width: 720px) {
  .row { grid-template-columns: 7.5rem auto minmax(0, 1fr); }
  .desc { grid-column: 3; min-height: 0; }
}
.note { font-weight: 600; margin-bottom: -8px; }
.note span { font-weight: 400; color: var(--muted); }
textarea { font: 400 1rem/1.4 var(--sans); color: var(--ink); background: var(--sheet);
  border: 1px solid var(--line-strong); border-radius: 0; padding: 10px; min-height: 2.8em;
  resize: vertical; width: 100%; }
@media (max-width: 520px) {
  .row { grid-template-columns: 1fr; }
  .desc { grid-column: 1; }
  .choices span { min-width: 48px; }
}
</style>
</head>
<body>
<div class="page">
<header>
<h1>Translations, round {{ROUND}}</h1>
<p class="lead">
Acceptable: nothing important is left out or added, the meaning is right, and the English is clear.
</p>
<p>Your answers tell us whether the AI ratings of these translations can be trusted. Give each
English the three scores from the rubric, then answer Acceptable with Yes or No. That answer is
your own call: would a learner be well served by this English? Your choices stay in this
browser, so you can stop and come back later. When all {{COUNT}} are done, click Save my
decisions to download {{FILE}}.</p>
</header>
<main class="layout">
<aside>
<div class="actions">
<p class="progress" id="progress" aria-live="polite">0 of {{COUNT}} done</p>
<button type="button" id="next">Next to rate</button>
<button type="button" class="primary" id="save">Save my decisions</button>
<p class="status" id="status" aria-live="polite"></p>
</div>
<details class="rubric" id="rubric"><summary>Rubric</summary>{{RUBRIC}}</details>
</aside>
<ol class="entries" id="list"></ol>
</main>
</div>
<script id="meta" type="application/json">{{META}}</script>
<script id="entries" type="application/json">{{ENTRIES}}</script>
<script>
(function () {
  "use strict";
  var meta = JSON.parse(document.getElementById("meta").textContent);
  var entries = JSON.parse(document.getElementById("entries").textContent);
  var scales = meta.rubric.scales;
  var NAMES = { complete: "Complete", meaning: "Meaning", natural: "Natural" };
  var SCORES = ["complete", "meaning", "natural"];
  var state = {};
  var canStore = true;
  var NO_STORE = "This browser does not keep your choices. Save before you close it.";
  try { state = JSON.parse(localStorage.getItem(meta.store) || "{}") || {}; }
  catch (e) { canStore = false; }

  function el(tag, props, kids) {
    var node = document.createElement(tag);
    Object.keys(props || {}).forEach(function (k) {
      if (k === "text") node.textContent = props[k];
      else node.setAttribute(k, props[k]);
    });
    (kids || []).forEach(function (kid) { node.appendChild(kid); });
    return node;
  }

  function store() {
    if (!canStore) return;
    try { localStorage.setItem(meta.store, JSON.stringify(state)); }
    catch (e) { canStore = false; say(NO_STORE); }
  }

  function say(text) { document.getElementById("status").textContent = text; }

  function isDone(n) {
    var s = state[n];
    return !!s && SCORES.every(function (k) { return s[k]; }) && typeof s.acceptable === "boolean";
  }

  function choices(name, label, options, current, onPick) {
    var box = el("span", { "class": "choices" });
    options.forEach(function (o) {
      var input = el("input", { type: "radio", name: name, value: String(o.value) });
      if (o.title) input.setAttribute("title", o.title);
      if (current === o.value) input.checked = true;
      input.addEventListener("change", function () { onPick(o.value); });
      box.appendChild(el("label", {}, [input, el("span", { text: o.text })]));
    });
    return el("fieldset", { "class": "row" }, [el("legend", { text: label }), box]);
  }

  function render() {
    var list = document.getElementById("list");
    entries.forEach(function (e, i) {
      var n = i + 1;
      var s = state[n] = state[n] || {};
      var done = el("span", { "class": "done" });
      var head = el("h2", { id: "h-" + n, tabindex: "-1", text: n + " of " + entries.length });
      var form = el("div", { "class": "form" });
      function mark() { done.textContent = isDone(n) ? "Done" : ""; progress(); }
      SCORES.forEach(function (k) {
        var desc = el("p", { "class": "desc", text: s[k] ? scales[k][s[k]] : "" });
        var opts = [1, 2, 3, 4, 5].map(function (v) {
          return { value: v, text: String(v), title: v + ": " + scales[k][v] };
        });
        var set = choices("e" + n + "-" + k, NAMES[k], opts, s[k], function (v) {
          s[k] = v; desc.textContent = scales[k][v]; store(); mark();
        });
        set.appendChild(desc);
        form.appendChild(set);
      });
      var ok = choices("e" + n + "-ok", "Acceptable",
        [{ value: true, text: "Yes" }, { value: false, text: "No" }], s.acceptable,
        function (v) { s.acceptable = v; store(); mark(); });
      ok.appendChild(el("p", { "class": "desc", id: "ok-" + n,
        text: "Your own call: would a learner be well served by this English?" }));
      ok.setAttribute("aria-describedby", "ok-" + n);
      form.appendChild(ok);
      var note = el("textarea", { id: "note-" + n, rows: "2" });
      note.value = s.note || "";
      note.addEventListener("input", function () { s.note = note.value; store(); });
      form.appendChild(el("label", { "class": "note", "for": "note-" + n },
        [document.createTextNode("Note "), el("span", { text: "(optional)" })]));
      form.appendChild(note);
      list.appendChild(el("li", {}, [el("article", { "class": "entry", id: "e-" + n,
        "aria-labelledby": "h-" + n }, [
        el("div", { "class": "entry-head" }, [head, done]),
        el("p", { "class": "nl", lang: "nl", text: e.nl }),
        el("p", { "class": "en", lang: "en", text: e.en }),
        form
      ])]));
      mark();
    });
  }

  var shown = -1;
  function progress() {
    var count = entries.filter(function (e, i) { return isDone(i + 1); }).length;
    if (count !== shown) {
      document.getElementById("progress").textContent = count + " of " + entries.length + " done";
      shown = count;
    }
  }

  document.getElementById("next").addEventListener("click", function () {
    for (var n = 1; n <= entries.length; n++) {
      if (!isDone(n)) {
        document.getElementById("e-" + n).scrollIntoView({ block: "start" });
        document.getElementById("h-" + n).focus({ preventScroll: true });
        return;
      }
    }
    say("All " + entries.length + " are done.");
  });

  document.getElementById("save").addEventListener("click", function () {
    var ratings = [];
    for (var n = 1; n <= entries.length; n++) {
      if (!isDone(n)) continue;
      var s = state[n];
      ratings.push({ n: n, complete: s.complete, meaning: s.meaning, natural: s.natural,
        acceptable: s.acceptable, note: (s.note || "").trim() || null });
    }
    var out = { round: meta.round, rubric: meta.rubric.version, ratings: ratings };
    var blob = new Blob([JSON.stringify(out, null, 1) + "\\n"], { type: "application/json" });
    var link = el("a", { href: URL.createObjectURL(blob), download: meta.file });
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(function () { URL.revokeObjectURL(link.href); }, 1000);
    var saved = ratings.length === entries.length ? "all " + entries.length
      : ratings.length + " of " + entries.length;
    say("Saved " + saved + " to " + meta.file + "."
      + (ratings.length < entries.length ? " The others are not done yet." : ""));
  });

  render();
  if (window.matchMedia("(min-width: 960px)").matches) {
    document.getElementById("rubric").open = true;
  }
  if (!canStore) say(NO_STORE);
})();
</script>
</body>
</html>
"""
