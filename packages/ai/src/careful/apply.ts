import type { CarefulBlock, CarefulKind, CarefulLeftOut, CarefulPage, Correction } from "./page.js";

/**
 * One applied correction, for the check screen. `i` is the op's index in the reply. `block` is the
 * block the op names (the new block's id for `insert` and `restore`). `before` and `after` are the
 * affected text: the `from` and `to` of a fix, the block's text otherwise, several blocks joined
 * by "\n". `blocks` are the ids of the page as sent that the change sits in, in page order, so the
 * change can be placed in the server's text after merges, splits and inserts: a new block sits at
 * the end of the block it follows, and at the start of the page when that list is empty. `kind`
 * is the block's kind after a `kind`, `insert` or `restore`. `broughtIn` are the copies of words
 * this change adds beyond what the page's blocks and left-out blocks hold together.
 */
export interface CarefulChange {
  i: number;
  op: Correction["op"];
  block?: string;
  blocks: string[];
  kind?: CarefulKind;
  before: string;
  after: string;
  broughtIn: string[];
}

export type CarefulLeftOutResult = CarefulLeftOut & { by?: "model" };

export interface CarefulResult {
  blocks: CarefulBlock[];
  leftOut: CarefulLeftOutResult[];
  changes: CarefulChange[];
  refused: Correction[];
  broughtIn: string[];
  reread?: string;
}

/** The share of the page's words a reply may lose; above it the ops that lose words are refused. */
const MAX_LOSS = 0.3;
/** A page with fewer words than this is read again whole. */
const POOR_WORDS = 20;
/** A page with at least this many flags per word is read again whole. */
const POOR_FLAGS = 0.2;

const STRIP = "'\"‘’“”.,:;!?()[]«»…-–—*·€";
const WORD = /[\p{L}\p{N}_]/u;

/** The words of a text, as apply_fix.toks: split on spaces, punctuation stripped, lower case. */
function toks(s: string): string[] {
  const out: string[] = [];
  for (const t of s.split(/\s+/)) {
    if (!WORD.test(t)) continue;
    let a = 0;
    let b = t.length;
    while (a < b && STRIP.includes(t[a] as string)) a++;
    while (b > a && STRIP.includes(t[b - 1] as string)) b--;
    out.push(t.slice(a, b).toLowerCase());
  }
  return out;
}

