"""The translation test set: Dutch sentences from six sources, split into build and test halves.

One :class:`Item` per line of ``testset.jsonl``; ``paragraphs.jsonl`` holds each document's
paragraphs (the context for the context settings). News items keep only their ids in the
committed files: their text is read from the published day files (cached in
``sources/news/``, not committed), so :func:`load_items` and :func:`load_paragraphs` fill it in.
"""

from __future__ import annotations

import hashlib
import json
import math
import random
import re
import sqlite3
from collections.abc import Callable, Iterable, Iterator
from dataclasses import asdict, dataclass
from html.parser import HTMLParser
from pathlib import Path
from typing import Any, Literal

Source = Literal["vuurtoren", "pavlo", "story", "news", "starter", "tatoeba"]
Bucket = Literal["short", "medium", "long"]
Split = Literal["build", "test"]
RefKind = Literal["human", "story", "none"]
Paragraphs = dict[tuple[str, int], list[str]]

SEED = 20261220
SALT_BASE = "mt-split-2026-12"
# Picked once by ``pick_salt`` on the set as built on 20 Dec 2026, before any result, then
# pinned: a later change to the mix must not move the halves.
SALT = f"{SALT_BASE}-473"
LONG_SHARE = 0.30
WIKI_URL = "https://nl.wikipedia.org/w/api.php?action=parse&oldid={rev}&prop=text&format=json"
WIKI_PAGE = "https://nl.wikipedia.org/w/index.php?title=Vuurtoren&oldid={rev}"
NEWS_URL = "https://data.vuurtoren.app/news/nl/{name}.json"
NEWS_DIR = Path("sources") / "news"

TATOEBA_LICENCE = "CC BY 2.0 FR"
OWN_LICENCE = "CC BY-SA 4.0"
STORY_QUOTA = {"A1": 15, "A2": 20, "B1": 25, "B2": 30}
NEWS_QUOTA = 60
STARTER_BANDS = ((1, 1000, 13), (1001, 2500, 13), (2501, 5000, 14))
TATOEBA_SHORTER = 30  # n_words 8 to 14
TATOEBA_LONGER = 30  # n_words 15 and up

# The two sentences from the design that the app got wrong (a loop; no translation). They
# shaped the loop-stopping options, so they always sit in the build half.
PAVLO = (
    "Op deze toren werd in de oudheid hout verbrand",
    "Na een bestaan van ongeveer 1600 jaar is deze toren",
)


@dataclass
class Item:
    """One Dutch sentence of the set (one line of ``testset.jsonl``)."""

    id: str
    nl: str
    source: Source
    level: str | None
    words: int
    bucket: Bucket
    split: Split
    doc: str | None
    para: int | None
    idx: int | None
    ref_en: str | None
    ref_kind: RefKind
    licence: str


def bucket_of(words: int) -> Bucket:
    """``short`` up to 10 words, ``medium`` 11 to 20, ``long`` 21 and more."""
    if words <= 10:
        return "short"
    return "medium" if words <= 20 else "long"


def group_of(item: Item) -> str:
    """The unit that goes to one half whole: a story or news text, a paragraph of the article,
    or the sentence itself (Tatoeba, starter)."""
    if item.doc is None:
        return item.id
    if item.source in ("vuurtoren", "pavlo"):
        return f"{item.doc}:p{item.para}"
    return item.doc


def _half(salt: str, group: str) -> Split:
    return "build" if hashlib.sha256((salt + group).encode()).digest()[0] % 2 == 0 else "test"


def split_items(items: list[Item], salt: str = SALT) -> list[Item]:
    """Give each item a half, fixed before any result and never moved by changes elsewhere.

    Each group (:func:`group_of`) takes its half from its own hash, ``sha256(salt + group)``,
    so adding or removing items never moves an item whose group was already there. A group
    with an item already marked ``build`` goes to build whole (the design's two sentences).
    Any other mark is ignored. Returns the items in their original order.
    """
    forced = {group_of(it) for it in items if it.split == "build"}
    for it in items:
        g = group_of(it)
        it.split = "build" if g in forced else _half(salt, g)
    return items


