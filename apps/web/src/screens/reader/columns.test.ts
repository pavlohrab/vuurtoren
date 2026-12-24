import { describe, expect, it } from "vitest";
import { readerColumns, roomForBoth } from "./columns.js";

/** The page (the text with its columns) beside the app's sidebar: 232 px, icons under 1200. */
const page = (window: number) => window - (window < 1200 ? 56 : 232);
const at = (window: number, open: { contents?: boolean; card?: boolean }, cardWidth = 340) =>
  readerColumns({
    window,
    page: page(window),
    contents: open.contents ?? false,
    card: open.card ?? false,
    cardWidth,
  });

describe("readerColumns", () => {
  // window, the learner's width, what both columns get.
  it.each([
    [1920, 400, 330, 400],
    [1440, 340, 330, 340],
    [1440, 300, 330, 300],
    [1440, 480, 330, 480],
    [1439, 480, 280, 340],
    [1280, 340, 280, 340],
    [1280, 300, 280, 340],
    [1280, 640, 280, 340],
    [1024, 340, 280, 340],
    [900, 340, 280, 340],
  ])("%i px, a card of %i px: Contents %i and the card %i", (window, own, contents, card) => {
    expect(at(window, { contents: true, card: true }, own)).toMatchObject({ contents, card });
  });

  it.each([1440, 1280, 1024, 900])("%i px, one column: as wide as it is alone", (window) => {
    expect(at(window, { contents: true }, 480)).toMatchObject({ contents: 330, card: 0 });
    expect(at(window, { card: true }, 480)).toMatchObject({ contents: 0, card: 480 });
    expect(at(window, {})).toMatchObject({ contents: 0, card: 0 });
  });

  it("a card pulled very wide leaves the text a page of 300 px and its margins", () => {
    const c = at(1440, { contents: true, card: true }, 640);
    expect(page(1440) - c.contents - c.card).toBe(364);
    expect(c.cardMax).toBe(c.card);
  });

  it("under 1440 px the card is not pulled while both stand open", () => {
    expect(at(1439, { contents: true, card: true }).cardMax).toBe(0);
    expect(at(1439, { card: true }).cardMax).toBe(Infinity);
  });

  it("from 900 px both can stand open", () => {
    expect([1440, 900, 899, 700].map(roomForBoth)).toEqual([true, true, false, false]);
  });
});
