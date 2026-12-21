/**
 * The Highlights tab: highlights and notes in text order under their headings, the jump, and the
 * highlights the text no longer holds.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation, HighlightColor } from "@app/db";
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import {
  fakeBookLayout,
  fakeFlowLayout,
  firstWordInView,
  flowScroller,
  flowWord,
  LINE,
  WORD_JUMP_DOWN,
} from "../fakeFlowLayout.js";
import { currentDevice } from "../../../platform/index.js";
import { saveFile } from "../../../saveFile.js";
import { HighlightsTab } from "./HighlightsTab.js";

vi.mock("../../../saveFile.js", () => ({ saveFile: vi.fn() }));
vi.mock("../../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const SLOW = { timeout: 4000 };

// «Kop een» at 0, «Kop twee» at 40; the words are where `content` has them.
const CONTENT =
  "Begin hier.\n\nKop een\n\nDe kat slaapt.\n\n" + "Kop twee\n\nDe hond rent. De vogel zingt.";
const OUTLINE: OutlineEntry[] = [
  { level: 2, text: "Kop een", char: CONTENT.indexOf("Kop een") },
  { level: 2, text: "Kop twee", char: CONTENT.indexOf("Kop twee") },
];

let n = 0;
/** A highlight on `quote` where `content` has it (or at `start`, for a quote it lost). */
function hl(
  quote: string,
  opts: { color?: HighlightColor; note?: string; start?: number; content?: string } = {},
): Annotation {
  const start = opts.start ?? (opts.content ?? CONTENT).indexOf(quote);
  return {
    annId: `h${n++}`,
    textId: "t",
    kind: "highlight",
    start,
    end: start + quote.length,
    segment: 0,
    quote,
    color: opts.color ?? "yellow",
    ...(opts.note ? { note: opts.note } : {}),
    createdAt: n,
  };
}

function tab(props: Partial<React.ComponentProps<typeof HighlightsTab>> = {}) {
  const onJump = vi.fn();
  render(
    <HighlightsTab
      outline={OUTLINE}
      highlights={[]}
      content={CONTENT}
      lang="nl"
      onJump={onJump}
      {...props}
    />,
  );
  return { onJump };
}

/** The list as read: group headings and rows, in order. */
const listed = () =>
  [...document.querySelectorAll<HTMLElement>(".hl-group, .hl-item")].map((r) =>
    r.classList.contains("hl-group")
      ? `# ${r.textContent}`
      : r.querySelector(".hl-quote")!.textContent!,
  );