def _imbalance(items: list[Item]) -> int:
    counts: dict[tuple[str, ...], int] = {}
    for it in items:
        sign = 1 if it.split == "build" else -1
        keys = [("all",), ("bucket", it.bucket), ("source", it.source), (it.source, it.bucket)]
        if it.level is not None:
            keys.append((it.source, "level", it.level))
        for key in keys:
            counts[key] = counts.get(key, 0) + sign
    return sum(abs(v) for v in counts.values())


def pick_salt(items: list[Item], base: str = SALT_BASE, tries: int = 1000) -> str:
    """The salt ``f"{base}-{k}"`` (k below ``tries``, smallest k on a tie) whose split is closest
    to even overall and per length band, source, source and band, and source and level. Run
    once, before any result; the chosen salt is then pinned as :data:`SALT`."""
    marks = [it.split for it in items]
    best: tuple[int, int] | None = None
    for k in range(tries):
        for it, mark in zip(items, marks, strict=True):
            it.split = mark
        score = _imbalance(split_items(items, f"{base}-{k}"))
        if best is None or score < best[0]:
            best = (score, k)
    for it, mark in zip(items, marks, strict=True):
        it.split = mark
    assert best is not None
    return f"{base}-{best[1]}"


# --- the Wikipedia article ------------------------------------------------------------------

_STOP_HEADINGS = {"zie ook", "externe links", "bronnen", "referenties", "literatuur"}
_SKIP_TAGS = {"table", "figure", "figcaption", "style", "script", "math"}
_SKIP_CLASSES = {
    "toc",
    "thumb",
    "gallery",
    "reference",
    "mw-editsection",
    "hatnote",
    "dablink",
    "navbox",
    "infobox",
    "noprint",
    "references",
    "metadata",
}
_VOID = {"br", "img", "hr", "wbr", "meta", "link", "input", "source", "col", "area"}
_REF_MARK = re.compile(r"\s*\[(?:\d+|noot \d+|[a-z])\]")


class _WikiText(HTMLParser):
    def __init__(self) -> None:
        super().__init__(convert_charrefs=True)
        self.blocks: list[tuple[str, str]] = []
        self.stack: list[str] = []
        self.skip_at: int | None = None
        self.block_at: int | None = None
        self.block_tag = ""
        self.buf: list[str] = []
        self.heading_at: int | None = None
        self.heading: list[str] = []
        self.stopped = False

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if self.stopped or tag in _VOID:
            if tag == "br" and self.block_at is not None and self.skip_at is None:
                self.buf.append(" ")
            return
        self.stack.append(tag)
        depth = len(self.stack)
        if self.skip_at is not None:
            return
        a = dict(attrs)
        classes = set((a.get("class") or "").split())
        if tag in _SKIP_TAGS or classes & _SKIP_CLASSES or a.get("id") == "toc":
            self.skip_at = depth
        elif re.fullmatch(r"h[1-6]", tag):
            self.heading_at, self.heading = depth, []
        elif tag in ("p", "li") and self.block_at is None:
            self.block_at, self.block_tag, self.buf = depth, tag, []

    def handle_endtag(self, tag: str) -> None:
        if self.stopped or tag in _VOID or tag not in self.stack:
            return
        while self.stack:
            depth = len(self.stack)
            top = self.stack.pop()
            if self.skip_at is not None and depth <= self.skip_at:
                self.skip_at = None
            elif self.heading_at == depth:
                self.heading_at = None
                if " ".join("".join(self.heading).split()).lower() in _STOP_HEADINGS:
                    self.stopped = True
                    return
            elif self.block_at == depth:
                self.block_at = None
                self.blocks.append((self.block_tag, "".join(self.buf)))
            if top == tag:
                break

    def handle_data(self, data: str) -> None:
        if self.stopped or self.skip_at is not None:
            return
        if self.heading_at is not None:
            self.heading.append(data)
        elif self.block_at is not None:
            self.buf.append(data)


