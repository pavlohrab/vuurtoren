/**
 * Careful mode's changes as edits of the server's text. The AI provider's changes name the page's
 * blocks by id (an OcrBlock's index on its page plus one); they are replayed here on the page's
 * blocks, with each piece of text remembering where in the server's text it came from or which
 * changes wrote it. The pieces that differ from the server's text become the edits. Changes that
 * wrote into each other's text become one change, so each can be undone on its own and none is
 * ever placed in the wrong spot. A change that cannot be replayed (its words are not in its block)
 * is dropped, and so is every change of a page whose blocks do not fit the text.
 * Offsets are UTF-16 code units.
 */
import type { OutlineEntry } from "@app/core";
import type { CarefulBlock, CarefulChange, CarefulOutcome } from "@app/ai";
import type { OcrReviewDoc, TextEdit } from "./ocrReview.js";

/**
 * A heading a change makes. `char` is its offset in the server's text, or, with `edit`, its offset
 * in the text of the change's edit `edit` (a block the change put in).
 */
interface OutlineAdd {
  level: OutlineEntry["level"];
  char: number;
  edit?: number;
}

/** One of careful mode's changes on the check screen. */
export interface ReviewChange {
  /** `<page>:<i>` (the first op's index in the reply), or `<page>:reread`. */
  id: string;
  page: number;
  /** "reread": the page as the AI provider read it again, over the whole page. */
  op: CarefulChange["op"] | "reread" | "mixed";
  label: string;
  /** Replacements of the server's text, sorted, none overlapping. */
  edits: TextEdit[];
  /** Headings it makes (`add`) and the server's headings it takes away (`remove`, their char). */
  outline?: { add: OutlineAdd[]; remove: number[] };
  /** The copies of words it brings in that the page does not hold (a fix's are its own word). */
  broughtIn: string[];
  /** True when it only takes text out: a block left out. */
  drop?: true;
  /** A restore: the index in the doc's `leftOut` of the block it puts back. */
  leftOut?: number;
  /** A change with no edit (a heading made or undone): the block it is about. */
  at?: { start: number; end: number };
  /**
   * After Edit the whole text: an accepted change that is part of the text now. Its edits put back
   * the same words, so its brought-in words stay marked; it cannot be undone.
   */
  kept?: true;
  state: "pending" | "accepted" | "undone";
}

type Doc = Pick<OcrReviewDoc, "text" | "blocks" | "outline" | "leftOut">;

/** A piece of a block's text: `src` is its offset in the server's text while it is unchanged. */
interface Seg {
  s: string;
  src?: number;
  by: Set<number>;
}

/** A block while the changes run, as in apply.ts, with its text in pieces. */
interface Live {
  id: string;
  kind: CarefulBlock["kind"];
  /** The ids of the page as sent that it sits in. */
  at: string[];
  /** The first and last of the page's blocks it holds the start and end of (null: none). */
  first: number | null;
  last: number | null;
  segs: Seg[];
  /** The changes that set its kind, or that made it. */
  kindBy: Set<number>;
  /** The change that made it (insert, restore, split). */
  madeBy?: number;
  dead?: true;
}

const LEVEL: Record<string, 0 | 1 | 2> = { title: 1, heading: 2 };

const textOf = (b: Live) => b.segs.map((g) => g.s).join("");

/** Cut the pieces at `at` of their joined text: the pieces before and after. */
function cut(segs: Seg[], at: number): [Seg[], Seg[]] {
  const head: Seg[] = [];
  const tail: Seg[] = [];
  let pos = 0;
  for (const g of segs) {
    const end = pos + g.s.length;
    if (end <= at) head.push(g);
    else if (pos >= at) tail.push(g);
    else {
      const k = at - pos;
      head.push({ s: g.s.slice(0, k), ...(g.src !== undefined ? { src: g.src } : {}), by: g.by });
      tail.push({
        s: g.s.slice(k),
        ...(g.src !== undefined ? { src: g.src + k } : {}),
        by: g.by,
      });
    }
    pos = end;
  }
  return [head, tail];
}

/**
 * Replace `[x, y)` of a block's text with `s`, written by change `c` and by every change it covers.
 * Only the words that differ are replaced, so the rest stays the server's text.
 */
