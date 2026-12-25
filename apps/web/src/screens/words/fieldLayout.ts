/** Where the squares of the picture of the 5,000 words stand: rows by level, one square a word. */
import { starterBand, starterLevelOfRank } from "@app/anki";

export interface Band {
  /** "A1" */
  name: string;
  /** Its first square, and how many it has. */
  from: number;
  count: number;
}

export interface FieldLayout {
  /** The side of a square with the space after it, in px. */
  cell: number;
  cols: number;
  bands: readonly (Band & { top: number })[];
  height: number;
}

/** Smaller ones can't be pointed at. The page scrolls then. */
const LEAST = 8;
/** The squares in a row of a wide and high page, as in the mock. */
const FEWEST_COLS = 50;
/** Between two levels. */
const BETWEEN = 8;

export function bandsOf(field: readonly { rank: number }[]): Band[] {
  const out: Band[] = [];
  field.forEach(({ rank }, i) => {
    const name = starterBand(starterLevelOfRank(rank));
    const last = out.at(-1);
    if (last?.name === name) last.count++;
    else out.push({ name, from: i, count: 1 });
  });
  return out;
}

export function layField(
  bands: readonly Band[],
  { width, height, dpr }: { width: number; height: number; dpr: number },
): FieldLayout {
  // Whole points of the screen, so that all squares are equal and sharp.
  const cellOf = (cols: number) => Math.floor((width / cols) * dpr + 1e-6) / dpr;
  const highOf = (cols: number) =>
    bands.reduce((sum, b) => sum + Math.ceil(b.count / cols), 0) * cellOf(cols) +
    BETWEEN * Math.max(0, bands.length - 1);
  let cols = FEWEST_COLS;
  while (cols > 1 && cellOf(cols) < LEAST) cols--;
  while (highOf(cols) > height && cellOf(cols + 1) >= LEAST) cols++;
  const cell = cellOf(cols);
  let top = 0;
  const placed = bands.map((b) => {
    const at = { ...b, top };
    top += Math.ceil(b.count / cols) * cell + BETWEEN;
    return at;
  });
  return { cell, cols, bands: placed, height: Math.max(0, top - BETWEEN) };
}

const bandAt = (f: FieldLayout, i: number) => f.bands.findLast((b) => b.from <= i)!;

export function placeOf(f: FieldLayout, i: number): { x: number; y: number } {
  const b = bandAt(f, i);
  const n = i - b.from;
  return { x: (n % f.cols) * f.cell, y: b.top + Math.floor(n / f.cols) * f.cell };
}

/** The square at a point of the picture, or -1. */
export function squareAt(f: FieldLayout, x: number, y: number): number {
  const b = f.bands.findLast((b) => b.top <= y);
  const col = Math.floor(x / f.cell);
  if (!b || col < 0 || col >= f.cols) return -1;
  const n = Math.floor((y - b.top) / f.cell) * f.cols + col;
  return n < b.count ? b.from + n : -1;
}

/** Where a key leads from a square; null for a key that the picture does not have. */
export function moveIn(f: FieldLayout, i: number, key: string, ctrl: boolean): number | null {
  const b = bandAt(f, i);
  const at = f.bands.indexOf(b);
  const last = f.bands.at(-1)!;
  const end = last.from + last.count - 1;
  const n = i - b.from;
  const col = n % f.cols;
  const row = n - col;
  const endOf = (b: Band) => b.from + b.count - 1;
  switch (key) {
    case "ArrowRight":
      return Math.min(end, i + 1);
    case "ArrowLeft":
      return Math.max(0, i - 1);
    case "ArrowDown": {
      if (row + f.cols < b.count) return Math.min(endOf(b), i + f.cols);
      const next = f.bands[at + 1];
      return next ? Math.min(endOf(next), next.from + col) : i;
    }
    case "ArrowUp": {
      if (row) return i - f.cols;
      const over = f.bands[at - 1];
      if (!over) return i;
      return Math.min(endOf(over), endOf(over) - ((over.count - 1) % f.cols) + col);
    }
    case "Home":
      return ctrl ? 0 : b.from + row;
    case "End":
      return ctrl ? end : Math.min(endOf(b), b.from + row + f.cols - 1);
    case "PageDown":
      return f.bands[at + 1]?.from ?? end;
    case "PageUp":
      return n ? b.from : (f.bands[at - 1]?.from ?? 0);
    default:
      return null;
  }
}
