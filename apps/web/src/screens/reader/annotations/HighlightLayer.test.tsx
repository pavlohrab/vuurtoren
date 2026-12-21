/**
 * The learner's highlights on the page: one box per line under the words, in every view, and the
 * highlight bar a hold on one opens (its color, Note, Remove with Undo).
 */
import type { Annotation, HighlightColor } from "@app/db";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeBookLayout, fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";

const SLOW = { timeout: 4000 };
const TEXT = "t-utrecht";
/** The text's two paragraphs. */
const P1 = "Ik bel mijn zus op. Ze woont in Utrecht, een mooie stad met veel grachten.";
const P2 =
  "Vandaag staat zij vroeg op omdat de trein om acht uur vertrekt. Ze neemt een boek mee, want de reis duurt lang.";

/** A pointer event jsdom can dispatch (it has no PointerEvent). */
function ptr(type: string, x: number, y: number, id = 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: id });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}
const fire = (el: EventTarget, e: Event) => act(() => void el.dispatchEvent(e));
const wait = (ms: number) => act(() => new Promise<void>((r) => window.setTimeout(r, ms)));

/** The text's word with this text (the live text, never a turn's copy). */
const word = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
    (e) => e.textContent === text && !e.closest(".book-leaves"),
  )!;
const indexOf = (el: HTMLElement) => Number(el.dataset["i"] ?? el.dataset["blank"]);
/** Scroll: word i is a line of its own, `line` px high, FADE_PX down from the top. */
const topOf = (i: number, line = LINE) => FADE_PX + i * line;

/** The highlight boxes on the page (never a turn's copy), as their style places them. */
const boxes = () =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box")]
    .filter((b) => !b.closest(".book-leaves"))
    .map((b) => ({
      top: parseFloat(b.style.top),
      left: parseFloat(b.style.left),
      height: parseFloat(b.style.height),
      c: b.dataset["c"],
    }));
const tops = () => boxes().map((b) => b.top);

const cardOpen = () => document.querySelector(".shell")?.getAttribute("data-inspector") === "open";
const hlBar = () => screen.queryByRole("dialog", { name: "Highlight" });

/** A touch held on `el` past the long press, then lifted, with the click a phone sends after. */
async function holdOn(el: HTMLElement, y: number) {
  fire(el, ptr("pointerdown", 100, y));
  await wait(LONG_PRESS_MS + 60);
  fire(el, ptr("pointerup", 100, y));
  fire(el, new MouseEvent("click", { bubbles: true, cancelable: true }));
}