function replace(b: Live, x0: number, y0: number, s0: string, c: number): void {
  const [p, q] = narrow(textOf(b).slice(x0, y0), s0);
  const x = x0 + p;
  const y = y0 - q;
  const s = s0.slice(p, s0.length - q);
  const [head, rest] = cut(b.segs, x);
  const [mid, tail] = cut(rest, y - x);
  const by = new Set([c]);
  for (const g of mid) for (const k of g.by) by.add(k);
  b.segs = [...head, { s, by }, ...tail];
}

/** The block leaves the text: its pieces become one empty piece by everything that wrote it. */
function kill(b: Live, c: number): void {
  const by = new Set([c]);
  for (const g of b.segs) for (const k of g.by) by.add(k);
  b.segs = [{ s: "", by }];
  b.dead = true;
}

/** True when `i` is a word boundary of `s` in the sense of whitespace. */
const edge = (s: string, i: number) =>
  i === 0 || i === s.length || /\s/.test(s[i - 1] ?? "") || /\s/.test(s[i] ?? "");

/**
 * The part of `old` → `now` that differs, widened to whole words: [prefix, suffix] lengths kept.
 */
function narrow(old: string, now: string): [number, number] {
  let p = 0;
  while (p < old.length && p < now.length && old[p] === now[p]) p++;
  while (p > 0 && !(edge(old, p) && edge(now, p))) p--;
  let q = 0;
  const max = Math.min(old.length, now.length) - p;
  while (q < max && old[old.length - 1 - q] === now[now.length - 1 - q]) q++;
  while (q > 0 && !(edge(old, old.length - q) && edge(now, now.length - q))) q--;
  return [p, q];
}

