"""The Dutch gate, the gated repairs and the check-screen flags of a scanned page.

Port of the compare-2 prototype (``.plan/notes/mlkit/compare-2-data/rules.py``) with its
constants and rule order unchanged; the evidence for each rule is in
``.plan/notes/mlkit/ocr-rules.md``. Rule names G1-G3 (the gate) and A1-A9 (the repairs) are
that file's. A repair is made without asking only when the gate says the result is a Dutch word
and the original is not; everything else goes to the check screen as a suggestion.

The gate is the server's own word knowledge: the Kaikki dictionary (``lexicon``, through
:func:`_in_dictionary`), wordfreq (``freq.zipf``) and simplemma.
"""

from __future__ import annotations

import re
import unicodedata
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from functools import lru_cache
from typing import Literal

import simplemma

from vuurtoren_nlp.freq import zipf
from vuurtoren_nlp.lexicon import get_lexicon
from vuurtoren_nlp.ocr_review import CONFUSIONS, _is_compound, suggestions
from vuurtoren_nlp.scan_layout import EDGE, Line, LWord, Para, core


@dataclass(frozen=True)
class Thresholds:
    """Confidences (0..1) of the reading engine that the repairs and flags depend on.

    A repair is applied without asking at ``conf >= repair`` (A5 marks at any confidence); a
    known word below ``low`` is flagged; a number below ``number`` is flagged.
    """

    repair: float
    low: float
    number: float


# ----------------------------------------------------------------------------- the Dutch gate

DUTCH_MARKS = set("áéíóúàèëïöüêôûîçÁÉÍÓÚÀÈËÏÖÜ")
ACUTE = str.maketrans("áéíóúÁÉÍÓÚ", "aeiouAEIOU")


def _in_dictionary(word: str) -> bool:
    """The word is in the Kaikki dictionary (never, when the dictionary is not installed)."""
    lex = get_lexicon()
    return lex.available and lex.is_word(word)


def _has_dictionary() -> bool:
    return get_lexicon().available


def listed(word: str) -> bool:
    """G1: the word is in the dictionary, or common enough in wordfreq to be trusted.

    wordfreq alone is not trusted for short words (it has "hj", "zjn", "ls"): a word of four
    letters or fewer needs a Zipf of 4 and more. A word with a mark needs the dictionary, as
    wordfreq has "eén". Without the dictionary such a word is listed at a Zipf of 3 and more
    (4 for four letters or fewer), unless another marking of its letters is more common.
    """
    return _listed(word, _in_dictionary, _has_dictionary())


MARK_FAMILIES = ("aáàäâ", "eéèëê", "iíìïî", "oóòöô", "uúùüû")


def _other_markings(low: str) -> list[str]:
    """The word with one vowel marked differently, the plain spellings left out."""
    out = []
    for i, ch in enumerate(low):
        for family in MARK_FAMILIES:
            if ch in family:
                out += [low[:i] + alt + low[i + 1 :] for alt in family if alt != ch]
    return [w for w in out if not w.isascii()]


@lru_cache(maxsize=65536)
def _listed(word: str, in_dictionary: Callable[[str], bool], has_dictionary: bool) -> bool:
    low = word.lower()
    if not low:
        return False
    if in_dictionary(low):
        return True
    z = zipf(low, "nl")
    if any(ord(c) > 127 for c in low):
        if has_dictionary or z < (4.0 if len(low) <= 4 else 3.0):
            return False
        return all(zipf(w, "nl") <= z for w in _other_markings(low))
    if len(low) <= 4:
        return z >= 4.0
    if z >= 2.5:
        return True
    return len(low) <= 12 and z >= 1.0 and simplemma.is_known(low, lang="nl")


SUFFIXES = ("heid", "heden", "achtig", "achtige", "loos", "loze", "baar", "bare", "ste", "sten",
            "tje", "tjes", "pje", "pjes", "etje", "etjes", "je", "jes")  # fmt: skip


def real(word: str) -> bool:
    """The gate (G1-G3): True means "leave it alone, this can be a Dutch word"."""
    return _real(word, _in_dictionary, _has_dictionary())


@lru_cache(maxsize=65536)
def _real(word: str, in_dictionary: Callable[[str], bool], has_dictionary: bool) -> bool:
    low = word.lower()
    if listed(low):
        return True
    if "-" in low and all(real(p) for p in low.split("-") if p):
        return True
    if low.translate(ACUTE) != low and listed(low.translate(ACUTE)):
        return True  # a stress accent on a Dutch word: "nú", "ánder", "sámen"
    for suffix in SUFFIXES:
        # G3: a listed word with a living ending: "rottigheid", "verheffendste", "sommetjes"
        stem = low[: -len(suffix)]
        if low.endswith(suffix) and len(stem) >= 4 and (listed(stem) or listed(stem + "e")):
            return True
    # G2: a compound of two common parts
    return low.isascii() and _is_compound(low)


