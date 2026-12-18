import { extractJson } from "../json.js";
import type { ChatMessage } from "../types.js";

export type CarefulKind = "title" | "heading" | "list" | "para";

/**
 * One block of the app's text. `id` is the index of the page's OcrBlock plus one, as a string
 * ("1" is OcrBlock 0), so "0" in a restore or insert `after` only ever means the start of the page.
 */
export interface CarefulBlock {
  id: string;
  kind: CarefulKind;
  text: string;
}

/** A block the app left out of the text, with the reason it gave. */
export interface CarefulLeftOut {
  reason: string;
  text: string;
}

/** One page as careful mode sends it: the app's blocks, what it left out, and the photo. */
export interface CarefulPage {
  n: number;
  blocks: CarefulBlock[];
  leftOut: CarefulLeftOut[];
  image: { mediaType: "image/jpeg" | "image/png" | "image/webp"; data: string };
}

/** The ten corrections of CORRECT_PROMPT. Left-out blocks are numbered from 1 (D1, D2, ...). */
export type Correction =
  | { op: "fix"; b: string; from: string; to: string }
  | { op: "kind"; b: string; kind: CarefulKind }
  | { op: "drop"; b: string }
  | { op: "restore"; d: number; after: string; text?: string }
  | { op: "merge"; b: string[] }
  | { op: "split"; b: string; before: string }
  | { op: "insert"; after: string; id: string; kind: CarefulKind; text: string }
  | { op: "rewrite"; b: string; text: string }
  | { op: "order"; ids: string[] }
  | { op: "reread"; markdown: string };

/** The user message for one page: the photo first, then the numbered blocks and the left-out ones. */
export function pageMessage(p: CarefulPage): ChatMessage {
  const lines = [`Page ${p.n}. The app's text, as numbered blocks:`];
  for (const b of p.blocks) lines.push(`[${b.id}] (${b.kind}) ${b.text}`);
  if (p.leftOut.length > 0) {
    lines.push("", "Left out:");
    p.leftOut.forEach((d, i) => lines.push(`D${i + 1} (${d.reason}) ${d.text}`));
  }
  return {
    role: "user",
    content: [
      { type: "image", mediaType: p.image.mediaType, data: p.image.data },
      { type: "text", text: lines.join("\n") },
    ],
  };
}

const KINDS: readonly string[] = ["title", "heading", "list", "para"];

const isStr = (v: unknown): v is string => typeof v === "string";
const isKind = (v: unknown): v is CarefulKind => isStr(v) && KINDS.includes(v);
const isStrs = (v: unknown): v is string[] => Array.isArray(v) && v.every(isStr);

/** A block id: models sometimes write it as a number, which is taken as its string. */
const idOf = (v: unknown): unknown => (typeof v === "number" && Number.isFinite(v) ? String(v) : v);

/** One reply item as a Correction with only its own fields, or null when it is not one. */
function correction(v: unknown): Correction | null {
  if (!v || typeof v !== "object" || Array.isArray(v)) return null;
  const o = { ...(v as Record<string, unknown>) };
  for (const k of ["b", "after", "id"]) o[k] = Array.isArray(o[k]) ? o[k].map(idOf) : idOf(o[k]);
  if (Array.isArray(o.ids)) o.ids = o.ids.map(idOf);
  switch (o.op) {
    case "fix":
      return isStr(o.b) && isStr(o.from) && isStr(o.to)
        ? { op: "fix", b: o.b, from: o.from, to: o.to }
        : null;
    case "kind":
      return isStr(o.b) && isKind(o.kind) ? { op: "kind", b: o.b, kind: o.kind } : null;
    case "drop":
      return isStr(o.b) ? { op: "drop", b: o.b } : null;
    case "restore":
      if (!Number.isInteger(o.d) || (o.d as number) < 1 || !isStr(o.after)) return null;
      if (o.text !== undefined && !isStr(o.text)) return null;
      return isStr(o.text)
        ? { op: "restore", d: o.d as number, after: o.after, text: o.text }
        : { op: "restore", d: o.d as number, after: o.after };
    case "merge":
      return isStrs(o.b) ? { op: "merge", b: o.b } : null;
    case "split":
      return isStr(o.b) && isStr(o.before) ? { op: "split", b: o.b, before: o.before } : null;
    case "insert":
      return isStr(o.after) && isStr(o.id) && isKind(o.kind) && isStr(o.text)
        ? { op: "insert", after: o.after, id: o.id, kind: o.kind, text: o.text }
        : null;
    case "rewrite":
      return isStr(o.b) && isStr(o.text) ? { op: "rewrite", b: o.b, text: o.text } : null;
    case "order":
      return isStrs(o.ids) ? { op: "order", ids: o.ids } : null;
    case "reread":
      return isStr(o.markdown) ? { op: "reread", markdown: o.markdown } : null;
    default:
      return null;
  }
}

/**
 * The corrections of a reply to CORRECT_PROMPT: a JSON object, bare or in a code fence, with a
 * `corrections` array. Null when the reply is not that, or when any item has an unknown op or
 * lacks a field its op needs.
 */
export function parseCorrections(text: string): Correction[] | null {
  const list = extractJson(text)?.corrections;
  if (!Array.isArray(list)) return null;
  const out: Correction[] = [];
  for (const v of list) {
    const c = correction(v);
    if (!c) return null;
    out.push(c);
  }
  return out;
}

/**
 * The blocks of a Markdown page (a `reread` answer, or READ_PROMPT's): "# " title, "## " and
 * deeper headings, "- " list items, "> " stripped, every other line a paragraph. Ids are x0, x1, ...
 * Port of apply_fix.py's md_blocks: each non-empty line is its own block. A code fence around the
 * whole answer is dropped.
 */
export function markdownBlocks(md: string): CarefulBlock[] {
  const out: CarefulBlock[] = [];
  const body = md
    .replace(/\r\n?/g, "\n")
    .trim()
    .replace(/^```[\w-]*\n/, "")
    .replace(/\n```$/, "");
  for (const raw of body.split(/\n\s*\n/)) {
    for (const ln of raw.trim().split("\n")) {
      if (!ln.trim()) continue;
      const h = /^\s*(#{1,6})\s+(.*)/.exec(ln);
      const li = /^\s*[-*•]\s+(.*)/.exec(ln);
      let kind: CarefulKind;
      let text: string;
      if (h) {
        kind = h[1]?.length === 1 ? "title" : "heading";
        text = h[2] ?? "";
      } else if (li) {
        kind = "list";
        text = li[1] ?? "";
      } else {
        kind = "para";
        text = ln.replace(/^\s*>\s?/, "");
      }
      out.push({ id: `x${out.length}`, kind, text: text.trim() });
    }
  }
  return out;
}
