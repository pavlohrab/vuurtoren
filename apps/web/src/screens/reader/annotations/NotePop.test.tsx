/**
 * Notes: Note on a fresh selection saves a yellow highlight with the note, Note on a highlight
 * edits it, an empty save clears it, and a highlight with a note ends in a mark that opens it.
 */
import type { Annotation, HighlightColor } from "@app/db";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";
import { clearOfRibbons, placeNoteMarks } from "./HighlightLayer.js";
import { NotePop } from "./NotePop.js";

const SLOW = { timeout: 4000 };
const TEXT = "t-utrecht";

function ptr(type: string, x: number, y: number, id = 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: id });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}
const fire = (el: EventTarget, e: Event) => act(() => void el.dispatchEvent(e));
const wait = (ms: number) => act(() => new Promise<void>((r) => window.setTimeout(r, ms)));
const word = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
    (e) => e.textContent === text && !e.closest(".book-leaves"),
  )!;
const indexOf = (el: HTMLElement) => Number(el.dataset["i"]);
const topOf = (i: number) => FADE_PX + i * LINE;
const boxes = () =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box")]
    .filter((b) => !b.closest(".book-leaves"))
    .map((b) => b.dataset["c"]);
const marks = () => screen.queryAllByRole("button", { name: /^Open the note at / });

/** A touch held on `el` past the long press, then lifted, with the click a phone sends after. */
async function holdOn(el: HTMLElement) {
  const y = topOf(indexOf(el)) + LINE / 2;
  fire(el, ptr("pointerdown", 100, y));
  await wait(LONG_PRESS_MS + 60);
  fire(el, ptr("pointerup", 100, y));
  fire(el, new MouseEvent("click", { bubbles: true, cancelable: true }));
}