def wiki_paragraphs(html: str) -> list[str]:
    """The article's running text: body ``<p>`` and ``<li>`` blocks, one string each.

    Drops tables (the infobox), figures and their captions, the table of contents, galleries,
    reference marks (``[1]``), and everything from the "Zie ook", "Externe links", "Bronnen",
    "Referenties" and "Literatuur" headings on. A list item stays only when it ends like a
    sentence (``.``, ``!`` or ``?``), so lists of names and books stay out.
    """
    parser = _WikiText()
    parser.feed(html)
    parser.close()
    out: list[str] = []
    for tag, raw in parser.blocks:
        text = " ".join(_REF_MARK.sub("", raw).split())
        if not text or (tag == "li" and not text.endswith((".", "!", "?"))):
            continue
        out.append(text)
    return out


# --- loading --------------------------------------------------------------------------------


def _utf16_slice(text: str, start: int, end: int) -> str:
    """``text.slice(start, end)`` as JavaScript counts (UTF-16 code units)."""
    return text.encode("utf-16-le")[2 * start : 2 * end].decode("utf-16-le")


class NewsCacheMissing(FileNotFoundError):
    """A news day file that is neither in the cache nor still published."""


NEWS_BACKUP = ".plan/notes/translations/news-cache/"


def _news_missing(cache: Path, date: str, why: str) -> NewsCacheMissing:
    return NewsCacheMissing(
        f"news day {date} is not in the news cache {cache}, and the feed {why}. News text is "
        f"never committed, so the news items cannot be filled in. Restore the day files from "
        f"the backup ({NEWS_BACKUP} in the main checkout) into {cache}, or give "
        f"--news-cache with a folder that holds them."
    )


def _news_day(cache: Path, date: str) -> dict[str, Any]:
    """One published news day file, read from ``cache`` or fetched once into it.
    :class:`NewsCacheMissing` when it is in neither."""
    path = cache / f"{date}.json"
    if not path.exists():
        import httpx

        try:
            r = httpx.get(NEWS_URL.format(name=date), timeout=60)
        except httpx.HTTPError as e:
            raise _news_missing(cache, date, f"cannot be reached ({e})") from e
        if r.status_code == 404:
            raise _news_missing(cache, date, "no longer publishes it")
        r.raise_for_status()
        cache.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.content)
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _news_doc(doc: str) -> tuple[str, str]:
    """``news:<date>/<slug>`` -> ``(date, slug)``."""
    date, slug = doc.removeprefix("news:").split("/", 1)
    return date, slug


def _paragraph_texts(entry: dict[str, Any]) -> list[list[str]]:
    """A story's or news text's sentences grouped by paragraph (blank-line separated)."""
    paras: dict[int, list[str]] = {}
    for _, para, _, nl, _ in _doc_sentences("", entry):
        paras.setdefault(para, []).append(nl)
    return [paras.get(k, []) for k in range(max(paras, default=-1) + 1)]


def _news_paragraphs(cache: Path, doc: str) -> list[list[str]]:
    date, slug = _news_doc(doc)
    for it in _news_day(cache, date)["items"]:
        if it["slug"] == slug:
            return _paragraph_texts(it)
    raise KeyError(f"{doc} is not in the news day file")


def load_items(path: Path, news_cache: Path | None = None) -> list[Item]:
    """The items of ``testset.jsonl``, news text filled in from ``news_cache`` (default
    ``sources/news/`` next to it). Raises :class:`NewsCacheMissing` rather than drop a news
    item."""
    items = [Item(**json.loads(line)) for line in path.read_text(encoding="utf-8").splitlines()]
    cache = news_cache or path.parent / NEWS_DIR
    docs: dict[str, list[list[str]]] = {}
    for it in items:
        if it.source == "news" and not it.nl and it.doc is not None:
            if it.doc not in docs:
                docs[it.doc] = _news_paragraphs(cache, it.doc)
            assert it.para is not None and it.idx is not None
            it.nl = docs[it.doc][it.para][it.idx]
    return items


