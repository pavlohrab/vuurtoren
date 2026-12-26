/** The page and the lesson under the word card's sheet: where they stand while it is open and after. */
import { fireEvent, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createMockServices } from "../services/mock.js";
import { open, word } from "../screens/wordcard/wordCardTestKit.js";
import { revealAboveSheet, standBack } from "./revealAboveSheet.js";
import { layout } from "./testLayout.js";

const rect = (top: number, bottom: number) => () => ({ top, bottom }) as DOMRect;
/** A box that can scroll, which jsdom's cannot. */
function scrolls(el: HTMLElement, at = 100) {
  let top = at;
  Object.defineProperty(el, "scrollTop", {
    configurable: true,
    get: () => top,
    set: (v: number) => void (top = v),
  });
  el.scrollBy = vi.fn((o?: ScrollToOptions | number) => {
    top += (o as ScrollToOptions).top!;
  }) as HTMLElement["scrollBy"];
  return el;
}
const frame = () => new Promise((r) => requestAnimationFrame(r));

beforeEach(() => layout("phone"));
afterEach(() => {
  standBack();
  vi.unstubAllGlobals();
});

/** A page or a lesson with a word `low` px down, and the card open as a sheet. */
function screen(html: string, low = 700) {
  document.body.innerHTML = `${html}<div class="k-sheet" data-live="page" data-state="open"></div>`;
  const box = scrolls(document.querySelector<HTMLElement>("[data-box]")!);
  const target = document.querySelector<HTMLElement>("b")!;
  target.getBoundingClientRect = rect(low - 20, low);
  return { box, target };
}
const PAGE = `<main id="content" data-box><p><b>gracht</b></p></main>`;
/** The panel after an answer stands beside the part that scrolls, not in it. */
const LESSON = `<section class="k-lesson"><div class="k-lesson-scroll" data-box>
  <p class="ex-prompt">de or het?</p></div>
  <div class="ex-strip"><div class="k-result-text"><b>gracht</b></div></div></section>`;

describe("when the card closes", () => {
  afterEach(() => void (document.body.innerHTML = ""));

  it("a page goes back to where it stood", async () => {
    const { box, target } = screen(PAGE);
    revealAboveSheet(target);
    await frame();
    expect(box.scrollTop).toBeGreaterThan(100);
    standBack();
    expect(box.scrollTop).toBe(100);
  });

  it.each([401, 449])("a word ends 48 px over a peek of %i px", async (peek) => {
    vi.stubGlobal("innerHeight", 842);
    const { box, target } = screen(PAGE);
    document.querySelector<HTMLElement>(".k-sheet")!.style.setProperty("--sheet-peek", `${peek}px`);
    revealAboveSheet(target);
    await frame();
    expect(box.scrollTop).toBe(100 + 700 - (842 - peek) + 48);
  });

  it("an old browser that reads no height counts with half the screen", async () => {
    vi.stubGlobal("innerHeight", 842);
    const { box, target } = screen(PAGE);
    document.querySelector<HTMLElement>(".k-sheet")!.style.setProperty("--sheet-peek", "0px");
    revealAboveSheet(target);
    await frame();
    expect(box.scrollTop).toBe(100 + 700 - 421 + 48);
  });

  it("another page in its place stays where it is", async () => {
    const { box, target } = screen(PAGE);
    revealAboveSheet(target);
    await frame();
    target.remove();
    box.scrollTop = 7;
    standBack();
    expect(box.scrollTop).toBe(7);
  });

  it("a page that the card did not move keeps the reader's own scroll", async () => {
    const { box, target } = screen(PAGE, 200);
    revealAboveSheet(target);
    await frame();
    box.scrollTop = 260;
    standBack();
    expect(box.scrollTop).toBe(260);
  });

  it("a lesson goes back to where it stood", async () => {
    const { box, target } = screen(LESSON);
    revealAboveSheet(target);
    await frame();
    box.scrollTop = 300;
    standBack();
    expect(box.scrollTop).toBe(100);
  });

  it("a lesson that went on to a new question stays where it is", async () => {
    const { box, target } = screen(LESSON);
    revealAboveSheet(target);
    await frame();
    document.querySelector(".ex-strip")!.remove();
    box.scrollTop = 0;
    standBack();
    expect(box.scrollTop).toBe(0);
  });
});