type Call = { name: string; args: unknown[] };
const WATCHED = ["addAnnotation", "setAnnotationNote", "setAnnotationColor", "removeAnnotation"];
const noting =
  (calls: Call[]) =>
  (s: AppServices): AppServices =>
    new Proxy(s, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function" || !WATCHED.includes(String(key))) return v;
        return (...args: unknown[]) => {
          calls.push({ name: String(key), args });
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

type Mark = { quote: string; color?: HighlightColor; note?: string };

/** Open the Utrecht text with these highlights saved; calls to the services land in `calls`. */
async function open(saved: Mark[], calls: Call[] = []) {
  const base = createMockServices({ latencyMs: 0, demoLibrary: true });
  const content = (await base.getReading(TEXT))!.text.content;
  const ids: string[] = [];
  for (const m of saved) {
    const start = content.indexOf(m.quote);
    ids.push(
      await base.addAnnotation!({
        textId: TEXT,
        kind: "highlight",
        start,
        end: start + m.quote.length,
        segment: 0,
        quote: m.quote,
        color: m.color ?? "yellow",
        ...(m.note ? { note: m.note } : {}),
      }),
    );
  }
  render(
    <App
      services={noting(calls)(base)}
      history={createMemoryHistory({ initialEntries: [`/read/${TEXT}`] })}
    />,
  );
  await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
  if (saved.length) await waitFor(() => expect(boxes().length).toBeGreaterThan(0));
  return { services: base, content, ids };
}

const noteBox = () => screen.getByRole("textbox", { name: "Note" });

describe("NotePop", () => {
  it("is a .k-textarea with the note in it, Save sends it trimmed, Cancel only closes", async () => {
    const onSave = vi.fn();
    const onClose = vi.fn();
    const a = { note: "Mooi" } as Annotation;
    render(<NotePop a={a} onSave={onSave} onClose={onClose} />);
    const box = noteBox();
    expect(box).toHaveClass("k-textarea");
    expect(box).toHaveValue("Mooi");
    expect(box).toHaveAttribute("placeholder", "Write a note");
    await waitFor(() => expect(document.activeElement).toBe(box));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onSave).not.toHaveBeenCalled();
    await userEvent.clear(box);
    await userEvent.type(box, "  Heel mooi  ");
    await userEvent.click(screen.getByRole("button", { name: "Save" }));
    expect(onSave).toHaveBeenCalledWith("Heel mooi");
  });

  it("starts empty without a highlight", () => {
    render(<NotePop onSave={() => {}} onClose={() => {}} />);
    expect(noteBox()).toHaveValue("");
  });
});

describe("clearOfRibbons", () => {
  // A note mark's target is 24 x 32, its 12 px icon 6 px in and 10 px down.
  const icon = (at: { left: number; top: number }) => ({
    left: at.left + 6,
    right: at.left + 18,
    top: at.top + 10,
    bottom: at.top + 22,
  });
  const meets = (
    a: { left: number; right: number; top: number; bottom: number },
    b: { left: number; right: number; top: number; bottom: number },
  ) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

  it("no ribbon on the line: the mark stays", () => {
    const ribbon = { left: 413, right: 445, top: 200, bottom: 232, still: false };
    expect(clearOfRibbons({ left: 402, top: 100 }, [ribbon])).toEqual({ left: 402, top: 100 });
  });

  it("a computer's ribbon button: the whole mark stands right of its target", () => {
    const ribbon = { left: 413, right: 445, top: 100, bottom: 132, still: false };
    const at = clearOfRibbons({ left: 402, top: 102 }, [ribbon]);
    expect(at.left).toBeGreaterThanOrEqual(ribbon.right);
    expect(at.top).toBe(102);
  });

  it("a phone's ribbon (no taps): the icon goes under it, never over it", () => {
    const ribbon = { left: 397, right: 405, top: 110, bottom: 124, still: true };
    const at = clearOfRibbons({ left: 392, top: 101 }, [ribbon]);
    expect(meets(icon(at), ribbon)).toBe(false);
    expect(icon(at).top).toBeGreaterThanOrEqual(ribbon.bottom);
    expect(at.left).toBe(392);
  });
});

describe("placeNoteMarks", () => {
  // A mark's 24 x 32 target and its 12 px icon, 6 px in and 10 px down.
  const target = (p: { left: number; top: number }) => ({
    left: p.left,
    right: p.left + 24,
    top: p.top,
    bottom: p.top + 32,
  });
  const iconRight = (p: { left: number }) => p.left + 18;
  const apart = (a: { left: number; top: number }, b: { left: number; top: number }) => {
    const [x, y] = [target(a), target(b)];
    return !(x.left < y.right && y.left < x.right && x.top < y.bottom && y.top < x.bottom);
  };

  it("two marks on one line with room in the margin: side by side, targets apart", () => {
    const at = placeNoteMarks(
      [
        { id: "a", left: 1000, top: 100, limit: 1200 },
        { id: "b", left: 1000, top: 100, limit: 1200 },
      ],
      [],
    );
    expect(at.get("a")).toEqual({ left: 1000, top: 100 });
    expect(at.get("b")!.top).toBe(100);
    expect(apart(at.get("a")!, at.get("b")!)).toBe(true);
  });

  it("a narrow margin (a 360 px phone): the second mark stacks in the margin, on the screen", () => {
    const wants = ["a", "b", "c"].map((id) => ({ id, left: 340, top: 100, limit: 360 }));
    const at = placeNoteMarks(wants, []);
    const ps = wants.map((w) => at.get(w.id)!);
    for (const p of ps) {
      expect(iconRight(p)).toBeLessThanOrEqual(360);
      expect(p.left).toBe(340);
    }
    for (let i = 0; i < ps.length; i++)
      for (let j = i + 1; j < ps.length; j++) expect(apart(ps[i]!, ps[j]!)).toBe(true);
  });

  it("a mark on the next line keeps its own place when the stack does not need it", () => {
    const at = placeNoteMarks(
      [
        { id: "a", left: 340, top: 100, limit: 360 },
        { id: "b", left: 340, top: 100, limit: 360 },
        { id: "c", left: 340, top: 200, limit: 360 },
      ],
      [],
    );
    expect(at.get("c")).toEqual({ left: 340, top: 200 });
    expect(apart(at.get("a")!, at.get("b")!)).toBe(true);
    expect(apart(at.get("b")!, at.get("c")!)).toBe(true);
  });
});

describe("Notes in the reader", () => {
  let restore = () => {};
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restore = fakeFlowLayout();
  });
  afterEach(() => restore());

  it("Note on a fresh selection saves one yellow highlight that carries the note", async () => {
    const calls: Call[] = [];
    const { services, content } = await open([], calls);
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    const note = within(bar).getByRole("button", { name: "Note" });
    await userEvent.click(note);
    expect(note).toHaveAttribute("aria-expanded", "true");
    await waitFor(() => expect(document.activeElement).toBe(noteBox()));
    await userEvent.type(noteBox(), "Een stad");
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(boxes()).toEqual(["yellow"]));
    const start = content.indexOf("Utrecht");
    expect(calls).toEqual([
      {
        name: "addAnnotation",
        args: [
          {
            textId: TEXT,
            kind: "highlight",
            color: "yellow",
            note: "Een stad",
            start,
            end: start + "Utrecht".length,
            segment: 0,
            quote: "Utrecht",
          },
        ],
      },
    ]);
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Een stad"]);
    await waitFor(() => expect(marks()).toHaveLength(1));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull());
    // As in the mock: the new highlight's bar opens, showing the note.
    const hl = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(hl).getByText("Een stad")).toBeInTheDocument();
    expect(within(hl).getByRole("button", { name: "Edit note" })).toBeInTheDocument();
    await waitFor(() => expect(hl.contains(document.activeElement)).toBe(true));
    expect(calls).toHaveLength(1);
  });

  it("Note on a highlight edits its note with one AnnotationNoteSet", async () => {
    const calls: Call[] = [];
    const { services, ids } = await open([{ quote: "mijn zus op", note: "Mooi" }], calls);
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(bar).getByText("Mooi")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Edit note" }));
    expect(noteBox()).toHaveValue("Mooi");
    await userEvent.clear(noteBox());
    await userEvent.type(noteBox(), "Heel mooi");
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(within(bar).getByText("Heel mooi")).toBeInTheDocument());
    expect(calls).toEqual([{ name: "setAnnotationNote", args: [ids[0], "Heel mooi"] }]);
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Heel mooi"]);
    // The bar stays; the focus goes back to its Edit note.
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    await waitFor(() =>
      expect(document.activeElement).toBe(within(bar).getByRole("button", { name: "Edit note" })),
    );
  });

  it("an empty save clears the note, and its mark goes", async () => {
    const calls: Call[] = [];
    const { services, ids } = await open([{ quote: "mijn zus op", note: "Mooi" }], calls);
    expect(marks()).toHaveLength(1);
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Edit note" }));
    await userEvent.clear(noteBox());
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    await waitFor(() => expect(marks()).toHaveLength(0));
    expect(calls).toEqual([{ name: "setAnnotationNote", args: [ids[0], ""] }]);
    expect((await services.annotations!(TEXT))[0]!.note).toBeUndefined();
    expect(within(bar).getByRole("button", { name: "Note" })).toBeInTheDocument();
    expect(boxes()).toEqual(["yellow", "yellow", "yellow"]);
  });

  it("the mark shows only on a highlight with a note", async () => {
    await open([
      { quote: "mijn zus op", note: "Mooi" },
      { quote: "Utrecht", color: "blue" },
    ]);
    await waitFor(() => expect(marks()).toHaveLength(1));
  });

  it("the mark sits in the margin right of the text column, on the highlight's last line", async () => {
    // The column is wider than its words here: its right edge, not the words', decides.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const r = rect.call(this);
      return this.classList.contains("k-reader")
        ? ({
            ...r.toJSON?.(),
            top: 0,
            bottom: 5000,
            left: 0,
            right: 340,
            width: 340,
            height: 5000,
          } as DOMRect)
        : r;
    };
    try {
      await open([{ quote: "mijn zus op", note: "Mooi" }]);
      const mark = marks()[0]!;
      const op = word("op");
      await waitFor(() => expect(parseFloat(mark.style.left)).toBeGreaterThanOrEqual(340));
      // Centered on the last word's line.
      const top = topOf(indexOf(op));
      expect(parseFloat(mark.style.top) + 16).toBeCloseTo(top + LINE / 2, 0);
    } finally {
      Element.prototype.getBoundingClientRect = rect;
    }
  });

  it("each mark is named from its quote and comes after the text, in reading order", async () => {
    // Saved out of reading order: the later highlight first.
    await open([
      { quote: "Utrecht", note: "Stad" },
      { quote: "mijn zus op", note: "Mooi" },
    ]);
    await waitFor(() => expect(marks()).toHaveLength(2));
    expect(marks().map((m) => m.getAttribute("aria-label"))).toEqual([
      "Open the note at mijn zus op",
      "Open the note at Utrecht",
    ]);
    // In the focus sequence after every word of the text, never before the first one.
    const words = [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")];
    for (const m of marks())
      for (const w of words)
        expect(w.compareDocumentPosition(m) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("a tap on the mark opens the note", async () => {
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await userEvent.click(marks()[0]!);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(bar).getByText("Mooi")).toBeInTheDocument();
    expect(within(bar).getByRole("button", { name: "Edit note" })).toBeInTheDocument();
  });

  it("remove and Undo bring the note back", async () => {
    const { services } = await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Remove the highlight" }));
    await waitFor(() => expect(marks()).toHaveLength(0));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(marks()).toHaveLength(1));
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Mooi"]);
    await userEvent.click(marks()[0]!);
    const back = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(back).getByText("Mooi")).toBeInTheDocument();
  });

  it("a note with Markdown characters shows as typed", async () => {
    const typed = "**vet** _schuin_ # kop [link](x) `code`";
    await open([{ quote: "mijn zus op", note: typed }]);
    await userEvent.click(marks()[0]!);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    const shown = bar.querySelector(".sel-bar-note");
    expect(shown?.textContent).toBe(typed);
    expect(shown?.querySelector("strong, em, h1, a, code")).toBeNull();
  });
});