/** The words of a text as apply.ts counts them: punctuation stripped, lower case. */
export function wordKey(t: string): string {
  return t
    .replace(/^['"‘’“”.,:;!?()[\]«»…\-–—*·€]+/, "")
    .replace(/['"‘’“”.,:;!?()[\]«»…\-–—*·€]+$/, "")
    .toLowerCase();
}

/** Counts of the words still to mark, from a change's `broughtIn`. */
export function wordCounts(words: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

/**
 * Where in `text` the words of `left` are, each copy once, left to right (`left` is used up): the
 * word without the punctuation around it. These are the words a change brought in, marked.
 */
export function broughtSpans(
  text: string,
  left: Map<string, number>,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const m of text.matchAll(/\S+/g)) {
    const key = wordKey(m[0]);
    const n = left.get(key) ?? 0;
    if (!key || n === 0) continue;
    left.set(key, n - 1);
    const lead = m[0].length - m[0].replace(/^[^\p{L}\p{N}]+/u, "").length;
    const core = m[0].replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
    out.push({ start: m.index + lead, end: m.index + lead + core.length });
  }
  return out;
}

/** A run of marked words in a text: words the AI changed, or words it added. */
export interface MarkSpan {
  start: number;
  end: number;
  kind: "changed" | "added";
}

/** The word of `s` without the punctuation around it, as a span of `s` from `at`. */
const coreSpan = (s: string, at: number) => {
  const lead = s.length - s.replace(/^[^\p{L}\p{N}]+/u, "").length;
  const core = s.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
  return { start: at + lead, end: at + lead + core.length };
};

/** `spans` sorted, with neighbors of one kind that only spaces part made one. */
export function joinRuns<T extends { start: number; end: number; kind?: string }>(
  text: string,
  spans: readonly T[],
): T[] {
  const out: T[] = [];
  for (const sp of [...spans].sort((a, b) => a.start - b.start)) {
    const last = out.at(-1);
    if (last && last.kind === sp.kind && /^[ \t]+$/.test(text.slice(last.end, sp.start)))
      out[out.length - 1] = { ...last, end: sp.end };
    else out.push({ ...sp });
  }
  return out;
}

/**
 * Each word of `theirs` that differs from `ours` by position, without the punctuation around it:
 * between two words both texts share, the words of `theirs` stand for those of `ours` one for one
 * ("changed"), and those beyond ours are "added". A word that only differs in punctuation or case
 * is not one.
 */
function diffWords(ours: string, theirs: string): MarkSpan[] {
  const words = (t: string) => [...t.matchAll(/\S+/g)].map((m) => ({ s: m[0], at: m.index }));
  const a = words(ours);
  const b = words(theirs);
  const pair = alignWords(
    a.map((w) => w.s),
    b.map((w) => w.s),
  );
  const out: MarkSpan[] = [];
  let i = 0;
  let j = 0;
  const gap = (iEnd: number, jEnd: number) => {
    for (let k = j; k < jEnd; k++) {
      const w = b[k] as { s: string; at: number };
      const was = a[i + (k - j)];
      const kind = k - j < iEnd - i ? "changed" : "added";
      if (kind === "changed" && was && wordKey(was.s) === wordKey(w.s)) continue;
      const sp = coreSpan(w.s, w.at);
      if (sp.end > sp.start) out.push({ ...sp, kind });
    }
  };
  pair.forEach((to, k) => {
    if (to < 0) return;
    gap(k, to);
    i = k + 1;
    j = to + 1;
  });
  gap(a.length, b.length);
  return out;
}

/**
 * The words of `theirs` (the AI's reading) that differ from `ours` (our reading of the same
 * place), by position (`diffWords`), with runs of one kind joined.
 */
export function readingMarks(ours: string, theirs: string): MarkSpan[] {
  return joinRuns(theirs, diffWords(ours, theirs));
}

/**
 * Where in `now` (an edit's text) the words of `left` it brought in are, found by position against
 * `old` (the text it replaces): only words that differ from ours there, each copy once (`left` is
 * used up). So a copy of a word we read stays unmarked, and the AI's own copy gets the mark.
 */
export function broughtByPlace(
  old: string,
  now: string,
  left: Map<string, number>,
): { start: number; end: number }[] {
  const out: { start: number; end: number }[] = [];
  for (const sp of diffWords(old, now)) {
    const key = wordKey(now.slice(sp.start, sp.end));
    const n = left.get(key) ?? 0;
    if (!key || n === 0) continue;
    left.set(key, n - 1);
    out.push({ start: sp.start, end: sp.end });
  }
  return out;
}

/** The longest alignment, cell for cell, beyond which the middle of two texts is not aligned. */
const MAX_CELLS = 4_000_000;

/**
 * The words (runs of non-space) of `a` that stay unchanged in `b`: for each word of `a`, the index
 * of the same word in `b`, or -1 when it changed or went. The words both start and end with are
 * paired first, then the rest by their longest common run of words (LCS). A middle too large to
 * align stays unpaired.
 */
export function alignWords(a: readonly string[], b: readonly string[]): number[] {
  const out = a.map(() => -1);
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) out[p] = p++;
  let q = 0;
  while (q < a.length - p && q < b.length - p && a[a.length - 1 - q] === b[b.length - 1 - q]) {
    out[a.length - 1 - q] = b.length - 1 - q;
    q++;
  }
  const n = a.length - p - q;
  const m = b.length - p - q;
  if (n === 0 || m === 0 || (n + 1) * (m + 1) > MAX_CELLS) return out;
  // len[i][j]: the LCS of a[p+i..] and b[p+j..], row by row.
  const w = m + 1;
  const len = new Uint32Array((n + 1) * w);
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--)
      len[i * w + j] =
        a[p + i] === b[p + j]
          ? (len[(i + 1) * w + j + 1] as number) + 1
          : Math.max(len[(i + 1) * w + j] as number, len[i * w + j + 1] as number);
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[p + i] === b[p + j]) {
      out[p + i] = p + j;
      i++;
      j++;
    } else if ((len[(i + 1) * w + j] as number) >= (len[i * w + j + 1] as number)) i++;
    else j++;
  }
  return out;
}

const LABEL: Record<string, string> = {
  fix: "The AI fixed this word.",
  rewrite: "The AI rewrote this part.",
  merge: "The AI joined two paragraphs.",
  split: "The AI split a paragraph in two.",
  insert: "The AI added this paragraph.",
  restore: "The AI put back a block that was left out.",
  order: "The AI changed the order of the paragraphs.",
  mixed: "The AI changed this part.",
  reread: "The AI read the page again.",
};

/**
 * Replays one page's changes on its blocks. Returns null when the page's blocks do not fit the
 * text. `madeBy`: the change that put each block in; `ops`: the changes that ran.
 */