describe("HighlightsTab", () => {
  it("lists highlights in text order under their headings; those before the first at the top", () => {
    tab({
      highlights: [hl("De vogel zingt"), hl("kat"), hl("Begin"), hl("De hond")],
    });
    expect(listed()).toEqual([
      "Begin",
      "# Kop een",
      "kat",
      "# Kop twee",
      "De hond",
      "De vogel zingt",
    ]);
  });

  it("a heading with no highlights is not listed", () => {
    tab({ highlights: [hl("De hond")] });
    expect(listed()).toEqual(["# Kop twee", "De hond"]);
  });

  it("each row shows its quote in its color, and its note", () => {
    tab({ highlights: [hl("kat", { color: "green", note: "Een dier" }), hl("De hond")] });
    const [cat, dog] = document.querySelectorAll<HTMLElement>(".hl-item");
    expect(cat!.querySelector("mark")).toHaveAttribute("data-c", "green");
    expect(cat!.querySelector("mark")).toHaveTextContent("kat");
    expect(within(cat!).getByText("Een dier")).toBeInTheDocument();
    expect(dog!.querySelector("mark")).toHaveAttribute("data-c", "yellow");
    expect(dog!.querySelector(".hl-note")).toBeNull();
  });

  it("a row's name keeps the quote and the note apart for a screen reader", () => {
    tab({
      highlights: [hl("De hond", { note: "Een dier" }), hl("De vogel zingt.", { note: "Mooi" })],
    });
    expect(screen.getByRole("button", { name: "De hond. Note: Een dier" })).toBeInTheDocument();
    // A quote with its own full stop gets no second one.
    expect(screen.getByRole("button", { name: "De vogel zingt. Note: Mooi" })).toBeInTheDocument();
    // Nothing new to see: the words that part them are for a screen reader only.
    const row = screen.getByRole("button", { name: "De hond. Note: Een dier" });
    expect(row).toHaveTextContent(/^De hondEen dier$/);
  });

  it("quotes are in the text's language; notes are not", () => {
    tab({ highlights: [hl("kat", { note: "A cat" })] });
    expect(document.querySelector(".hl-quote")).toHaveAttribute("lang", "nl");
    expect(document.querySelector(".hl-note")).not.toHaveAttribute("lang");
  });

  it("a tap on a row jumps to its highlight", async () => {
    const { onJump } = tab({ highlights: [hl("De hond")] });
    await userEvent.click(screen.getByRole("button", { name: /De hond/ }));
    expect(onJump).toHaveBeenCalledWith(CONTENT.indexOf("De hond"));
  });

  it("orders by where each highlight is now, not where it was saved", () => {
    // Saved before «kat», but the text now has «De vogel» after it.
    tab({ highlights: [hl("kat"), hl("De vogel zingt", { start: 0 })] });
    expect(listed()).toEqual(["# Kop een", "kat", "# Kop twee", "De vogel zingt"]);
  });

  it("a quote that moved jumps to its new place, under its new heading", async () => {
    // Saved where the older text had it, 12 characters on from where it is now.
    const moved = hl("De hond", { start: CONTENT.indexOf("De hond") + 12 });
    const { onJump } = tab({ highlights: [moved] });
    expect(listed()).toEqual(["# Kop twee", "De hond"]);
    await userEvent.click(screen.getByRole("button", { name: /De hond/ }));
    expect(onJump).toHaveBeenCalledWith(CONTENT.indexOf("De hond"));
  });

  it("quotes the text no longer holds go last, under one group, with no jump", () => {
    const { onJump } = tab({
      highlights: [
        hl("De muis piept", { start: CONTENT.indexOf("Begin"), note: "Weg" }),
        hl("De hond"),
        hl("De uil", { start: CONTENT.indexOf("kat") }),
        hl("kat"),
      ],
    });
    expect(listed()).toEqual([
      "# Kop een",
      "kat",
      "# Kop twee",
      "De hond",
      "# These words are no longer in the text.",
      "De muis piept",
      "De uil",
    ]);
    const lost = document.querySelectorAll<HTMLElement>(".hl-item")[2]!;
    expect(within(lost).getByText("Weg")).toBeInTheDocument();
    expect(lost.tagName).not.toBe("BUTTON");
    expect(within(lost).queryByRole("button")).toBeNull();
    expect(screen.queryByRole("button", { name: /De muis|De uil/ })).toBeNull();
    expect(screen.getAllByRole("button")).toHaveLength(2);
    expect(onJump).not.toHaveBeenCalled();
  });

  it("only quotes the text no longer holds: the one group", () => {
    tab({ highlights: [hl("De muis piept", { start: 3 })] });
    expect(listed()).toEqual(["# These words are no longer in the text.", "De muis piept"]);
  });

  it("bookmarks are not listed", () => {
    const bookmark: Annotation = { ...hl("Kop een"), kind: "bookmark", end: OUTLINE[0]!.char };
    delete bookmark.color;
    tab({ highlights: [bookmark, hl("kat")] });
    expect(listed()).toEqual(["# Kop een", "kat"]);
  });

  it("says how many highlights there are and how many have a note", () => {
    const count = () => document.querySelector(".hl-count")?.textContent;
    const cases: [Annotation[], string][] = [
      [[hl("kat")], "You have 1 highlight."],
      [[hl("kat", { note: "x" })], "You have 1 highlight, and it has a note."],
      [[hl("kat"), hl("De hond")], "You have 2 highlights."],
      [
        [hl("kat", { note: "x" }), hl("De hond")],
        "You have 2 highlights, and 1 of them has a note.",
      ],
      [
        [hl("kat", { note: "x" }), hl("De hond", { note: "y" }), hl("Begin")],
        "You have 3 highlights, and 2 of them have a note.",
      ],
      [
        [hl("kat", { note: "x" }), hl("De hond", { note: "y" })],
        "You have 2 highlights, and all of them have a note.",
      ],
    ];
    for (const [highlights, line] of cases) {
      const r = render(
        <HighlightsTab
          outline={OUTLINE}
          highlights={highlights}
          content={CONTENT}
          lang="nl"
          onJump={() => {}}
        />,
      );
      expect(count()).toBe(line);
      r.unmount();
    }
  });

  it("no highlights: one line says how to make one, and no count", () => {
    tab({ highlights: [] });
    expect(
      screen.getByText("Press and hold a word to highlight it or to add a note."),
    ).toBeInTheDocument();
    expect(document.querySelector(".hl-count")).toBeNull();
    expect(document.querySelector(".hl-group")).toBeNull();
  });

  it("with no highlights the footer has the whole row, so its line starts where the hint does", () => {
    tab({ highlights: [], footer: <span className="hl-export-none">Nothing yet.</span> });
    expect(document.querySelector(".hl-count-space")).toBeNull();
    expect(document.querySelector(".hl-tools")?.firstElementChild).toHaveTextContent(
      "Nothing yet.",
    );
  });

  it("shows the footer it is given, with or without highlights", () => {
    const { unmount } = render(
      <HighlightsTab
        outline={OUTLINE}
        highlights={[]}
        content={CONTENT}
        lang="nl"
        onJump={() => {}}
        footer={<button type="button">Export</button>}
      />,
    );
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
    unmount();
    tab({ highlights: [hl("kat")], footer: <button type="button">Export</button> });
    expect(screen.getByRole("button", { name: "Export" })).toBeInTheDocument();
  });
});

