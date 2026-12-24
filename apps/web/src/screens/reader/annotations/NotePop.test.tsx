/**
 * Notes: Note on a fresh selection saves a yellow highlight with the note, Note on a highlight
 * edits it, an empty save clears it, and a highlight with a note ends in a mark that opens it.
 */
import type { Annotation, HighlightColor } from "@app/db";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";
import { placeNoteMarks } from "./HighlightLayer.js";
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

describe("placeNoteMarks", () => {
  type Spot = ReturnType<typeof placeNoteMarks> extends Map<string, infer S> ? S : never;
  const icon = (m: Spot) => ({
    left: m.left + m.icon.x,
    right: m.left + m.icon.x + m.icon.size,
    top: m.top + m.icon.y,
    bottom: m.top + m.icon.y + m.icon.size,
  });
  const target = (m: Spot) => ({
    left: m.left,
    right: m.left + m.width,
    top: m.top,
    bottom: m.top + m.height,
  });
  type R = { left: number; right: number; top: number; bottom: number };
  const meets = (a: R, b: R) =>
    a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;
  const inside = (a: R, b: R) =>
    a.left >= b.left && a.right <= b.right && a.top >= b.top && a.bottom <= b.bottom;
  // The band above a line's ink: from the line above's descenders to this line's ascenders.
  const band = { top: 88, bottom: 101 };

  it("a mark sits right after its highlight's last character, in the band above the ink", () => {
    const m = placeNoteMarks([{ id: "a", x: 200, ...band, limit: 1000 }], []).get("a")!;
    expect(icon(m).left).toBeGreaterThanOrEqual(200);
    expect(icon(m).left).toBeLessThanOrEqual(203);
    // Small, like a footnote mark, and never over a glyph of this line or the line above.
    expect(m.icon.size).toBeGreaterThanOrEqual(8);
    expect(m.icon.size).toBeLessThanOrEqual(12);
    expect(inside(icon(m), { left: 0, right: 1000, ...band })).toBe(true);
    // Its target is 24 px wide around the icon and takes only the band, never the ink.
    expect(m.width).toBe(24);
    expect(inside(target(m), { left: 0, right: 1000, ...band })).toBe(true);
    expect(inside(icon(m), target(m))).toBe(true);
  });

  it("at a line's end the mark stays inside its limit (the screen, the other column, the next page)", () => {
    const m = placeNoteMarks([{ id: "a", x: 346, ...band, limit: 360 }], []).get("a")!;
    expect(target(m).right).toBeLessThanOrEqual(360);
    expect(icon(m).right).toBeLessThanOrEqual(360);
    // Still over the end of its own highlight's last word, not further back.
    expect(icon(m).left).toBeGreaterThan(330);
    expect(inside(target(m), { left: 0, right: 360, ...band })).toBe(true);
  });

  it("two marks on one line: each next to its own words, icons apart, each target its own", () => {
    const at = placeNoteMarks(
      [
        { id: "a", x: 100, ...band, limit: 1000 },
        { id: "b", x: 108, ...band, limit: 1000 },
      ],
      [],
    );
    const [a, b] = [at.get("a")!, at.get("b")!];
    expect(meets(icon(a), icon(b))).toBe(false);
    expect(meets(target(a), target(b))).toBe(false);
    expect(inside(icon(a), target(a))).toBe(true);
    expect(inside(icon(b), target(b))).toBe(true);
    expect(icon(a).left).toBeGreaterThanOrEqual(100);
    expect(icon(b).left).toBeGreaterThanOrEqual(108);
    expect(icon(b).left).toBeLessThan(130);
  });

  it("two marks at a line's end: both inside the limit and apart", () => {
    const at = placeNoteMarks(
      [
        { id: "a", x: 340, ...band, limit: 360 },
        { id: "b", x: 346, ...band, limit: 360 },
      ],
      [],
    );
    const [a, b] = [at.get("a")!, at.get("b")!];
    for (const m of [a, b]) expect(target(m).right).toBeLessThanOrEqual(360);
    expect(meets(icon(a), icon(b))).toBe(false);
    expect(meets(target(a), target(b))).toBe(false);
  });

  it("a bookmark ribbon beside the line's end: the mark stays left of it", () => {
    const ribbon = { left: 352, right: 366, top: 80, bottom: 112 };
    const m = placeNoteMarks([{ id: "a", x: 346, ...band, limit: 400 }], [ribbon]).get("a")!;
    expect(meets(target(m), ribbon)).toBe(false);
    expect(meets(icon(m), ribbon)).toBe(false);
  });

  it("a ribbon on another line changes nothing", () => {
    const ribbon = { left: 352, right: 366, top: 200, bottom: 232 };
    const alone = placeNoteMarks([{ id: "a", x: 300, ...band, limit: 400 }], []).get("a");
    expect(placeNoteMarks([{ id: "a", x: 300, ...band, limit: 400 }], [ribbon]).get("a")).toEqual(
      alone,
    );
  });

  it("marks on different lines keep their own places", () => {
    const at = placeNoteMarks(
      [
        { id: "a", x: 100, ...band, limit: 1000 },
        { id: "b", x: 100, top: 121, bottom: 134, limit: 1000 },
      ],
      [],
    );
    expect(icon(at.get("b")!).left).toBe(icon(at.get("a")!).left);
    expect(at.get("b")!.top - at.get("a")!.top).toBe(33);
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

  it("the mark sits right after the highlight's last character, raised above its line's ink", async () => {
    // A text area wider than its words (jsdom's words reach its edge): room right of them.
    const rect = Element.prototype.getBoundingClientRect;
    Element.prototype.getBoundingClientRect = function (this: HTMLElement) {
      const r = rect.call(this);
      return this.classList.contains("scroll-flow")
        ? ({
            top: r.top,
            bottom: r.bottom,
            height: r.height,
            y: r.y,
            x: 0,
            left: 0,
            right: 400,
            width: 400,
          } as DOMRect)
        : r;
    };
    onTestFinished(() => {
      Element.prototype.getBoundingClientRect = rect;
    });
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    const mark = marks()[0]!;
    const op = word("op");
    // jsdom's words are 300 px wide boxes, one to a line (fakeFlowLayout).
    const right = op.getBoundingClientRect().right;
    const icon = mark.querySelector("svg")!;
    await waitFor(() => expect(mark.hidden).toBe(false));
    const iconLeft = parseFloat(mark.style.left) + parseFloat(icon.style.left);
    expect(iconLeft).toBeGreaterThanOrEqual(right);
    expect(iconLeft).toBeLessThanOrEqual(right + 3);
    // In the gap above the line's ink: its target ends where the tallest letters begin.
    const top = topOf(indexOf(op));
    const bottom = parseFloat(mark.style.top) + parseFloat(mark.style.height);
    expect(bottom).toBeLessThanOrEqual(top + LINE * 0.35);
    expect(bottom).toBeGreaterThan(top - LINE * 0.2);
  });

  /** A word whose line is `from` to `to` px down the 200 px view (fakeFlowLayout). */
  const wordAt = (from: number, to: number) =>
    [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find((e) => {
      const top = topOf(indexOf(e));
      return /^\p{L}+$/u.test(e.textContent ?? "") && top >= from && top <= to;
    })!;
  const rowOf = (bar: HTMLElement) => bar.querySelector(".sel-bar-row")!;
  const before = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("a bar near the view's top opens under the words; Note grows it under its row, on that side", async () => {
    await open([]);
    await holdOn(wordAt(20, 40));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    expect(bar).toHaveClass("sel-bar--below");
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    expect(bar).toHaveClass("sel-bar--below");
    expect(before(rowOf(bar), noteBox())).toBe(true);
  });

  it("a bar near the view's bottom opens over the words with its pane under its row, and Save keeps the side", async () => {
    await open([]);
    await holdOn(wordAt(150, 175));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    expect(bar).toHaveClass("sel-bar--above");
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    // The pane is always under the row (the mock).
    expect(bar).toHaveClass("sel-bar--above");
    expect(before(rowOf(bar), noteBox())).toBe(true);
    await userEvent.type(noteBox(), "Boven");
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    // The new highlight's bar takes the same side, its note under the row.
    const hl = await screen.findByRole("dialog", { name: "Highlight" });
    expect(hl).toHaveClass("sel-bar--above");
    const shown = within(hl).getByText("Boven");
    expect(before(rowOf(hl), shown)).toBe(true);
    // Edit note puts the pane where the note was; Cancel puts the note back.
    await userEvent.click(within(hl).getByRole("button", { name: "Edit note" }));
    expect(hl).toHaveClass("sel-bar--above");
    expect(before(rowOf(hl), noteBox())).toBe(true);
    await userEvent.click(within(hl).getByRole("button", { name: "Cancel" }));
    expect(hl).toHaveClass("sel-bar--above");
    expect(before(rowOf(hl), within(hl).getByText("Boven"))).toBe(true);
  });

  it("a highlight's bar under the words has its note and its pane under the row", async () => {
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await holdOn(word("zus"));
    const hl = await screen.findByRole("dialog", { name: "Highlight" });
    expect(hl).toHaveClass("sel-bar--below");
    expect(before(rowOf(hl), within(hl).getByText("Mooi"))).toBe(true);
    await userEvent.click(within(hl).getByRole("button", { name: "Edit note" }));
    expect(hl).toHaveClass("sel-bar--below");
    expect(before(rowOf(hl), noteBox())).toBe(true);
  });

  it("a color whose highlight could not be saved says so (S3)", async () => {
    const { services } = await open([]);
    vi.spyOn(services, "addAnnotation").mockRejectedValue(new Error("The disk is full."));
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in green" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    expect(boxes()).toEqual([]);
  });

  it("a new note that could not be saved says so, and what was typed stays", async () => {
    const { services } = await open([]);
    const add = vi.spyOn(services, "addAnnotation");
    add.mockRejectedValueOnce(new Error("The disk is full."));
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    await userEvent.type(noteBox(), "Een stad");
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    expect(noteBox()).toHaveValue("Een stad");
    // Save again, now that it works: one highlight with the note.
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    const hl = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(hl).getByText("Een stad")).toBeInTheDocument();
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Een stad"]);
  });

  it("Save pressed twice saves one highlight", async () => {
    const { services } = await open([]);
    const real = services.addAnnotation!.bind(services);
    let go = () => {};
    const add = vi.spyOn(services, "addAnnotation").mockImplementation(async (a) => {
      await new Promise<void>((r) => (go = r));
      return real(a);
    });
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    await userEvent.type(noteBox(), "Een stad");
    await userEvent.dblClick(within(bar).getByRole("button", { name: "Save" }));
    go();
    await screen.findByRole("dialog", { name: "Highlight" });
    expect(add).toHaveBeenCalledTimes(1);
  });

  /** The next save of a note waits until `go`, and then does what `end` says. */
  function slow(services: AppServices, name: "addAnnotation" | "setAnnotationNote") {
    let go = () => {};
    const real = (services[name] as (...a: unknown[]) => Promise<unknown>).bind(services);
    const spy = vi.spyOn(services, name).mockImplementation((async (...a: unknown[]) => {
      await new Promise<void>((r) => (go = r));
      return real(...a);
    }) as never);
    return { spy, go: () => act(async () => go()) };
  }
  const noteOn = async (text: string, bar = "Selection") => {
    await holdOn(word(text));
    const open = await screen.findByRole("dialog", { name: bar });
    await userEvent.click(within(open).getByRole("button", { name: /^(Edit n|N)ote$/ }));
    return open;
  };
  const save = (bar: HTMLElement) =>
    userEvent.click(within(bar).getByRole("button", { name: "Save" }));

  it("while a new note is saved its field takes no more words (I1)", async () => {
    const { services } = await open([]);
    const { go } = slow(services, "addAnnotation");
    const bar = await noteOn("Utrecht");
    await userEvent.type(noteBox(), "Een");
    await save(bar);
    await userEvent.type(noteBox(), " twee");
    expect(noteBox()).toHaveValue("Een");
    await go();
    const hl = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(hl).getByText("Een")).toBeInTheDocument();
  });

  it("while an edited note is saved its field takes no more words, and after a failure it does (I1)", async () => {
    const { services } = await open([{ quote: "mijn zus op", note: "Oud" }]);
    let fail = () => {};
    vi.spyOn(services, "setAnnotationNote").mockImplementationOnce(
      () => new Promise((_, no) => (fail = () => no(new Error("The disk is full.")))),
    );
    const bar = await noteOn("zus", "Highlight");
    await userEvent.type(noteBox(), " A");
    await save(bar);
    await userEvent.type(noteBox(), "B");
    expect(noteBox()).toHaveValue("Oud A");
    await act(async () => fail());
    await screen.findByText("The highlight could not be saved.");
    await userEvent.type(noteBox(), "B");
    expect(noteBox()).toHaveValue("Oud AB");
  });

  it("a color pressed while the note is saved makes no second highlight (I2)", async () => {
    const { services } = await open([]);
    const { spy, go } = slow(services, "addAnnotation");
    const bar = await noteOn("Utrecht");
    await userEvent.type(noteBox(), "Een stad");
    await save(bar);
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in blue" }));
    await go();
    await screen.findByRole("dialog", { name: "Highlight" });
    expect(spy).toHaveBeenCalledTimes(1);
    expect(boxes()).toEqual(["yellow"]);
  });

  it("a note saved after other words were selected leaves those selected (M2)", async () => {
    const { services } = await open([]);
    const { go } = slow(services, "addAnnotation");
    const bar = await noteOn("Utrecht");
    await userEvent.type(noteBox(), "Een stad");
    await save(bar);
    await holdOn(word("zus"));
    await go();
    await waitFor(() => expect(boxes()).toEqual(["yellow"]));
    expect(screen.getByRole("dialog", { name: "Selection" })).toBeInTheDocument();
    expect(screen.queryByRole("dialog", { name: "Highlight" })).toBeNull();
  });

  it("a note closed unsaved stands there again when it opens, until Cancel (I3)", async () => {
    const { services } = await open([]);
    await noteOn("Utrecht");
    await userEvent.type(noteBox(), "Een stad");
    // The note's pane first, then the bar.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Selection" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull());
    expect(await services.annotations!(TEXT)).toEqual([]);
    const bar = await noteOn("Utrecht");
    expect(noteBox()).toHaveValue("Een stad");
    await userEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
    await userEvent.click(within(bar).getByRole("button", { name: "Note" }));
    expect(noteBox()).toHaveValue("");
  });

  it("a note that could not be saved after its bar was closed is there when it opens again (I3)", async () => {
    const { services } = await open([]);
    let fail = () => {};
    vi.spyOn(services, "addAnnotation").mockImplementationOnce(
      () => new Promise((_, no) => (fail = () => no(new Error("The disk is full.")))),
    );
    const bar = await noteOn("Utrecht");
    await userEvent.type(noteBox(), "Een stad");
    await save(bar);
    // Cancel while it is saved only closes the field.
    await userEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
    await userEvent.keyboard("{Escape}");
    await act(async () => fail());
    await screen.findByText("The highlight could not be saved.");
    const again = await noteOn("Utrecht");
    expect(noteBox()).toHaveValue("Een stad");
    await save(again);
    await screen.findByRole("dialog", { name: "Highlight" });
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Een stad"]);
  });

  it("an edit closed unsaved is there when Edit note opens again, and the bar shows the saved note (I3)", async () => {
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await noteOn("zus", "Highlight");
    await userEvent.type(noteBox(), " en lief");
    // The note's pane first, then the bar.
    await userEvent.keyboard("{Escape}");
    expect(screen.queryByRole("textbox", { name: "Note" })).toBeNull();
    expect(screen.getByRole("dialog", { name: "Highlight" })).toBeInTheDocument();
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Highlight" })).toBeNull());
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(bar).getByText("Mooi")).toBeInTheDocument();
    await userEvent.click(within(bar).getByRole("button", { name: "Edit note" }));
    expect(noteBox()).toHaveValue("Mooi en lief");
  });

  it("a note on a highlight another device removed says so, and the text stays to save (M1)", async () => {
    const { services, ids } = await open([{ quote: "Utrecht", note: "Mooi" }]);
    const bar = await noteOn("Utrecht", "Highlight");
    await userEvent.type(noteBox(), " en lief");
    await services.removeAnnotation!(ids[0]!);
    await save(bar);
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    const sel = await screen.findByRole("dialog", { name: "Selection" });
    expect(noteBox()).toHaveValue("Mooi en lief");
    await save(sel);
    await screen.findByRole("dialog", { name: "Highlight" });
    expect((await services.annotations!(TEXT)).map((a) => a.note)).toEqual(["Mooi en lief"]);
  });

  it("a removal that failed says so, and does not say that the highlight was removed", async () => {
    const { services } = await open([{ quote: "mijn zus op", note: "Mooi" }]);
    vi.spyOn(services, "removeAnnotation").mockRejectedValueOnce(new Error("The disk is full."));
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Remove the highlight" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("You removed the highlight.")).toBeNull());
    expect(boxes()).toEqual(["yellow", "yellow", "yellow"]);
  });

  it("an edited note that could not be saved says so, and what was typed stays", async () => {
    const { services } = await open([{ quote: "mijn zus op", note: "Mooi" }]);
    vi.spyOn(services, "setAnnotationNote").mockRejectedValueOnce(new Error("The disk is full."));
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Edit note" }));
    await userEvent.type(noteBox(), " en lief");
    await userEvent.click(within(bar).getByRole("button", { name: "Save" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    expect(noteBox()).toHaveValue("Mooi en lief");
    // Cancel: the note as it is saved.
    await userEvent.click(within(bar).getByRole("button", { name: "Cancel" }));
    expect(within(bar).getByText("Mooi")).toBeInTheDocument();
  });

  it("another color that could not be saved says so, and the highlight keeps the one it had", async () => {
    const { services } = await open([{ quote: "mijn zus op" }]);
    vi.spyOn(services, "setAnnotationColor").mockRejectedValueOnce(new Error("The disk is full."));
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Highlight in green" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
    await waitFor(() => expect(boxes()).toEqual(["yellow", "yellow", "yellow"]));
  });

  it("an Undo that could not be saved says so", async () => {
    const { services } = await open([{ quote: "mijn zus op", note: "Mooi" }]);
    vi.spyOn(services, "restoreAnnotation").mockRejectedValueOnce(new Error("The disk is full."));
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    await userEvent.click(within(bar).getByRole("button", { name: "Remove the highlight" }));
    await userEvent.click(await screen.findByRole("button", { name: "Undo" }));
    expect(await screen.findByText("The highlight could not be saved.")).toBeInTheDocument();
  });

  it("the highlight whose bar is open has an edge, and loses it with the bar (RD-23)", async () => {
    await open([{ quote: "mijn zus op" }, { quote: "Utrecht", color: "blue" }]);
    const held = () =>
      [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box[data-held]")].map(
        (b) => b.dataset["c"],
      );
    expect(held()).toEqual([]);
    await holdOn(word("zus"));
    await screen.findByRole("dialog", { name: "Highlight" });
    await waitFor(() => expect(held()).toEqual(["yellow", "yellow", "yellow"]));
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(held()).toEqual([]));
  });

  it("an open bar has the focus itself: no color looks chosen on a fresh selection", async () => {
    await open([]);
    await holdOn(word("Utrecht"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await waitFor(() => expect(document.activeElement).toBe(bar));
    await userEvent.tab();
    expect(document.activeElement).toBe(
      within(bar).getByRole("button", { name: "Highlight in yellow" }),
    );
  });

  it("a note takes the direction of what is written in it", async () => {
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await userEvent.click(marks()[0]!);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    expect(within(bar).getByText("Mooi")).toHaveAttribute("dir", "auto");
    await userEvent.click(within(bar).getByRole("button", { name: "Edit note" }));
    expect(noteBox()).toHaveAttribute("dir", "auto");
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

  it("Note controls the note's pane, and a highlight's bar is described by its note", async () => {
    await open([{ quote: "mijn zus op", note: "Mooi" }]);
    await userEvent.click(marks()[0]!);
    const bar = await screen.findByRole("dialog", { name: "Highlight" });
    // Opened from its mark, the bar reads out its note.
    expect(bar).toHaveAccessibleDescription("Mooi");
    const edit = within(bar).getByRole("button", { name: "Edit note" });
    await userEvent.click(edit);
    const pane = noteBox().closest(".note-pane")!;
    expect(pane.id).not.toBe("");
    expect(edit).toHaveAttribute("aria-controls", pane.id);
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