function count(words: string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

/** The words of `after` left over once `before` is taken away, with multiplicity, sorted. */
function minus(after: string[], before: Map<string, number>): string[] {
  const left = new Map(before);
  const out: string[] = [];
  for (const w of after) {
    const n = left.get(w) ?? 0;
    if (n > 0) left.set(w, n - 1);
    else out.push(w);
  }
  return out.sort();
}

type OneBlock = Extract<Correction, { op: "fix" | "kind" | "drop" | "rewrite" | "split" }>;

/** A block while the ops run: `at` are the ids of the page as sent that it sits in. */
interface Live extends CarefulBlock {
  at: string[];
}

/**
 * Applies a reply's corrections to the page, in order. Port of apply_fix.py with its guards: a
 * fix needs its `from` in the block as it stands; an op naming a block or left-out block that is
 * not there is refused; an insert may not take an id of the page as sent, nor a number; an order
 * must name every block on the page. When the result keeps fewer than 70% of the words of the
 * page's blocks (the overlap of the two word lists, so restored left-out text and words brought in
 * count for nothing), every op that leaves fewer words than it found is refused: drops, and
 * rewrites and fixes that empty or shrink. If the page is still below 70% then, the whole reply is
 * refused. A `reread` stops and hands back its Markdown; a reply with one is not guarded, since
 * the page as sent is what stands next to the second reading.
 */
export function applyCorrections(p: CarefulPage, ops: Correction[]): CarefulResult {
  const first = run(p, ops, true);
  if (first.reread !== undefined || !short(p, first)) return first;
  const second = run(p, ops, false);
  if (!short(p, second)) return second;
  return {
    blocks: p.blocks.map((b) => ({ ...b })),
    leftOut: [...p.leftOut],
    changes: [],
    refused: [...ops],
    broughtIn: [],
  };
}

/** True when a result keeps less than 70% of the words of the page's blocks, copy for copy. */
function short(p: CarefulPage, result: CarefulResult): boolean {
  const page = p.blocks.flatMap((b) => toks(b.text));
  const lost = minus(page, count(result.blocks.flatMap((b) => toks(b.text)))).length;
  return page.length - lost < (1 - MAX_LOSS) * page.length;
}

/** The copies of words in `blocks` beyond what the page's blocks and left-out blocks hold. */
export function broughtInWords(p: CarefulPage, blocks: CarefulBlock[]): string[] {
  return minus(
    blocks.flatMap((b) => toks(b.text)),
    count([...p.blocks, ...p.leftOut].flatMap((b) => toks(b.text))),
  );
}

/** True when the page should be read again whole: too few words, or too many flags per word. */
export function isPoorPage(p: CarefulPage, flags: number): boolean {
  const words = p.blocks.reduce((n, b) => n + toks(b.text).length, 0);
  return words < POOR_WORDS || flags / words >= POOR_FLAGS;
}

function run(p: CarefulPage, ops: Correction[], allowLoss: boolean): CarefulResult {
  const pos = new Map(p.blocks.map((b, i) => [b.id, i]));
  const inPage = (ids: string[]): string[] =>
    [...new Set(ids)].sort((a, b) => (pos.get(a) ?? 0) - (pos.get(b) ?? 0));

  let blocks: Live[] = p.blocks.map((b) => ({ ...b, at: [b.id] }));
  const leftOut: CarefulLeftOutResult[] = [...p.leftOut];
  const restored = new Set<number>();
  const pool = count([...p.blocks, ...p.leftOut].flatMap((b) => toks(b.text)));
  /** The copies of words the blocks hold beyond the pool, as counts. */
  const excess = (): Map<string, number> => {
    const m = count(blocks.flatMap((b) => toks(b.text)));
    for (const [w, n] of pool) m.set(w, (m.get(w) ?? 0) - n);
    return m;
  };
  let prior = new Map<string, number>();
  const restoreIds = new Set(p.leftOut.map((_, k) => `d${k + 1}`));
  const changes: CarefulChange[] = [];
  const refused: Correction[] = [];
  let reread: string | undefined;

  const get = (id: string): Live | undefined => blocks.find((b) => b.id === id);
  const change = (c: Omit<CarefulChange, "broughtIn">): void => {
    const fresh: string[] = [];
    for (const [w, n] of excess()) {
      const added = n - Math.max(0, prior.get(w) ?? 0);
      for (let k = 0; k < added; k++) fresh.push(w);
    }
    changes.push({ ...c, broughtIn: fresh.sort() });
  };
  /** Where a new block goes after `after`, with its `at`; null when that block is not there. */
  const anchor = (after: string): { index: number; at: string[] } | null => {
    if (after === "0") return { index: 0, at: [] };
    const index = blocks.findIndex((b) => b.id === after);
    if (index < 0) return null;
    const last = blocks[index]?.at.at(-1);
    return { index: index + 1, at: last === undefined ? [] : [last] };
  };

  ops.forEach((op, i) => {
    if (reread !== undefined) return;
    prior = excess();
    switch (op.op) {
      case "reread":
        reread = op.markdown;
        return;
      case "restore": {
        const d = leftOut[op.d - 1];
        const at = anchor(op.after);
        const id = `d${op.d}`;
        const text = op.text || (d?.text ?? "");
        if (op.d > p.leftOut.length || !d || restored.has(op.d) || !at || get(id) || !text.trim())
          return void refused.push(op);
        restored.add(op.d);
        blocks.splice(at.index, 0, { id, kind: "para", text, at: at.at });
        return change({
          i,
          op: op.op,
          block: id,
          blocks: at.at,
          kind: "para",
          before: "",
          after: text,
        });
      }
      case "insert": {
        const at = anchor(op.after);
        const id = op.id.trim();
        const taken = /^\d+$/.test(id) || !id || restoreIds.has(id) || pos.has(id) || get(id);
        if (!at || taken || !op.text.trim()) return void refused.push(op);
        blocks.splice(at.index, 0, { id, kind: op.kind, text: op.text, at: at.at });
        return change({
          i,
          op: op.op,
          block: id,
          blocks: at.at,
          kind: op.kind,
          before: "",
          after: op.text,
        });
      }
      case "order": {
        const named = op.ids.map(get);
        const full = op.ids.length === blocks.length && new Set(op.ids).size === op.ids.length;
        if (op.ids.length === 0 || !full || named.some((b) => !b)) return void refused.push(op);
        const moved = named as Live[];
        const before = blocks.filter((b) => op.ids.includes(b.id));
        blocks = [...moved, ...blocks.filter((b) => !op.ids.includes(b.id))];
        return change({
          i,
          op: op.op,
          blocks: inPage(moved.flatMap((b) => b.at)),
          before: before.map((b) => b.text).join("\n"),
          after: moved.map((b) => b.text).join("\n"),
        });
      }
      case "merge": {
        const parts = op.b.map(get);
        if (op.b.length < 2 || new Set(op.b).size !== op.b.length || parts.some((b) => !b))
          return void refused.push(op);
        const [head, ...rest] = parts as Live[];
        if (!head) return void refused.push(op);
        const before = [head, ...rest].map((b) => b.text).join("\n");
        head.text = [head, ...rest].map((b) => b.text).join(" ");
        head.at = inPage([head, ...rest].flatMap((b) => b.at));
        blocks = blocks.filter((b) => !rest.includes(b));
        return change({ i, op: op.op, block: head.id, blocks: head.at, before, after: head.text });
      }
      case "fix":
      case "kind":
      case "drop":
      case "rewrite":
      case "split":
        return one(op, i);
    }
  });

  /** An op on one block of the page as it stands. */
  function one(op: OneBlock, i: number): void {
    const b = get(op.b);
    if (!b) return void refused.push(op);
    const base = { i, op: op.op, block: b.id, blocks: inPage(b.at) };
    /** True when the op may not leave fewer words than it found: the page lost too many. */
    const guarded = (before: string, after: string): boolean =>
      !allowLoss && toks(after).length < toks(before).length;
    /** The block leaves the text, as a drop, and is kept in leftOut. */
    const remove = (): void => {
      if (!allowLoss) return void refused.push(op);
      leftOut.push({ reason: "model", text: b.text, by: "model" });
      blocks = blocks.filter((x) => x !== b);
      return change({ ...base, before: b.text, after: "" });
    };
    switch (op.op) {
      case "fix": {
        if (op.from === "" || !b.text.includes(op.from) || guarded(op.from, op.to))
          return void refused.push(op);
        const text = b.text.replace(op.from, () => op.to);
        if (!text.trim()) return remove();
        b.text = text;
        return change({ ...base, before: op.from, after: op.to });
      }
      case "kind": {
        b.kind = op.kind;
        return change({ ...base, kind: op.kind, before: b.text, after: b.text });
      }
      case "drop":
        return remove();
      case "rewrite": {
        if (!op.text.trim()) return remove();
        if (guarded(b.text, op.text)) return void refused.push(op);
        const before = b.text;
        b.text = op.text;
        return change({ ...base, before, after: op.text });
      }
      case "split": {
        const k = b.text.indexOf(op.before);
        const head = b.text.slice(0, k).trim();
        const tail = b.text.slice(k).trim();
        if (op.before === "" || k <= 0 || !head || !tail) return void refused.push(op);
        let id = `${b.id}b`;
        while (get(id)) id += "b";
        const before = b.text;
        b.text = head;
        blocks.splice(blocks.indexOf(b) + 1, 0, { id, kind: b.kind, text: tail, at: [...b.at] });
        return change({ ...base, before, after: `${b.text}\n${tail}` });
      }
    }
  }

  const kept = blocks.filter((b) => b.text.trim() !== "");
  const result: CarefulResult = {
    blocks: kept.map(({ id, kind, text }) => ({ id, kind, text })),
    leftOut: leftOut.filter((_, k) => !restored.has(k + 1)),
    changes,
    refused,
    broughtIn: broughtInWords(p, kept),
  };
  if (reread !== undefined) result.reread = reread;
  return result;
}