def load_paragraphs(
    path: Path, items: Iterable[Item] = (), news_cache: Path | None = None
) -> Paragraphs:
    """``(doc, para) -> sentences`` from ``paragraphs.jsonl``, plus the news documents of
    ``items`` (their text is not committed) from ``news_cache`` (default ``sources/news/``)."""
    paras: Paragraphs = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        row = json.loads(line)
        paras[(row["doc"], row["para"])] = row["sentences"]
    cache = news_cache or path.parent / NEWS_DIR
    for doc in sorted({it.doc for it in items if it.source == "news" and it.doc}):
        for k, sentences in enumerate(_news_paragraphs(cache, doc)):
            paras[(doc, k)] = sentences
    return paras


def paragraph_of(item: Item, paras: Paragraphs) -> list[str] | None:
    """The sentences of the item's paragraph, or ``None`` for a sentence without a document."""
    if item.doc is None or item.para is None:
        return None
    return paras.get((item.doc, item.para))


def previous_of(item: Item, paras: Paragraphs) -> str | None:
    """The sentence before the item in its paragraph, or ``None`` when it opens one."""
    para = paragraph_of(item, paras)
    if para is None or not item.idx:
        return None
    return para[item.idx - 1]


# --- building -------------------------------------------------------------------------------

Analyze = Callable[[list[str]], list[list[tuple[str, int]]]]
"""Texts -> per text, its sentences as ``(text, word count)`` (the app's analyzer)."""


def app_analyzer() -> Analyze:
    """The app's sentence split and word count: one sentence per ``Token.sent``, its text from
    the first to the last token, its words the tokens with ``is_word``."""
    from vuurtoren_nlp.pipeline import analyze_texts

    def analyze(texts: list[str]) -> list[list[tuple[str, int]]]:
        out = []
        for text, analysis in zip(texts, analyze_texts("nl", texts), strict=True):
            spans: dict[int, list[int]] = {}
            for t in analysis.tokens:
                span = spans.setdefault(t.sent, [t.start, t.end, 0])
                span[1] = t.end
                span[2] += int(t.is_word)
            out.append([(_utf16_slice(text, a, b), n) for _, (a, b, n) in sorted(spans.items())])
        return out

    return analyze


def _key(text: str) -> str:
    return " ".join(text.lower().split())


def _item_of(
    id: str,
    nl: str,
    source: Source,
    words: int,
    *,
    level: str | None = None,
    doc: str | None = None,
    para: int | None = None,
    idx: int | None = None,
    ref_en: str | None = None,
    ref_kind: RefKind = "none",
    licence: str = OWN_LICENCE,
) -> Item:
    return Item(
        id=id,
        nl=nl,
        source=source,
        level=level,
        words=words,
        bucket=bucket_of(words),
        split="test",
        doc=doc,
        para=para,
        idx=idx,
        ref_en=ref_en,
        ref_kind=ref_kind,
        licence=licence,
    )


def wiki_source(rev: int, out: Path) -> list[str]:
    """The article's paragraphs at revision ``rev``: read from ``sources/``, or fetched once
    and saved there as plain text under an attribution header."""
    path = out / "sources" / f"vuurtoren-nlwiki-{rev}.txt"
    if path.exists():
        lines = path.read_text(encoding="utf-8").splitlines()
        return [line for line in lines if line and not line.startswith("#")]
    import httpx

    r = httpx.get(WIKI_URL.format(rev=rev), timeout=60, headers={"User-Agent": "mt-bench/0.1"})
    r.raise_for_status()
    paras = wiki_paragraphs(r.json()["parse"]["text"]["*"])
    header = [
        "# Vuurtoren, Dutch Wikipedia, by Wikipedia contributors.",
        f"# Revision {rev}: {WIKI_PAGE.format(rev=rev)}",
        "# Licence: CC BY-SA 4.0, https://creativecommons.org/licenses/by-sa/4.0/",
        "# Changed: only the running text is kept (tables, captions, lists of names, reference",
        "# marks and the closing sections removed), one paragraph per line.",
    ]
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text("\n".join(header + paras) + "\n", encoding="utf-8")
    return paras