def clear_caches() -> None:
    """Forget the gate's answers (after a dictionary pack is installed)."""
    _listed.cache_clear()
    _real.cache_clear()


# what the engine wrote -> what was printed; the server's table plus the pairs seen in compare-2
EXTRA = (
    ("y", "v"), ("x", "v"), ("w", "v"), ("ii", "ij"), ("i", "ij"), ("j", "ij"), ("n", "ij"),
    ("ị", "ij"), ("nn", "m"), ("n", "m"), ("a", "o"), ("u", "a"), ("a", "u"), ("a", "n"),
    ("n", "u"), ("t", "d"), ("t", "r"), ("s", "n"), ("ri", "n"), ("n", "ri"), ("sv", "w"),
    ("kk", "d"), ("0", "O"), ("lh", "h"), ("mn", "m"), ("z", "t"),
)  # fmt: skip
ALL_CONF = tuple(dict.fromkeys(tuple(CONFUSIONS) + EXTRA))
THIN = ("i", "j", "l", "t", "ij")  # letters lost on dim print


def candidates(word: str) -> list[tuple[str, float]]:
    """A7: listed words one confusion (or one lost thin letter) away, best first, with Zipf."""
    low = word.lower()
    out: dict[str, float] = {}
    edits: set[str] = set()
    for wrong, right in ALL_CONF:
        w, r = wrong.lower(), right.lower()
        start = low.find(w)
        while start != -1:
            edits.add(low[:start] + r + low[start + len(w) :])
            start = low.find(w, start + 1)
    for i in range(len(low) + 1):
        for t in THIN:
            edits.add(low[:i] + t + low[i:])
    edits.discard(low)
    for e in edits:
        if len(e) >= 2 and e.replace("-", "").replace("'", "").isalpha() and listed(e):
            out[e] = max(zipf(e, "nl"), 1.5)
    return sorted(out.items(), key=lambda kv: (-kv[1], kv[0]))


def like(template: str, word: str) -> str:
    """``word`` in the letter case of ``template``."""
    if template.isupper() and len(template) > 1:
        return word.upper()
    return word[:1].upper() + word[1:] if template[:1].isupper() else word


def _plain(s: str) -> str:
    return "".join(ch for ch in unicodedata.normalize("NFD", s) if not unicodedata.combining(ch))


# ----------------------------------------------------------------------------- tokens


@dataclass
class Token:
    """A word of the text, or two joined at a line end (A1)."""

    t: str
    conf: float
    words: list[LWord]
    flag: tuple[str, list[str]] | None = None
    """``(reason, suggestions)`` for the check screen, set by a repair that asks."""
    skip: bool = False
    """A web address or e-mail: no repair touches it."""
    end: bool = False
    """The last word of its line."""
    full: Line | None = field(default=None, repr=False)
    """The line of its last word (A1 checks whether it reaches the column's right edge)."""
    name: bool = False


@dataclass
class Repair:
    """One change made (``auto``) or proposed, with its rule name from ``ocr-rules.md``."""

    rule: str
    before: str
    after: str
    auto: bool
    conf: float | None


@dataclass
class PFlag:
    """A word for the check screen; ``reason`` is one of ``OcrFlag.reason``'s values."""

    token: Token
    reason: Literal["unknown", "hyphen", "low"]
    suggestions: list[str]


NEVER_FIRST = {"er", "daar", "hier", "waar", "ik", "je", "jij", "hij", "ze", "zij", "we", "wij",
               "u", "het", "de", "een", "en", "of", "is", "was"}  # fmt: skip
NEVER_SECOND = {"dat", "als", "dien", "wel", "niet", "maar", "toch", "ik", "je", "hij", "ze", "we",
                "het", "de", "een", "en", "of", "is", "was"}  # fmt: skip
# words that are never a part of a compound: a glued pair with one of these lost its space
CLOSED = {"ik", "je", "jij", "hij", "ze", "zij", "we", "wij", "u", "het", "de", "en", "of", "maar",
          "dat", "die", "als", "niet", "ook", "te", "er", "is", "was", "heb", "had", "nu", "dan",
          "me", "mij", "wat", "wie"}  # fmt: skip