function replay(doc: Doc, page: number, changes: readonly CarefulChange[]) {
  const { text } = doc;
  const orig = (doc.blocks ?? []).filter((b) => b.page === page);
  if (orig.length === 0) return null;
  if (orig.some((b) => b.offset < 0 || text.slice(b.offset, b.offset + b.text.length) !== b.text))
    return null;
  const endOf = (k: number) =>
    (orig[k] as { offset: number; text: string }).offset + orig[k]!.text.length;
  const heads = new Map((doc.outline ?? []).map((o) => [o.char, o.level]));

  let blocks: Live[] = orig.map((b, k) => ({
    id: String(k + 1),
    kind: b.kind,
    at: [String(k + 1)],
    first: k,
    last: k,
    segs: [{ s: b.text, src: b.offset, by: new Set() }],
    kindBy: new Set(),
  }));
  const get = (id: string | undefined) => blocks.find((b) => b.id === id && !b.dead);
  const ran = new Set<number>();
  let whole: Set<number> | null = null;
  const restores = new Map<number, number>();

  for (const ch of changes) {
    const c = ch.i;
    const b = get(ch.block);
    switch (ch.op) {
      case "fix": {
        if (!b) continue;
        const t = textOf(b);
        if (ch.after === "" && ch.before === t) {
          kill(b, c);
          break;
        }
        const k = ch.before ? t.indexOf(ch.before) : -1;
        if (k < 0) continue;
        replace(b, k, k + ch.before.length, ch.after, c);
        if (!textOf(b).trim()) kill(b, c);
        break;
      }
      case "rewrite":
        if (!b) continue;
        if (!ch.after.trim()) kill(b, c);
        else replace(b, 0, textOf(b).length, ch.after, c);
        break;
      case "drop":
        if (!b) continue;
        kill(b, c);
        break;
      case "kind":
        if (!b || !ch.kind) continue;
        b.kind = ch.kind;
        b.kindBy.add(c);
        break;
      case "insert":
      case "restore": {
        if (!ch.block || !ch.after.trim() || get(ch.block)) continue;
        // After the last block that sits in the block it follows: inserts there go in their order.
        const after = ch.blocks[0];
        let index = 0;
        if (after !== undefined) {
          const k = blocks.findLastIndex((x) => !x.dead && x.at.at(-1) === after);
          if (k < 0) continue;
          index = k + 1;
        }
        blocks.splice(index, 0, {
          id: ch.block,
          kind: ch.kind ?? "para",
          at: [...ch.blocks],
          first: null,
          last: null,
          segs: [{ s: ch.after, by: new Set([c]) }],
          kindBy: new Set([c]),
          madeBy: c,
        });
        if (ch.op === "restore") {
          const d = Number(ch.block.slice(1));
          const all = doc.leftOut ?? [];
          const mine = all.map((x, k) => ({ x, k })).filter(({ x }) => x.page === page);
          const hit = mine[d - 1];
          if (hit) restores.set(c, hit.k);
        }
        break;
      }
      case "merge": {
        if (!b) continue;
        let pos = textOf(b).length;
        if (!ch.before.startsWith(textOf(b))) continue;
        const rest: Live[] = [];
        const allowed = new Set(ch.blocks);
        while (pos < ch.before.length) {
          if (ch.before[pos] !== "\n") break;
          pos++;
          const next = blocks.find(
            (x) =>
              !x.dead &&
              x !== b &&
              !rest.includes(x) &&
              x.at.every((a) => allowed.has(a)) &&
              ch.before.startsWith(textOf(x), pos) &&
              (pos + textOf(x).length === ch.before.length ||
                ch.before[pos + textOf(x).length] === "\n"),
          );
          if (!next) break;
          rest.push(next);
          pos += textOf(next).length;
        }
        if (pos !== ch.before.length || rest.length === 0) continue;
        for (const r of rest) b.segs = [...b.segs, { s: " ", by: new Set([c]) }, ...r.segs];
        b.last = rest.at(-1)?.last ?? null;
        b.at = [...new Set([...b.at, ...rest.flatMap((r) => r.at)])];
        blocks = blocks.filter((x) => !rest.includes(x));
        break;
      }
      case "split": {
        if (!b) continue;
        const t = textOf(b);
        const trimmed = t.trimEnd();
        let k = -1;
        for (let j = ch.after.indexOf("\n"); j >= 0; j = ch.after.indexOf("\n", j + 1)) {
          const head = ch.after.slice(0, j);
          const tail = ch.after.slice(j + 1);
          const at = trimmed.length - tail.length;
          if (tail && trimmed.endsWith(tail) && at > 0 && t.slice(0, at).trim() === head) {
            k = at;
            break;
          }
        }
        if (k < 0) continue;
        const [hs, ts] = cut(b.segs, k);
        const head: Live = { ...b, segs: hs };
        const tail: Live = {
          id: "",
          kind: b.kind,
          at: [...b.at],
          first: null,
          last: b.last,
          segs: ts,
          kindBy: new Set([...b.kindBy, c]),
          madeBy: c,
        };
        // Spaces at the cut go: the head's at its end, the tail's at its start.
        const hText = textOf(head);
        const hEnd = hText.trimEnd().length;
        if (hEnd < hText.length) replace(head, hEnd, hText.length, "", c);
        else head.segs.push({ s: "", by: new Set([c]) });
        const tText = textOf(tail);
        const tStart = tText.length - tText.trimStart().length;
        if (tStart > 0) replace(tail, 0, tStart, "", c);
        let id = `${b.id}b`;
        while (get(id)) id += "b";
        tail.id = id;
        b.segs = head.segs;
        blocks.splice(blocks.indexOf(b) + 1, 0, tail);
        break;
      }
      case "order": {
        const live = blocks.filter((x) => !x.dead);
        const named: Live[] = [];
        let pos = 0;
        while (pos <= ch.after.length) {
          const fits = live
            .filter((x) => !named.includes(x))
            .filter((x) => {
              const t = textOf(x);
              const end = pos + t.length;
              return (
                ch.after.startsWith(t, pos) && (end === ch.after.length || ch.after[end] === "\n")
              );
            })
            .sort((x, y) => textOf(y).length - textOf(x).length)[0];
          if (!fits) break;
          named.push(fits);
          pos += textOf(fits).length + 1;
        }
        if (named.length !== live.length) continue;
        blocks = [...named, ...blocks.filter((x) => !named.includes(x))];
        whole = new Set([...(whole ?? []), c]);
        break;
      }
      default:
        continue;
    }
    ran.add(c);
  }
  return { orig, endOf, heads, blocks, ran, whole, restores };
}

