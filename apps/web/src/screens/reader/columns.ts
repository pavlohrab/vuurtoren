/**
 * The columns of the reader on a computer: Contents on the left, the text, the word card on the
 * right. The book itself decides if it is a spread (BookPages, `aside`).
 */
import { fitsSpread } from "./bookMath.js";

const CONTENTS_W = 330;
/** Both columns open in a window under 1440 px. */
const NARROW = { contents: 280, card: 340 } as const;
/** What a wide card leaves the text beside Contents: a page of 300 px and its margins. */
const TEXT_MIN = 300 + 2 * 32;

/** What the text keeps at least while both columns stand open. */
const TEXT_LEAST = 340;

/**
 * Contents and the word card can stand open together. `page` is the room for the text and both
 * columns, so the sidebar counts; 0 is a page that was not measured yet.
 */
export const roomForBoth = (page: number) =>
  page === 0 || page >= NARROW.contents + NARROW.card + TEXT_LEAST;

/** The columns' widths in px (0 when closed). `page` is the room for the text and both columns. */
export function readerColumns(p: {
  window: number;
  page: number;
  contents: boolean;
  card: boolean;
  /** The width the learner gave the card. */
  cardWidth: number;
}): {
  contents: 0 | 280 | 330;
  card: number;
  /** The widest the card can be pulled; 0 when its width is fixed. */
  cardMax: number;
} {
  if (!p.contents || !p.card || !roomForBoth(p.page))
    return {
      contents: p.contents ? CONTENTS_W : 0,
      card: p.card ? p.cardWidth : 0,
      cardMax: Infinity,
    };
  if (p.window < 1440) return { ...NARROW, cardMax: 0 };
  const room = Math.max(NARROW.card, p.page - CONTENTS_W - TEXT_MIN);
  return { contents: CONTENTS_W, card: Math.min(p.cardWidth, room), cardMax: room };
}

/** The fold between a spread's two pages and the margin at its sides on a computer (BookPages). */
export const SPREAD = { fold: 72, margin: 32 } as const;
/** Beside the word card a spread's page holds at least this many ems of text. */
const LINE_BESIDE_CARD = 16;

/**
 * The px that Book adds to its own width when it decides on two pages: a column that opens beside
 * it leaves the two pages, narrower. The card counts while a line on each page stays long enough
 * at the text size `fontPx`.
 */
export function bookAside(p: {
  page: number;
  contents: number;
  card: number;
  fontPx: number;
}): number {
  const text = p.page - p.contents - p.card;
  const lines = fitsSpread(text, LINE_BESIDE_CARD * p.fontPx, SPREAD.fold, SPREAD.margin);
  return p.contents + (lines ? p.card : 0);
}