/** Services that note each call of these methods, with its arguments. */
const noting =
  (calls: { name: string; args: unknown[] }[], names: string[]) =>
  (s: AppServices): AppServices =>
    new Proxy(s, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function" || !names.includes(String(key))) return v;
        return (...args: unknown[]) => {
          calls.push({ name: String(key), args });
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

type Mark = { quote: string; color?: HighlightColor; note?: string; start?: number };

/**
 * Open the Utrecht text with these highlights already saved. A mark's `start` defaults to where
 * its quote first is in the text.
 */
async function open(marks: Mark[], wrap: (s: AppServices) => AppServices = (s) => s) {
  const base = createMockServices({ latencyMs: 0, demoLibrary: true });
  const content = (await base.getReading(TEXT))!.text.content;
  for (const m of marks) {
    const start = m.start ?? content.indexOf(m.quote);
    await base.addAnnotation!({
      textId: TEXT,
      kind: "highlight",
      start,
      end: start + m.quote.length,
      segment: 0,
      quote: m.quote,
      color: m.color ?? "yellow",
      ...(m.note ? { note: m.note } : {}),
    });
  }
  const services = wrap(base);
  render(
    <App
      services={services}
      history={createMemoryHistory({ initialEntries: [`/read/${TEXT}`] })}
    />,
  );
  await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
  return { services: base, content };
}

/** Switch the reading mode with the bar's tabs. */
async function setMode(name: "Cloze" | "Gloss" | "Side by side") {
  await userEvent.click(screen.getAllByRole("tab", { name })[0]!);
}

/**
 * Text measured as a browser does it: each piece of text has the box of the element it sits in
 * (jsdom measures no text). `sentinel` elements sit on a line far below the text.
 */
function measureText(sentinel: string): () => void {
  const had = Object.getOwnPropertyDescriptor(Range.prototype, "getClientRects");
  const rect = Element.prototype.getBoundingClientRect;
  Range.prototype.getClientRects = function (this: Range) {
    const el =
      this.startContainer instanceof Element
        ? this.startContainer
        : this.startContainer.parentElement;
    return [el!.getBoundingClientRect()] as unknown as DOMRectList;
  };
  Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
    if (this.closest(sentinel))
      return { top: 5000, bottom: 5020, left: 0, right: 50, width: 50, height: 20 } as DOMRect;
    return rect.call(this);
  };
  return () => {
    Element.prototype.getBoundingClientRect = rect;
    if (had) Object.defineProperty(Range.prototype, "getClientRects", had);
    else delete (Range.prototype as { getClientRects?: unknown }).getClientRects;
  };
}

let restore = () => {};
beforeAll(() => import("../../ReaderPage.js"), 30_000);
beforeEach(() => localStorage.clear());
afterEach(() => {
  restore();
  restore = () => {};
});

describe("Scroll: highlights on the page", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restore = fakeFlowLayout();
  });

  it("a highlight draws one box per line in its color, under the words", async () => {
    await open([{ quote: "mijn zus op", color: "green" }]);
    const want = ["mijn", "zus", "op"].map((w) => topOf(indexOf(word(w))));
    await waitFor(() => expect(tops()).toEqual(want));
    expect(boxes().every((b) => b.c === "green" && b.height === LINE)).toBe(true);
    // The boxes sit inside the text, so they move with it.
    expect(document.querySelector(".reader-turn > .hl-layer")).toBeInTheDocument();
    for (const w of ["mijn", "zus", "op"]) expect(word(w)).toHaveAttribute("data-hl");
    expect(word("bel")).not.toHaveAttribute("data-hl");
  });

  it("the boxes follow a text size change", async () => {
    await open([{ quote: "mijn zus op" }]);
    const at = ["mijn", "zus", "op"].map((w) => indexOf(word(w)));
    await waitFor(() => expect(tops()).toEqual(at.map((i) => topOf(i))));
    // A larger text: taller lines.
    restore();
    restore = fakeFlowLayout(Infinity, 30);
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const pop = await screen.findByRole("dialog", { name: "Reading settings" });
    await userEvent.click(within(pop).getByRole("button", { name: "Larger text" }));
    await waitFor(() => expect(tops()).toEqual(at.map((i) => topOf(i, 30))));
  });

  it("a highlight whose quote is no longer in the text draws nothing", async () => {
    await open([
      { quote: "niet in deze tekst", start: 3 },
      { quote: "Utrecht", color: "blue" },
    ]);
    await waitFor(() => expect(tops()).toEqual([topOf(indexOf(word("Utrecht")))]));
    expect(boxes()[0]!.c).toBe("blue");
    expect(document.querySelectorAll(".reader-turn [data-hl]")).toHaveLength(1);
  });

  it("a moved quote lands on whole words only, never inside a longer word", async () => {
    // «en» is in the text only inside «een»: the highlight is lost, and draws nothing.
    // «de» moved from the start: it lands on the nearest whole «de».
    await open([
      { quote: "en", start: 0 },
      { quote: "de", start: 0, color: "blue" },
    ]);
    const de = [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
      (e) => e.textContent === "de",
    )!;
    await waitFor(() => expect(tops()).toEqual([topOf(indexOf(de))]));
    expect(boxes()[0]!.c).toBe("blue");
    expect(document.querySelectorAll(".reader-turn [data-hl]")).toHaveLength(1);
    expect(word("een")).not.toHaveAttribute("data-hl");
  });

  it("Cloze: the blank gets the box, and no answer shows", async () => {
    await open([{ quote: P1 + "\n\n" + P2 }]);
    await setMode("Cloze");
    const blanks = await waitFor(() => {
      const b = [
        ...document.querySelectorAll<HTMLInputElement>(".reader-turn .k-cloze[data-blank]"),
      ];
      expect(b.length).toBeGreaterThan(0);
      return b;
    }, SLOW);
    const inText = blanks;
    await waitFor(() =>
      expect(tops()).toEqual(expect.arrayContaining(inText.map((b) => topOf(indexOf(b))))),
    );
    for (const b of inText) {
      expect(b).toHaveAttribute("data-hl");
      expect(b.value).toBe("");
      expect(b).not.toHaveAttribute("placeholder");
    }
    expect(document.querySelector(".hl-layer")!.textContent).toBe("");
  });

  it("Gloss: no box over the English beside a word", async () => {
    restore = ((was) => {
      const off = measureText(".k-gloss-mark");
      return () => {
        off();
        was();
      };
    })(restore);
    await open([{ quote: P1 + "\n\n" + P2 }]);
    await setMode("Gloss");
    await waitFor(
      () => expect(document.querySelector(".reader-turn .k-gloss-mark")).toBeInTheDocument(),
      SLOW,
    );
    await waitFor(() => expect(tops()).toContain(topOf(indexOf(word("Utrecht")))));
    expect(tops()).not.toContain(5000);
  });

  it("Side by side: boxes only under the Dutch", async () => {
    restore = ((was) => {
      const off = measureText(".k-sbs-en");
      return () => {
        off();
        was();
      };
    })(restore);
    await open([{ quote: P1 }]);
    await setMode("Side by side");
    await waitFor(() => expect(document.querySelector(".k-sbs-nl")).toBeInTheDocument(), SLOW);
    await waitFor(() => expect(tops()).toContain(topOf(indexOf(word("Utrecht")))));
    expect(tops()).not.toContain(5000);
    const hl = [...document.querySelectorAll<HTMLElement>(".reader-turn [data-hl]")];
    expect(hl.length).toBeGreaterThan(0);
    expect(hl.every((el) => el.closest(".k-sbs-nl"))).toBe(true);
  });

  it("a swatch on a fresh selection saves the highlight in that color", async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    const { services, content } = await open([], noting(calls, ["addAnnotation"]));
    const utrecht = word("Utrecht");
    await holdOn(utrecht, topOf(indexOf(utrecht)) + LINE / 2);
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in purple" }));
    await waitFor(() => expect(tops()).toEqual([topOf(indexOf(utrecht))]));
    expect(boxes()[0]!.c).toBe("purple");
    expect(calls).toHaveLength(1);
    const start = content.indexOf("Utrecht");
    expect(calls[0]!.args[0]).toEqual({
      textId: TEXT,
      kind: "highlight",
      color: "purple",
      start,
      end: start + "Utrecht".length,
      segment: 0,
      quote: "Utrecht",
    });
    expect((await services.annotations!(TEXT)).map((a) => a.color)).toEqual(["purple"]);
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull());
    expect(document.querySelectorAll(".reader-turn [data-sel]")).toHaveLength(0);
  });

  it("a hold on a highlighted word opens its bar; a color there recolors it with one change", async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    await open(
      [{ quote: "mijn zus op", color: "green" }],
      noting(calls, ["setAnnotationColor", "addAnnotation", "recordLookup"]),
    );
    await waitFor(() => expect(boxes()).toHaveLength(3));
    const zus = word("zus");
    await holdOn(zus, topOf(indexOf(zus)) + LINE / 2);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    // No new selection under it.
    expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull();
    expect(document.querySelectorAll(".reader-turn [data-sel]")).toHaveLength(0);
    expect(within(bar).getByRole("button", { name: "Highlight in green" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(within(bar).getByRole("button", { name: "Note" })).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in blue" }));
    await waitFor(() => expect(boxes().map((b) => b.c)).toEqual(["blue", "blue", "blue"]));
    expect(calls.map((c) => c.name)).toEqual(["setAnnotationColor"]);
    expect(calls[0]!.args[1]).toBe("blue");
    // The bar stays, with the new color pressed.
    expect(within(bar).getByRole("button", { name: "Highlight in blue" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("Remove takes the highlight away; Undo brings it back with its color and note", async () => {
    const { services } = await open([{ quote: "mijn zus op", color: "pink", note: "Mooi" }]);
    await waitFor(() => expect(boxes()).toHaveLength(3));
    const zus = word("zus");
    await holdOn(zus, topOf(indexOf(zus)) + LINE / 2);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Remove the highlight" }));
    await waitFor(() => expect(boxes()).toHaveLength(0));
    expect(hlBar()).toBeNull();
    expect(word("zus")).not.toHaveAttribute("data-hl");
    expect(await services.annotations!(TEXT)).toEqual([]);
    expect(await screen.findByText("You removed the highlight.")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(boxes().map((b) => b.c)).toEqual(["pink", "pink", "pink"]));
    const back = (await services.annotations!(TEXT)) as Annotation[];
    expect(back.map((a) => [a.color, a.note])).toEqual([["pink", "Mooi"]]);
  });

  it("after a swatch, a saved note or Remove the focus goes to the first selected word, as Esc does", async () => {
    await open([{ quote: "mijn zus op", color: "green" }]);
    await waitFor(() => expect(boxes()).toHaveLength(3));
    const at = (w: string) => topOf(indexOf(word(w))) + LINE / 2;
    // A swatch on a fresh selection.
    await holdOn(word("Utrecht"), at("Utrecht"));
    let bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in purple" }));
    await waitFor(() => expect(document.activeElement).toBe(word("Utrecht")));
    // A note saved on a fresh selection (Note opens the note's pane; Save opens the new
    // highlight's bar, and Esc there sends the focus to the word).
    await holdOn(word("grachten"), at("grachten"));
    bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(hlBar()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(word("grachten")));
    // Note on a highlight's bar opens the note's pane: Cancel closes it, the bar stays, and the
    // focus goes back to Note.
    await holdOn(word("zus"), at("zus"));
    bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    await userEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
    await waitFor(() =>
      expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Note" })),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(hlBar()).toBeNull());
    // Remove on a highlight's bar.
    await holdOn(word("zus"), at("zus"));
    bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Remove the highlight" }));
    await waitFor(() => expect(document.activeElement).toBe(word("zus")));
  });

  it("a tap on a highlighted word opens the word card and records one lookup", async () => {
    const calls: { name: string; args: unknown[] }[] = [];
    await open([{ quote: "mijn zus op" }], noting(calls, ["recordLookup"]));
    await waitFor(() => expect(boxes()).toHaveLength(3));
    const zus = word("zus");
    const y = topOf(indexOf(zus)) + LINE / 2;
    fire(zus, ptr("pointerdown", 100, y));
    await wait(100);
    fire(zus, ptr("pointerup", 100, y));
    fireEvent.click(zus);
    await waitFor(() => expect(cardOpen()).toBe(true));
    await waitFor(() => expect(calls).toHaveLength(1));
    await wait(LONG_PRESS_MS);
    expect(hlBar()).toBeNull();
    expect(calls).toHaveLength(1);
  });
});

describe("Book: highlights on the page", () => {
  beforeEach(() => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restore = fakeBookLayout();
  });

  it("a highlight across a page break draws its part on each page", async () => {
    // Four words a screen (by token index): «mijn zus» end page 1, «op. Ze» open page 2.
    await open([{ quote: "mijn zus op. Ze" }]);
    await waitFor(() =>
      expect(document.querySelector(".book-left")?.textContent).toMatch(/^Page 1 of/),
    );
    expect([indexOf(word("mijn")), indexOf(word("Ze"))]).toEqual([2, 6]);
    const stage = document.querySelector<HTMLElement>(".book")!;
    const step =
      parseFloat(stage.style.getPropertyValue("--book-vw")) +
      parseFloat(stage.style.getPropertyValue("--book-gap") || "0");
    // One box on each page, a page apart (the fake book measures no origin for the layer).
    await waitFor(() => expect(boxes()).toHaveLength(2));
    const [one, two] = boxes();
    expect(two!.left - one!.left).toBe(step);
  });
});