/** A union of change indices: each change points to the group it is in. */
function groups() {
  const up = new Map<number, number>();
  const find = (x: number): number => {
    let r = x;
    while ((up.get(r) ?? r) !== r) r = up.get(r) ?? r;
    up.set(x, r);
    return r;
  };
  const join = (xs: Iterable<number>) => {
    let first: number | null = null;
    for (const x of xs) {
      if (!up.has(x)) up.set(x, x);
      if (first === null) first = find(x);
      else up.set(find(x), first);
    }
  };
  return { find, join };
}

/**
 * The changes careful mode made to page `page`, as edits of the server's text in `doc`. A
 * `corrected` page gives its changes; a `reread` page gives the first pass's changes and one more
 * change, the AI provider's reading over the whole page, which waits for the learner's pick. An
 * `unchanged` page gives none.
 */
export function carefulEdits(doc: Doc, page: number, outcome: CarefulOutcome): ReviewChange[] {
  if (outcome.status === "unchanged") return [];
  const changes = outcome.status === "corrected" ? outcome.result.changes : outcome.changes;
  const out = fromChanges(doc, page, changes);
  if (outcome.status === "reread") {
    const orig = (doc.blocks ?? []).filter((b) => b.page === page);
    const first = orig[0];
    const last = orig.at(-1);
    if (!first || !last) return out;
    if (orig.some((b) => doc.text.slice(b.offset, b.offset + b.text.length) !== b.text)) return out;
    const start = first.offset;
    const end = last.offset + last.text.length;
    const add: OutlineAdd[] = [];
    let at = 0;
    for (const b of outcome.theirs) {
      const level = LEVEL[b.kind];
      if (level) add.push({ level, char: at, edit: 0 });
      at += b.text.length + 2;
    }
    out.push({
      id: `${page}:reread`,
      page,
      op: "reread",
      label: LABEL.reread as string,
      edits: [{ start, end, text: outcome.theirs.map((b) => b.text).join("\n\n") }],
      outline: {
        add,
        remove: (doc.outline ?? [])
          .filter((o) => o.char >= start && o.char < end)
          .map((o) => o.char),
      },
      broughtIn: [...outcome.theirsBroughtIn],
      state: "pending",
    });
  }
  return out;
}