def article_items(rev: int, paras: list[str], analyze: Analyze) -> tuple[list[Item], Paragraphs]:
    """Every sentence of the article, with its paragraphs as context."""
    doc = f"vuurtoren:{rev}"
    items: list[Item] = []
    context: Paragraphs = {}
    n = 0
    for p, sentences in enumerate(analyze(paras)):
        context[(doc, p)] = [s for s, _ in sentences]
        for k, (text, words) in enumerate(sentences):
            items.append(
                _item_of(
                    f"{doc}:{n}",
                    text,
                    "vuurtoren",
                    words,
                    doc=doc,
                    para=p,
                    idx=k,
                    licence=f"{OWN_LICENCE} (Wikipedia, oldid {rev})",
                )
            )
            n += 1
    return items, context


def _doc_sentences(prefix: str, entry: dict[str, Any]) -> Iterator[tuple[str, int, int, str, str]]:
    """``(id, para, idx, nl, en)`` of each sentence of a story or news entry."""
    content: str = entry["content"]
    breaks = [
        len(content[: m.end()].encode("utf-16-le")) // 2 for m in re.finditer(r"\n\s*\n", content)
    ]
    counters: dict[int, int] = {}
    for n, (start, end, en) in enumerate(entry["sentences"]):
        para = sum(1 for b in breaks if b <= start)
        idx = counters.get(para, 0)
        counters[para] = idx + 1
        yield f"{prefix}:{n}", para, idx, _utf16_slice(content, start, end), en


def _with_words(cands: list[dict[str, Any]], analyze: Analyze) -> list[dict[str, Any]]:
    """Count each candidate's words; drop those the app would send as more than one sentence."""
    kept = []
    for c, sentences in zip(cands, analyze([c["nl"] for c in cands]), strict=True):
        if len(sentences) == 1:
            kept.append({**c, "words": sentences[0][1]})
    return kept


def _take(
    pool: list[dict[str, Any]],
    k: int,
    rng: random.Random,
    analyze: Analyze,
    seen: set[str],
    accept: Callable[[dict[str, Any]], bool] = lambda c: True,
) -> list[dict[str, Any]]:
    """``k`` candidates in a seeded random order, analysed in chunks, skipping duplicates."""
    order = pool[:]
    rng.shuffle(order)
    out: list[dict[str, Any]] = []
    for i in range(0, len(order), 64):
        if len(out) >= k:
            break
        chunk = [c for c in order[i : i + 64] if _key(c["nl"]) not in seen]
        for c in _with_words(chunk, analyze):
            if len(out) < k and _key(c["nl"]) not in seen and accept(c):
                seen.add(_key(c["nl"]))
                out.append(c)
    return out


