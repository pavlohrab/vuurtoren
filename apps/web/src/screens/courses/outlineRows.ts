/** The rows of the outline editor: which field is wrong, where a new unit goes, and the draft. */
import { validateOutline } from "@app/core";
import type { OutlineRow } from "../../services/courseTypes.js";

/** A row as the page holds it. The id stays with it while others are merged, split or removed. */
export interface EditRow extends OutlineRow {
  id: number;
}

let last = 0;
/** Rows with an id each: one that has its id keeps it. */
export const withIds = (rows: readonly (OutlineRow & { id?: number })[]): EditRow[] =>
  rows.map((r) => ({ ...r, id: r.id ?? ++last }));

export const withoutIds = (rows: readonly EditRow[]): OutlineRow[] =>
  rows.map(({ title, pages, kind }) => ({ title, pages, kind }));

/** What stops the outline from being saved, and the field it stands at. */
export interface OutlineProblem {
  message: string;
  /** The row's index, or -1 when there is no unit. */
  row: number;
  /** 0: the first page, 1: the last page. */
  end: 0 | 1;
}

export function outlineProblem(rows: readonly OutlineRow[], pages: number): OutlineProblem | null {
  const message = validateOutline(rows, pages);
  if (message === null) return null;
  const row = rows.findIndex((r) => validateOutline([r], pages) !== null);
  const wrong = rows[row];
  if (wrong) {
    const from = wrong.pages[0];
    return { message, row, end: Number.isInteger(from) && from >= 1 ? 1 : 0 };
  }
  // Two units share a page: the line stands at the end of the one that comes first.
  const order = rows.map((r, i) => ({ i, r })).sort((a, b) => a.r.pages[0] - b.r.pages[0]);
  const k = order.findIndex((o, j) => o.r.pages[1] >= (order[j + 1]?.r.pages[0] ?? Infinity));
  return { message, row: order[k]?.i ?? -1, end: 1 };
}

/**
 * The outline with one more unit, in the order of the book: after the last unit, or in the last
 * run of pages that no unit has. `at` is its index.
 */
export function addUnit(
  rows: readonly EditRow[],
  pageCount: number,
): { rows: EditRow[]; at: number } {
  const title = `Unit ${rows.length + 1}`;
  const end = Math.max(0, ...rows.map((r) => r.pages[1]));
  let pages: [number, number] = [end + 1, end + 10];
  if (pageCount > 0 && end < pageCount) pages = [end + 1, Math.min(end + 10, pageCount)];
  else if (pageCount > 0) {
    const free = (n: number) => !rows.some((r) => n >= r.pages[0] && n <= r.pages[1]);
    let to = pageCount;
    while (to > 0 && !free(to)) to--;
    let from = to;
    while (from > 1 && free(from - 1)) from--;
    if (to > 0) pages = [from, to];
  }
  const before = rows.findIndex((r) => r.pages[0] > pages[0]);
  const at = before < 0 ? rows.length : before;
  const out: (OutlineRow & { id?: number })[] = [...rows];
  out.splice(at, 0, { title, pages, kind: "theme" });
  return { rows: withIds(out), at };
}

const key = (courseId: string) => `vuurtoren.outlineDraft.${courseId}`;
/** The outline as it is stored: a title without its spaces, an empty one with its number. */
const stored = (rows: readonly OutlineRow[]) =>
  JSON.stringify(rows.map((r, i) => [r.title.trim() || `Unit ${i + 1}`, r.pages, r.kind]));

/** Keep what is typed while the app is open; null once it is saved. */
export function keepDraft(
  courseId: string,
  base: readonly OutlineRow[],
  rows: readonly EditRow[] | null,
): void {
  try {
    if (rows === null) sessionStorage.removeItem(key(courseId));
    else
      sessionStorage.setItem(
        key(courseId),
        JSON.stringify({ base: stored(base), rows: withoutIds(rows) }),
      );
  } catch {
    // storage blocked: the draft lasts as long as the page
  }
}

/** What was typed and not saved, if the outline is still the one it was typed over. */
export function draftOf(courseId: string, base: readonly OutlineRow[]): OutlineRow[] | null {
  try {
    const raw = sessionStorage.getItem(key(courseId));
    if (!raw) return null;
    const draft = JSON.parse(raw) as { base: string; rows: OutlineRow[] };
    const at = stored(base);
    // A change that was typed and taken back again is none.
    return draft.base === at && stored(draft.rows) !== at ? draft.rows : null;
  } catch {
    // storage blocked or an unreadable draft: the stored outline
    return null;
  }
}