describe("a lesson with the panel after an answer", () => {
  afterEach(() => void (document.body.innerHTML = ""));
  /** The lesson's part that scrolls ends at 300, and the question at `low`. */
  function lesson(low: number) {
    const { box, target } = screen(LESSON);
    box.getBoundingClientRect = rect(0, 300);
    const question = document.querySelector<HTMLElement>(".ex-prompt")!;
    question.getBoundingClientRect = rect(low - 30, low);
    target.scrollIntoView = vi.fn();
    return { box, target, question };
  }

  it("a word of the panel: it and the question are kept in sight", async () => {
    const { box, target } = lesson(340);
    revealAboveSheet(target);
    await frame();
    expect(target.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(box.scrollTop).toBe(150);
  });

  it("a word of the question is kept in sight itself", async () => {
    const { box, question } = lesson(340);
    revealAboveSheet(question);
    await frame();
    expect(box.scrollTop).toBe(150);
  });

  it("a question that is in sight stays where it is", async () => {
    const { box, target } = lesson(200);
    revealAboveSheet(target);
    await frame();
    expect(box.scrollTop).toBe(100);
  });

  it("on a computer, where the card takes a column, the same", async () => {
    const { box, target } = lesson(340);
    document.querySelector(".k-sheet")!.remove();
    revealAboveSheet(target);
    await frame();
    expect(box.scrollTop).toBe(150);
  });

  it("closing gives the panel its own scroll back", async () => {
    const { target } = lesson(200);
    const text = scrolls(document.querySelector<HTMLElement>(".k-result-text")!, 12);
    revealAboveSheet(target);
    await frame();
    text.scrollTop = 50;
    standBack();
    expect(text.scrollTop).toBe(12);
  });
});

it("a phone that is turned keeps the word over the card", async () => {
  const user = open(createMockServices({ latencyMs: 0 }), { phone: true });
  const page = scrolls(document.querySelector<HTMLElement>("#content")!);
  word("gracht").getBoundingClientRect = rect(180, 200);
  await user.click(word("gracht"));
  await waitFor(() => expect(document.querySelector(".k-sheet .k-wc")).not.toBeNull());
  word("gracht").getBoundingClientRect = rect(680, 700);
  expect(page.scrollBy).not.toHaveBeenCalled();
  fireEvent(window, new Event("resize"));
  await waitFor(() => expect(page.scrollBy).toHaveBeenCalled());
});

describe("a tap on a word, before the card's sheet is on the page", () => {
  afterEach(() => void (document.body.innerHTML = ""));
  /** The shell's panel is in the page on a phone, and not drawn. */
  const EARLY = `${PAGE}<aside class="inspector-panel"></aside>`;

  it("waits for the sheet, and the word ends just above it", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({ matches: q === "(max-width: 899px)" }));
    document.body.innerHTML = EARLY;
    const box = scrolls(document.querySelector<HTMLElement>("[data-box]")!);
    const target = document.querySelector<HTMLElement>("b")!;
    target.getBoundingClientRect = rect(680, 700);
    revealAboveSheet(target);
    await frame();
    await frame();
    expect(box.scrollTop).toBe(100);
    document.body.insertAdjacentHTML(
      "beforeend",
      `<div class="k-sheet" data-live="page" data-state="open"></div>`,
    );
    await frame();
    await frame();
    const top = window.innerHeight - Math.min(401, window.innerHeight / 2);
    expect(box.scrollTop).toBe(100 + 700 - top + 48);
  });
});