function fromChanges(doc: Doc, page: number, changes: readonly CarefulChange[]): ReviewChange[] {
  const r = replay(doc, page, changes);
  if (!r) return [];
  const { orig, endOf, heads, blocks, ran, whole, restores } = r;
  const { text } = doc;
  const start = orig[0]!.offset;
  const end = endOf(orig.length - 1);

  // The page's text after the changes, as runs: unchanged server text (src) or written text.
  interface Run {
    s: string;
    src?: number;
    by: Set<number>;
    block?: Live;
  }
  const runs: Run[] = [];
  let prev: Live | null = null;
  for (const b of blocks) {
    if (!b.dead) {
      if (prev) {
        const next = b.first;
        if (prev.last !== null && next !== null && next === prev.last + 1) {
          const from = endOf(prev.last);
          runs.push({ s: text.slice(from, orig[next]!.offset), src: from, by: new Set() });
        } else runs.push({ s: "\n\n", by: new Set() });
      }
      prev = b;
    }
    b.segs.forEach((g, k) => runs.push({ ...g, ...(k === 0 && !b.dead ? { block: b } : {}) }));
  }

  // The runs as hunks of the server's text, each with the changes that wrote it.
  interface Hunk extends TextEdit {
    by: Set<number>;
    /** Blocks put in, and their offset in `text`. */
    made: { block: Live; at: number }[];
  }
  let hunks: Hunk[] = [];
  let cursor = start;
  let pend: Hunk = { start, end: start, text: "", by: new Set(), made: [] };
  let ordered = whole === null;
  for (const run of runs) {
    if (run.src !== undefined && run.s !== "") {
      if (run.src < cursor) ordered = false;
      if (run.src !== cursor || pend.text || pend.by.size)
        hunks.push({ ...pend, start: cursor, end: run.src });
      cursor = run.src + run.s.length;
      pend = { start: cursor, end: cursor, text: "", by: new Set(), made: [] };
    } else {
      if (run.block && run.block.first === null)
        pend.made.push({ block: run.block, at: pend.text.length });
      pend.text += run.s;
      for (const k of run.by) pend.by.add(k);
    }
  }
  if (cursor !== end || pend.text || pend.by.size) hunks.push({ ...pend, start: cursor, end });
  if (!ordered) {
    // Blocks moved: the page is one hunk, by every change that ran.
    const all = new Set(ran);
    // Every block counts as put in: the headings are made again from the blocks' kinds.
    const made = blocks
      .filter((b) => !b.dead)
      .reduce<{ list: { block: Live; at: number }[]; at: number }>(
        (acc, b) => {
          acc.list.push({ block: b, at: acc.at });
          acc.at += textOf(b).length + 2;
          return acc;
        },
        { list: [], at: 0 },
      ).list;
    const now = blocks
      .filter((b) => !b.dead)
      .map(textOf)
      .join("\n\n");
    hunks = [{ start, end, text: now, by: all, made }];
  }

  // Each hunk narrowed to the words that changed; hunks with no change go.
  const g = groups();
  const kept: Hunk[] = [];
  for (const h of hunks) {
    if (h.by.size === 0) continue;
    const old = text.slice(h.start, h.end);
    if (old === h.text) continue;
    const [p, q] = ordered ? narrow(old, h.text) : [0, 0];
    kept.push({
      start: h.start + p,
      end: h.end - q,
      text: h.text.slice(p, h.text.length - q),
      by: h.by,
      made: h.made.map((m) => ({ block: m.block, at: m.at - p })),
    });
    g.join(h.by);
  }

  // Headings: a block whose kind a change set, or that a change put in, against the server's.
  const outlines: {
    by: Set<number>;
    add?: OutlineAdd & { hunk?: Hunk };
    remove?: number;
    at?: TextEdit;
  }[] = [];
  if (!ordered) {
    const hunk = kept[0];
    for (const [char, was] of heads)
      if (hunk && was && char >= start && char < end) outlines.push({ by: hunk.by, remove: char });
  }
  for (const b of blocks) {
    if (b.dead || (b.kindBy.size === 0 && ordered)) continue;
    const level = LEVEL[b.kind] ?? 0;
    if (b.first === null || !ordered) {
      if (!level) continue;
      const hunk = kept.find((h) => h.made.some((m) => m.block === b));
      const made = hunk?.made.find((m) => m.block === b);
      if (!hunk || !made) continue;
      outlines.push({ by: hunk.by, add: { level, char: made.at, hunk } });
      continue;
    }
    const char = orig[b.first]!.offset;
    const was = heads.get(char) ?? 0;
    if (was === level) continue;
    g.join(b.kindBy);
    outlines.push({
      by: b.kindBy,
      ...(level ? { add: { level, char } } : {}),
      ...(was ? { remove: char } : {}),
      at: { start: char, end: endOf(b.last ?? b.first), text: "" },
    });
  }

  // The groups as changes, in the order of their first op.
  const byGroup = new Map<
    number,
    { members: Set<number>; hunks: Hunk[]; outlines: typeof outlines }
  >();
  const slot = (k: number) => {
    const root = g.find(k);
    let v = byGroup.get(root);
    if (!v) byGroup.set(root, (v = { members: new Set(), hunks: [], outlines: [] }));
    return v;
  };
  for (const h of kept) {
    const v = slot([...h.by][0] as number);
    v.hunks.push(h);
    for (const k of h.by) v.members.add(k);
  }
  for (const o of outlines) {
    const v = slot([...o.by][0] as number);
    v.outlines.push(o);
    for (const k of o.by) v.members.add(k);
  }
  const byI = new Map(changes.map((c) => [c.i, c]));
  const list = [...byGroup.values()].map((v) => {
    const members = [...v.members].sort((a, b) => a - b);
    const ops = members.map((k) => byI.get(k)).filter((c): c is CarefulChange => Boolean(c));
    const edits = v.hunks.sort((a, b) => a.start - b.start);
    // Only words taken out with nothing put in: a join or a split changes spaces only.
    const drop =
      edits.length > 0 &&
      edits.every((e) => !e.text.trim()) &&
      edits.some((e) => text.slice(e.start, e.end).trim());
    const kinds = new Set(ops.map((c) => c.op));
    const op: ReviewChange["op"] = kinds.size === 1 ? (ops[0]?.op ?? "mixed") : "mixed";
    const kind = ops.find((c) => c.op === "kind")?.kind;
    const label = drop
      ? "The AI left this out."
      : op === "kind"
        ? kind === "title" || kind === "heading"
          ? "The AI made this a heading."
          : "The AI made this heading plain text."
        : (LABEL[op] ?? (LABEL.mixed as string));
    const add = v.outlines.flatMap((o) =>
      o.add
        ? [
            o.add.hunk
              ? { level: o.add.level, char: o.add.char, edit: edits.indexOf(o.add.hunk) }
              : { level: o.add.level, char: o.add.char },
          ]
        : [],
    );
    const remove = v.outlines.flatMap((o) => (o.remove !== undefined ? [o.remove] : []));
    const restore = members.map((k) => restores.get(k)).find((k) => k !== undefined);
    const mark = edits.length === 0 ? v.outlines.find((o) => o.at)?.at : undefined;
    const change: ReviewChange = {
      id: `${page}:${members[0]}`,
      page,
      op,
      label,
      edits: edits.map(({ start, end, text }) => ({ start, end, text })),
      ...(add.length || remove.length ? { outline: { add, remove } } : {}),
      broughtIn: ops
        .filter((c) => c.op !== "fix")
        .flatMap((c) => c.broughtIn)
        .sort(),
      ...(drop ? { drop: true as const } : {}),
      ...(restore !== undefined ? { leftOut: restore } : {}),
      ...(mark ? { at: { start: mark.start, end: mark.end } } : {}),
      state: "pending",
    };
    return { first: members[0] ?? 0, change };
  });
  return list.sort((a, b) => a.first - b.first).map((x) => x.change);
}