NUMBER = re.compile(r"^[\d.,:/%+\-–€]+$")
URLISH = re.compile(r"(www\.|https?:|\w\.(nl|com|org|html)\b|/\w+/|@)", re.I)


def fix_word(c: str, start: bool, conf: float, th: Thresholds) -> tuple[str, bool, list[str], str]:
    """A2, A4, A5, A7 for one word: (new word, applied automatically, suggestions, rule).

    The rule is "" when the word is left alone, "name" for a capitalized unknown word inside a
    sentence, "unknown" when it goes to the check screen.
    """
    if not c or NUMBER.match(c):
        return c, True, [], ""
    low = c.lower()
    plain = _plain(low)
    if not listed(c) and low == plain and low.isalpha():
        # A5: only the mark differs from a listed word: "egoisme", "naiviteit"
        marks = [k for k in candidates(c) if k[0] != low and _plain(k[0]) == plain]
        if len(marks) == 1:
            return like(c, marks[0][0]), True, [], "A5 lost mark"
    if real(c) and not (len(c) <= 4 and not listed(c)):
        # a compound that only the two-part rule accepts, one confusion from a common word
        if not listed(c) and not (c[:1].isupper() and not start):
            near = [k for k in candidates(c) if k[1] >= 4.0]
            if near:
                return c, False, [like(c, k[0]) for k in near[:3]], "unknown"
        return c, True, [], ""
    if c.isupper() and len(c) <= 5:
        return c, True, [], ""  # abbreviations: QR, IBAN, BZ
    cands = candidates(c)
    marks = [k for k in cands if _plain(k[0]) == plain]
    if len(marks) == 1:
        # "eén", "éen": the mark is on the wrong letter
        return like(c, marks[0][0]), True, [], "A5 lost mark"
    # A2 lost space: two listed words, one of them a word that never joins a compound
    splits = []
    if low.isalpha():
        for k in range(1, len(low)):
            a, b = low[:k], low[k:]
            if (
                (a in CLOSED or b in CLOSED)
                and listed(a)
                and listed(b)
                and (
                    min(zipf(a, "nl"), zipf(b, "nl")) >= 3.5
                    and (len(a) > 1 or a == "u")
                    and (len(b) > 1 or b == "u")
                )
            ):
                left = c[:k]
                rest = c[k:]
                if rest != rest.lower() and listed(rest.lower()):
                    rest = rest.lower()  # A4 on the second word: "ikmAg"
                splits.append((min(zipf(a, "nl"), zipf(b, "nl")), left + " " + rest))
    splits.sort(reverse=True)
    if c[:1].isupper() and not start and not cands and not splits:
        return c, True, [], "name"
    best = cands[0] if cands else None
    clear = (
        best is not None and best[1] >= 3.0 and (len(cands) == 1 or cands[1][1] <= best[1] - 1.5)
    )
    sure = conf >= th.repair
    if clear and sure and len(c) >= 4 and not (splits and splits[0][0] >= best[1]):
        return like(c, best[0]), True, [], "A7 letter confusion"
    if splits and sure and not cands and (len(splits) == 1 or splits[0][0] > splits[1][0]):
        return splits[0][1], True, [], "A2 lost space"
    sugg = [like(c, k[0]) for k in cands[:3]] + [sp[1] for sp in splits[:1]]
    bare = re.sub(r"\d", "", c)
    if bare != c and len(bare) >= 2 and listed(bare):
        sugg.insert(0, bare)  # "1van"
    if not sugg:
        sugg = suggestions(c, "nl", sentence_start=start)
    return c, False, sugg, "unknown"


def tokens_of(p: Para) -> list[Token]:
    """The paragraph's words as tokens, with no repair."""
    return [
        Token(w.text, w.conf, [w], end=k == len(ln.words) - 1, full=ln)
        for ln in p.lines
        for k, w in enumerate(ln.words)
    ]