describe("Highlights in the reader", () => {
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  let restoreLayout = () => {};
  beforeEach(() => {
    localStorage.clear();
    vi.mocked(saveFile).mockClear();
  });
  afterEach(() => {
    vi.mocked(currentDevice).mockRestore();
    restoreLayout();
    restoreLayout = () => {};
    vi.unstubAllGlobals();
  });

  const EVIDENCE = [
    "recordLookup",
    "recordClozeAnswer",
    "markKnown",
    "setWordState",
    "addAnnotation",
    "removeAnnotation",
    "restoreAnnotation",
    "setAnnotationNote",
    "setAnnotationColor",
  ];
  const noting = (calls: string[]) => (s: AppServices) =>
    new Proxy(s, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function") return v;
        return (...args: unknown[]) => {
          calls.push(String(key));
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });

  async function open(quotes: { quote: string; note?: string }[], calls: string[] = []) {
    const base = createMockServices({ latencyMs: 0, demoLibrary: true });
    const content = (await base.getReading("t-trein"))!.text.content;
    for (const { quote, note } of quotes) {
      const start = content.indexOf(quote);
      await base.addAnnotation!({
        textId: "t-trein",
        kind: "highlight",
        start,
        end: start + quote.length,
        segment: 0,
        quote,
        color: "blue",
        ...(note ? { note } : {}),
      });
    }
    render(
      <App
        services={noting(calls)(base)}
        history={createMemoryHistory({ initialEntries: ["/read/t-trein"] })}
      />,
    );
    await screen.findAllByRole("button", { name: "Contents" }, SLOW);
    return { services: base, content };
  }
  const panel = () => screen.getByRole("complementary", { name: "Contents" });

  it("the second tab lists the text's highlights; a tap scrolls to one, flashes it and saves the place", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: false,
      media: q,
      addEventListener() {},
      removeEventListener() {},
      addListener() {},
      removeListener() {},
    }));
    restoreLayout = fakeFlowLayout();
    const calls: string[] = [];
    const { services, content } = await open(
      [{ quote: "Veel mensen", note: "Many people" }, { quote: "een boek" }],
      calls,
    );
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    // The tab shows how many there are.
    await userEvent.click(within(panel()).getByRole("tab", { name: "Highlights 2" }));
    await waitFor(() =>
      expect(listed()).toEqual(["# De reis", "een boek", "# Het station", "Veel mensen"]),
    );
    expect(within(panel()).getByText("Many people")).toBeInTheDocument();
    calls.length = 0;
    await userEvent.click(within(panel()).getByRole("button", { name: /Veel mensen/ }));
    // The highlight goes 30% down the view (Pavlo's ruling, 21 Dec: as the mock).
    const veel = flowWord("Veel");
    expect(flowScroller().scrollTop).toBe(Number(veel.dataset["i"]) * LINE - WORD_JUMP_DOWN);
    expect(veel.closest("p")).toHaveClass("reader-flash");
    // The place saved is the first word on screen, as after any move in Scroll.
    const at = content.indexOf("Veel mensen");
    const first = content.lastIndexOf(firstWordInView().textContent!, at);
    expect(first).toBeLessThan(at);
    await waitFor(
      async () => expect((await services.getReading("t-trein"))?.text.place?.char).toBe(first),
      SLOW,
    );
    expect(calls.filter((c) => EVIDENCE.includes(c))).toEqual([]);
  });

  it("opened again on Highlights, the focus goes to the first row that jumps", async () => {
    await open([{ quote: "een boek" }]);
    const button = document.querySelector<HTMLElement>(".rbar-contents--desk")!;
    await userEvent.click(button);
    await userEvent.click(within(panel()).getByRole("tab", { name: "Highlights 1" }));
    await waitFor(() => expect(listed()).toEqual(["# De reis", "een boek"]));
    await userEvent.keyboard("{Escape}");
    await waitFor(() =>
      expect(document.getElementById("reader-contents")).not.toHaveAttribute("data-open"),
    );
    await userEvent.click(button);
    await waitFor(() =>
      expect(document.activeElement).toBe(
        within(panel()).getByRole("button", { name: /een boek/ }),
      ),
    );
  });

  it("Book: a highlight at a paragraph's start goes to the page that shows it, not the paragraph's bookmark page", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restoreLayout = fakeBookLayout();
    // Paragraphs of 2, 8 and 8 words, four words a screen: «huis» starts on page 1 (words 2-3)
    // and runs on, so its bookmark page is 2.
    const words = ["boom", "huis", "kat"];
    const content = [2, 8, 8]
      .map((n, p) => Array<string>(n).fill(words[p]!).join(" "))
      .join("\n\n");
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Drie alinea's",
      content,
      ref: "story:highlights",
    });
    const start = content.indexOf("huis");
    await services.addAnnotation!({
      textId: id,
      kind: "highlight",
      start,
      end: start + "huis huis".length,
      segment: 0,
      quote: "huis huis",
      color: "yellow",
    });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    await screen.findAllByRole("button", { name: "Contents" }, SLOW);
    const pageLine = () => document.querySelector(".book-left")!.textContent!;
    await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of/), SLOW);
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await userEvent.click(within(panel()).getByRole("tab", { name: "Highlights 1" }));
    // The bookmark rule would take the paragraph to page 2; the highlight's words are on page 1.
    await userEvent.click(within(panel()).getByRole("button", { name: /huis huis/ }));
    await new Promise((r) => setTimeout(r, 300));
    await waitFor(() => expect(pageLine()).toMatch(/^Page 1 of/));
  });

  it("Export sits in the top row and saves the highlights under the headings the reader shows", async () => {
    await open([{ quote: "Veel mensen", note: "Many people" }, { quote: "een boek" }]);
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await userEvent.click(within(panel()).getByRole("tab", { name: "Highlights 2" }));
    const row = panel().querySelector<HTMLElement>(".hl-tools")!;
    await userEvent.click(within(row).getByRole("button", { name: "Export" }));
    expect(saveFile).toHaveBeenCalledTimes(1);
    const [md, name, type] = vi.mocked(saveFile).mock.calls[0]!;
    expect(name).toBe("Met de trein - notes.md");
    expect(type).toBe("text/markdown");
    expect(md).toContain(
      "## De reis\n\n> een boek\n\n## Het station\n\n> Veel mensen\n\nMany people\n",
    );
  });

  it("the Android app has no Export (it cannot save the file there yet), and no empty top row", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    await open([]);
    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await userEvent.click(within(panel()).getByRole("tab", { name: /^Highlights/ }));
    expect(
      await within(panel()).findByText("Press and hold a word to highlight it or to add a note."),
    ).toBeInTheDocument();
    expect(within(panel()).queryByRole("button", { name: "Export" })).toBeNull();
    expect(panel().querySelector(".hl-tools")).toBeNull();
  });
});
