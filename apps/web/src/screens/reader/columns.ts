/**
 * The columns of the reader on a computer: Contents on the left, the text, the word card on the
 * right. The book itself decides if it is a spread (BookPages, `aside`).
 */
const CONTENTS_W = 330;
/** Both columns open in a window under 1440 px. */
const NARROW = { contents: 280, card: 340 } as const;
/** What a wide card leaves the text beside Contents: a page of 300 px and its margins. */
const TEXT_MIN = 300 + 2 * 32;

/** Contents and the word card can stand open together. In a narrower window the card is a sheet. */
export const roomForBoth = (window: number) => window >= 900;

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
  if (!p.contents || !p.card || !roomForBoth(p.window))
    return {
      contents: p.contents ? CONTENTS_W : 0,
      card: p.card ? p.cardWidth : 0,
      cardMax: Infinity,
    };
  if (p.window < 1440) return { ...NARROW, cardMax: 0 };
  const room = Math.max(NARROW.card, p.page - CONTENTS_W - TEXT_MIN);
  return { contents: CONTENTS_W, card: Math.min(p.cardWidth, room), cardMax: room };
}