def repair(p: Para, log: list[Repair], right_edge: float | None, th: Thresholds) -> None:
    """A1-A9 on the tokens of one paragraph (sets ``p.tokens``). Every change is logged.

    Starts from ``p.tokens`` when set (B7 joins a paragraph's halves first), else from its
    words. ``right_edge`` is the column's right edge for A1; None takes each line's own.
    """
    toks = p.tokens or tokens_of(p)

    def note(rule: str, old: str, new: str, auto: bool, conf: float | None = None) -> None:
        log.append(Repair(rule, old, new, auto, None if conf is None else round(conf, 3)))

    # A5 marks that Dutch does not use; A4 capitals inside a word; A3 digits inside a word
    for i, t in enumerate(toks):
        s = t.t
        if URLISH.search(s):
            t.skip = True
            continue
        s = s.replace("ị", "ij").replace("ě", "ë").replace("ǐ", "ï")
        if s != t.t:
            note("A5 foreign mark", t.t, s, True)
        fixed = "".join(
            c
            if c.isascii() or c in DUTCH_MARKS or not c.isalpha()
            else (
                unicodedata.normalize("NFD", c)[0]
                if unicodedata.normalize("NFD", c)[0].isascii()
                else ""
            )
            for c in s
        )
        if fixed != s:
            note("A5 foreign mark", s, fixed, True)
            s = fixed
        c = core(s)
        if c and not real(c):
            # an umlaut or grave that is not Dutch spelling here: "daärbij"
            plain = _plain(c)
            if plain != c and listed(plain) and not any(ch in "áéíóúÁÉÍÓÚ" for ch in c):
                if _has_dictionary():
                    note("A5 stray mark", s, s.replace(c, plain), True)
                    s = s.replace(c, plain)
                    c = plain
                else:
                    # without the dictionary a mark can be right where wordfreq does not know it
                    note("A5 stray mark", s, s.replace(c, plain), False)
                    t.flag = ("unknown", [plain])
        if c and re.search(r"[a-zà-ÿ][A-Z]", c) and not c.isupper():
            low = c[0] + c[1:].lower()
            if listed(low) and zipf(low.lower(), "nl") >= 3.0:
                note("A4 capital inside a word", s, s.replace(c, low), True)
                s = s.replace(c, low)
                c = low
        if c and re.search(r"[A-Za-z]", c) and "0" in c and not NUMBER.match(c):
            # a zero before a small letter is a capital O ("0efening"), elsewhere a small o
            z = ("O" if c[0] == "0" and c[1:2].islower() else c[0].replace("0", "o")) + c[
                1:
            ].replace("0", "o")
            z = z[:1] + z[1:].lower()
            if listed(z.lower()) and zipf(z.lower(), "nl") >= 3.0:
                note("A3 zero for o", s, s.replace(c, z), True)
                s = s.replace(c, z)
        elif c and re.fullmatch(r"\d+[oO]\d*", c):
            z = c.replace("o", "0").replace("O", "0")
            note("A3 o for zero", s, s.replace(c, z), True)
            s = s.replace(c, z)
        if re.fullmatch(r"\d{1,3}jarige?", c or ""):
            z = re.sub(r"(\d)j", r"\1-j", c)
            note("A9 number-jarig", s, s.replace(c, z), True)
            s = s.replace(c, z)
        if re.fullmatch(r"\d{1,3}%\)[.,]?", s) and not any(
            "(" in u.t for u in toks[max(0, i - 3) : i]
        ):
            note("A8 lost bracket", s, "(" + s, True)
            s = "(" + s
        s2 = re.sub(r"([a-zà-ÿ])€", r"\1 €", s)
        if s2 != s:
            note("A2 lost space at a sign", s, s2, True)
            s = s2
        t.t = s

    # A1 a word broken at the line end (the engine drops the hyphen)
    out: list[Token] = []
    i = 0
    while i < len(toks):
        t = toks[i]
        nxt = toks[i + 1] if i + 1 < len(toks) else None
        if nxt and t.end and not t.skip and not nxt.skip:
            a, b = t.t, nxt.t
            kept = a.endswith("-") and len(a) > 2
            a0 = a.rstrip("-") if kept else a
            ca, cb = core(a0), core(b)
            plain = a0 == a0.rstrip(EDGE) or kept
            if (
                ca
                and cb
                and plain
                and ca.isalpha()
                and cb[:1].islower()
                and cb.isalpha()
                and len(ca) >= 2
                and len(cb) >= 2
            ):
                joined = ca + cb
                ja = a0[: len(a0) - len(a0.lstrip(EDGE))] + joined + b[b.find(cb) + len(cb) :]
                assert t.full is not None
                right = t.full.right if right_edge is None else right_edge
                full = t.full.x1 >= right - 3.0 * t.full.h
                merged = replace(
                    t,
                    t=ja,
                    conf=min(t.conf, nxt.conf),
                    words=t.words + nxt.words,
                    end=nxt.end,
                    full=nxt.full,
                )
                if kept and cb.lower() in {"en", "of", "tot", "noch"}:
                    pass
                elif kept and (listed(joined) or not (real(ca) and real(cb))):
                    note("A1 line-end hyphen", f"{a} {b}", ja, True)
                    out.append(merged)
                    i += 2
                    continue
                elif not kept and listed(joined) and len(joined) >= 5:
                    both = real(ca) and real(cb) and len(ca) >= 2
                    risky = ca.lower() in NEVER_FIRST or cb.lower() in NEVER_SECOND
                    if (not both) or (full and not risky):
                        note("A1 line-end break", f"{a} {b}", ja, True)
                        out.append(merged)
                        i += 2
                        continue
                    t.flag = ("hyphen", [ja])
                    note("A1 line-end break", f"{a} {b}", ja, False)
        out.append(t)
        i += 1
    toks = out

    # A6 a lost capital at the start of the paragraph (drop cap, or a thin "I")
    if toks and not toks[0].skip:
        t = toks[0]
        c = core(t.t)
        if c and c.islower() and len(c) <= 2 and p.kind != "list":
            opts = sorted(
                (
                    (zipf((ch + c).lower(), "nl"), ch + c)
                    for ch in "ABCDEFGHIJKLMNOPQRSTUVWZ"
                    if listed((ch + c).lower()) and zipf((ch + c).lower(), "nl") >= 5.5
                ),
                reverse=True,
            )
            if len(opts) == 1:
                note("A6 lost first capital", t.t, t.t.replace(c, opts[0][1], 1), True)
                t.t = t.t.replace(c, opts[0][1], 1)
            elif opts:
                t.flag = ("unknown", [o[1] for o in opts[:3]])
                note("A6 lost first capital", t.t, "/".join(o[1] for o in opts[:3]), False)

    # A7 letter confusions and A2 lost spaces, word by word
    final: list[Token] = []
    prev_end = "."
    for idx, t in enumerate(toks):
        s = t.t
        c = core(s)
        start = prev_end in ".!?:" or idx == 0
        prev_end = s[-1:] if s else prev_end
        if t.skip or not c or NUMBER.match(c) or t.flag:
            final.append(t)
            continue
        # A6 "l" or "1" for a capital I at a sentence start: "lets" -> "Iets", "ls" -> "Is"
        if start and c[0] in "l1|" and len(c) >= 2 and c[1:].isalpha():
            cand = "I" + c[1:]
            zc = zipf(cand.lower(), "nl")
            if listed(cand.lower()) and zc >= zipf(c.lower(), "nl") + 1.5 and zc >= 4.5:
                note("A6 l for capital I", s, s.replace(c, cand, 1), True)
                t.t = s.replace(c, cand, 1)
                final.append(t)
                continue
        parts = c.split("-") if "-" in c.strip("-") else [c]
        new_parts: list[str] = []
        auto_all, sugg, rules = True, [], []
        for part in parts:
            new, auto, sg, rule = fix_word(part, start and part is parts[0], t.conf, th)
            new_parts.append(new if auto else part)
            if rule and auto:
                rules.append(rule)
            if rule and not auto:
                auto_all = False
                sugg = sg
                rules.append(rule)
            if rule == "name":
                t.name = True
        new_c = "-".join(new_parts)
        if new_c != c:
            rule_names = " + ".join(dict.fromkeys(r for r in rules if r != "unknown"))
            note(rule_names or "A7 letter confusion", s, s.replace(c, new_c, 1), True, t.conf)
            t.t = s.replace(c, new_c, 1)
        if not auto_all:
            if len(parts) > 1:
                sugg = []
            t.flag = ("unknown", sugg)
            if sugg:
                note("A7 letter confusion", s, "/".join(sugg), False, t.conf)
        final.append(t)
    p.tokens = final


def flags_of(p: Para, th: Thresholds) -> list[PFlag]:
    """What goes to the check screen after the repairs, in text order."""
    out: list[PFlag] = []
    for t in p.tokens:
        c = core(t.t)
        if not c or t.skip:
            continue
        if t.flag:
            reason = "hyphen" if t.flag[0] == "hyphen" else "unknown"
            out.append(PFlag(t, reason, t.flag[1]))
        elif NUMBER.match(c):
            if any(ch.isdigit() for ch in c) and t.conf < th.number:
                out.append(PFlag(t, "low", []))
        elif re.search(r"\d", c) and re.search(r"[A-Za-z]", c) and not c.isupper():
            out.append(PFlag(t, "unknown", []))  # a digit inside a word
        elif t.conf < th.low and len(c) >= 2:
            out.append(PFlag(t, "low", []))
    return out