def build_testset(
    rev: int,
    out: Path,
    stories_path: Path,
    starter_path: Path,
    sentences_db: Path,
    analyze: Analyze,
    salt: str | None = SALT,
    pavlo: tuple[str, ...] = PAVLO,
) -> tuple[list[Item], Paragraphs, dict[str, Any]]:
    """Build the set as the brief and the preflight rulings say. Returns the items (split with
    ``salt``, or with a salt picked by :func:`pick_salt` when it is ``None``), the paragraphs
    of every document they come from, and notes for the README. ``pavlo`` holds the starts of
    the sentences that must be in the article and go to the build half."""
    seen: set[str] = set()
    notes: dict[str, Any] = {"seed": SEED, "revision": rev}

    def fresh(items: list[Item]) -> list[Item]:
        kept = []
        for it in items:
            if _key(it.nl) not in seen:
                seen.add(_key(it.nl))
                kept.append(it)
        return kept

    article, paras = article_items(rev, wiki_source(rev, out), analyze)
    items = fresh(article)

    # stories, by level
    stories = json.loads(stories_path.read_text(encoding="utf-8"))["stories"]
    story_pool: dict[str, list[dict[str, Any]]] = {}
    story_docs: dict[str, dict[str, Any]] = {}
    for s in stories:
        doc = f"story:{s['slug']}"
        story_docs[doc] = s
        for id, para, idx, nl, en in _doc_sentences(doc, s):
            story_pool.setdefault(s["level"], []).append(
                {
                    "id": id,
                    "nl": nl,
                    "en": en,
                    "doc": doc,
                    "para": para,
                    "idx": idx,
                    "level": s["level"],
                }
            )

    def story_item(c: dict[str, Any]) -> Item:
        return _item_of(
            c["id"],
            c["nl"],
            "story",
            c["words"],
            level=c["level"],
            doc=c["doc"],
            para=c["para"],
            idx=c["idx"],
            ref_en=c["en"],
            ref_kind="story",
            licence=OWN_LICENCE,
        )

    for level, k in STORY_QUOTA.items():
        rng = random.Random(f"{SEED}:story:{level}")
        items += [story_item(c) for c in _take(story_pool[level], k, rng, analyze, seen)]

    # news: ids only in the committed files
    cache = out / NEWS_DIR
    index = json.loads(_fetch_index(cache))
    news_pool: list[dict[str, Any]] = []
    news_entries: dict[str, dict[str, Any]] = {}
    for day in index["days"]:
        for entry in _news_day(cache, day["date"])["items"]:
            doc = f"news:{day['date']}/{entry['slug']}"
            news_entries[doc] = entry
            for id, para, idx, nl, _en in _doc_sentences(doc, entry):
                news_pool.append(
                    {
                        "id": id,
                        "nl": nl,
                        "doc": doc,
                        "para": para,
                        "idx": idx,
                        "level": entry["level"],
                    }
                )
    notes["news_days"] = [d["date"] for d in index["days"]]

    def news_item(c: dict[str, Any]) -> Item:
        return _item_of(
            c["id"],
            c["nl"],
            "news",
            c["words"],
            level=c["level"],
            doc=c["doc"],
            para=c["para"],
            idx=c["idx"],
            licence="none given (ids only)",
        )

    rng = random.Random(f"{SEED}:news")
    items += [news_item(c) for c in _take(news_pool, NEWS_QUOTA, rng, analyze, seen)]

    # starter sentences, by rank band
    words = json.loads(starter_path.read_text(encoding="utf-8"))["words"]
    for lo, hi, k in STARTER_BANDS:
        pool = [
            {
                "id": f"starter:{w['rank']}",
                "nl": w["sentence"],
                "en": w["translation"],
                "tatoeba": w.get("tatoeba"),
            }
            for w in words
            if w.get("sentence") and lo <= w["rank"] <= hi
        ]
        rng = random.Random(f"{SEED}:starter:{lo}")
        for c in _take(pool, k, rng, analyze, seen):
            licence = (
                f"{TATOEBA_LICENCE} (Tatoeba #{c['tatoeba']})" if c["tatoeba"] else OWN_LICENCE
            )
            items.append(
                _item_of(
                    c["id"],
                    c["nl"],
                    "starter",
                    c["words"],
                    level=f"{lo}-{hi}",
                    ref_en=c["en"],
                    ref_kind="human",
                    licence=licence,
                )
            )

    # Tatoeba
    con = sqlite3.connect(f"file:{sentences_db}?mode=ro", uri=True)
    rows = con.execute(
        "SELECT id, text, translation, n_words FROM sentences ORDER BY id"
    ).fetchall()
    con.close()
    tatoeba = [{"id": f"tatoeba:{i}", "nl": t, "en": e, "n": n} for i, t, e, n in rows]

    def tatoeba_item(c: dict[str, Any]) -> Item:
        return _item_of(
            c["id"],
            c["nl"],
            "tatoeba",
            c["words"],
            ref_en=c["en"],
            ref_kind="human",
            licence=TATOEBA_LICENCE,
        )

    rng = random.Random(f"{SEED}:tatoeba")
    shorter = [c for c in tatoeba if 8 <= c["n"] < 15]
    longer = [c for c in tatoeba if c["n"] >= 15]
    items += [tatoeba_item(c) for c in _take(shorter, TATOEBA_SHORTER, rng, analyze, seen)]
    items += [tatoeba_item(c) for c in _take(longer, TATOEBA_LONGER, rng, analyze, seen)]

    # long sentences: every long story B2 and news sentence, then Tatoeba until 30% are long
    def long_one(c: dict[str, Any]) -> bool:
        return bool(c["words"] >= 21)

    b2 = [c for c in story_pool["B2"] if _key(c["nl"]) not in seen]
    items += [
        story_item(c) for c in _take(b2, len(b2), random.Random(SEED), analyze, seen, long_one)
    ]
    news_left = [c for c in news_pool if _key(c["nl"]) not in seen]
    items += [
        news_item(c)
        for c in _take(news_left, len(news_left), random.Random(SEED), analyze, seen, long_one)
    ]
    n_long = sum(1 for it in items if it.bucket == "long")
    need = max(0, math.ceil((LONG_SHARE * len(items) - n_long) / (1 - LONG_SHARE)))
    pool = [c for c in tatoeba if c["n"] >= 21 and _key(c["nl"]) not in seen]
    rng = random.Random(f"{SEED}:tatoeba-long")
    items += [tatoeba_item(c) for c in _take(pool, need, rng, analyze, seen, long_one)]

    # Pavlo's two sentences: in the article if this revision holds them
    for start in pavlo:
        found = [it for it in items if it.source == "vuurtoren" and it.nl.startswith(start)]
        if not found:
            raise ValueError(f"revision {rev} does not hold the sentence {start!r}...")
        for it in found:
            it.split = "build"
    if salt is None:
        salt = pick_salt(items)
    split_items(items, salt)
    notes["salt"] = salt
    notes["pavlo"] = [it.id for it in items if any(it.nl.startswith(s) for s in pavlo)]

    # paragraphs: the article and every story with an item; news stays out (no text)
    for doc in sorted({it.doc for it in items if it.source == "story" and it.doc}):
        for k, sentences in enumerate(_paragraph_texts(story_docs[doc])):
            paras[(doc, k)] = sentences
    return items, paras, notes


def _fetch_index(cache: Path) -> str:
    """The news index: fetched and cached (it changes daily, the cached copy pins the build)."""
    path = cache / "index.json"
    if not path.exists():
        import httpx

        r = httpx.get(NEWS_URL.format(name="index"), timeout=60)
        r.raise_for_status()
        cache.mkdir(parents=True, exist_ok=True)
        path.write_bytes(r.content)
    return path.read_text(encoding="utf-8")


def write_testset(items: list[Item], paras: Paragraphs, out: Path) -> None:
    """``testset.jsonl`` (news text left out) and ``paragraphs.jsonl`` (news left out)."""
    lines = []
    for it in items:
        row = asdict(it)
        if it.source == "news":
            row["nl"] = ""
        lines.append(json.dumps(row, ensure_ascii=False))
    (out / "testset.jsonl").write_text("\n".join(lines) + "\n", encoding="utf-8")
    plines = [
        json.dumps({"doc": doc, "para": p, "sentences": s}, ensure_ascii=False)
        for (doc, p), s in sorted(paras.items())
        if not doc.startswith("news:")
    ]
    (out / "paragraphs.jsonl").write_text("\n".join(plines) + "\n", encoding="utf-8")
