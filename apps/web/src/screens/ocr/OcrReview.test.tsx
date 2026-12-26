import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { CarefulChange, CarefulOutcome } from "@app/ai";
import type { LeftOutBlock, OcrBlock, OcrFlag } from "@app/nlp-client";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import {
  type ReviewLayout,
  type ReviewState,
  initReview,
  reviewOutline,
  reviewText,
} from "../../services/ocrReview.js";
import { reasonLabel } from "./LeftOut.js";
import type { MenuItem } from "../library/MenuButton.js";
import { OcrReview } from "./OcrReview.js";

afterEach(() => vi.restoreAllMocks());

function Pages({ flags = [] }: { flags?: OcrFlag[] }) {
  const [value, setValue] = useState(() => initReview("Een zin over het huis.", flags));
  return (
    <OcrReview
      value={value}
      onChange={setValue}
      pages={[1, 2]}
      image={(n) => ({ src: "p" + n, width: 10, height: 14 })}
      actions={null}
    />
  );
}

describe("OcrReview pages", () => {
  it("shows the original beside the text with no words to check", () => {
    render(<Pages />);
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p1");
    expect(screen.getByRole("status")).toHaveTextContent("Nothing to check.");
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
  });

  it("the picture's scroll area takes keyboard focus and is named by its page", async () => {
    const user = userEvent.setup();
    render(<Pages />);
    const area = screen.getByRole("region", { name: "Photo of page 1" });
    expect(area).toHaveClass("ocr-page");
    area.focus();
    expect(area).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("region", { name: "Photo of page 2" })).toHaveAttribute(
      "tabindex",
      "0",
    );
  });

  it("pages through the original", async () => {
    const user = userEvent.setup();
    render(<Pages />);
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p2");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Next page" })).toBeDisabled();
  });

  it("choosing a flag on page 2 shows page 2", async () => {
    const user = userEvent.setup();
    const flag: OcrFlag = {
      start: 4,
      end: 7,
      word: "zin",
      reason: "unknown",
      conf: 0.5,
      suggestions: [],
      box: { page: 2, x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
    };
    render(<Pages flags={[flag]} />);
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p2");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p1");
    await user.click(screen.getByRole("button", { name: "zin" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p2");
  });

  it("the word to correct is selected as its box opens, not a frame later", async () => {
    // A frame that comes late (a loaded device): it would select the letters typed so far.
    const raf = window.requestAnimationFrame;
    window.requestAnimationFrame = () => 0;
    try {
      const user = userEvent.setup();
      const flag: OcrFlag = {
        start: 4,
        end: 7,
        word: "zin",
        reason: "unknown",
        conf: 0.5,
        suggestions: ["zon"],
        box: { page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
      };
      render(<Pages flags={[flag]} />);
      const selected = () => {
        const box = screen.getByLabelText<HTMLInputElement>("Correct word");
        return [box.value, box.selectionStart, box.selectionEnd];
      };
      await user.keyboard("e");
      expect(selected()).toEqual(["zin", 0, 3]);
      await user.click(screen.getByRole("button", { name: "Cancel" }));
      await user.click(screen.getByRole("button", { name: "Edit" }));
      expect(selected()).toEqual(["zin", 0, 3]);
    } finally {
      window.requestAnimationFrame = raf;
    }
  });

  it("keeps the page in view after the learner edits the whole text", async () => {
    const user = userEvent.setup();
    function Edit() {
      const [value, setValue] = useState(() => initReview("Een zin over het huis.", []));
      return (
        <OcrReview
          value={value}
          onChange={setValue}
          pages={[1, 2]}
          image={(n) => ({ src: "p" + n, width: 10, height: 14 })}
          allowTextEdit
          actions={null}
        />
      );
    }
    render(<Edit />);
    await user.click(screen.getByRole("button", { name: "Next page" }));
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit the whole text" }));
    await user.type(screen.getByLabelText("Recognized text"), " Nog een zin.");
    await user.click(screen.getByRole("button", { name: "Done editing" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p2");
    expect(screen.getByText("Page 2 of 2")).toBeInTheDocument();
  });

  it("names the real page number, also of a page with no picture", async () => {
    const user = userEvent.setup();
    const flag: OcrFlag = {
      start: 4,
      end: 7,
      word: "zin",
      reason: "unknown",
      conf: 0.5,
      suggestions: [],
      box: { page: 3, x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
    };
    render(
      <OcrReview
        value={initReview("Een zin over het huis.", [flag])}
        onChange={() => {}}
        pages={[2, 3, 4]}
        image={(n) => (n === 3 ? null : { src: "p" + n, width: 10, height: 14 })}
        actions={null}
      />,
    );
    expect(screen.getByText("Page 3, 2 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: "The scanned page" })).toBeNull();
    expect(screen.getByText("The photo of this page could not be loaded.")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Previous page" }));
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p2");
    expect(screen.getByText("Page 2, 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Previous page" })).toBeDisabled();
  });

  it("counts the pages of this check when they are not 1 to N", () => {
    render(
      <OcrReview
        value={initReview("Tekst.", [])}
        onChange={() => {}}
        pages={[12, 13]}
        image={(n) => ({ src: "p" + n, width: 10, height: 14 })}
        actions={null}
      />,
    );
    expect(screen.getByText("Page 12, 1 of 2")).toBeInTheDocument();
  });

  it("paging chooses the first word on that page, and shows no scan of a word on another page", async () => {
    const user = userEvent.setup();
    const at = (start: number, word: string, page: number): OcrFlag => ({
      start,
      end: start + word.length,
      word,
      reason: "unknown",
      conf: 0.5,
      suggestions: [],
      box: { page, x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
    });
    render(
      <OcrReview
        value={initReview("Een zin over het huis.", [at(4, "zin", 1), at(17, "huis", 2)])}
        onChange={() => {}}
        pages={[1, 2, 3]}
        image={(n) => ({ src: "p" + n, width: 10, height: 14 })}
        actions={null}
      />,
    );
    expect(screen.getByRole("img", { name: "The scan of “zin”" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByRole("button", { name: "huis", pressed: true })).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "The scan of “huis”" }).getAttribute("style")).toContain(
      "p2",
    );
    // Page 3 has no words to check: the chosen word stays, without a scan from page 2.
    await user.click(screen.getByRole("button", { name: "Next page" }));
    expect(screen.getByText("Page 3 of 3")).toBeInTheDocument();
    expect(screen.queryByRole("img", { name: /The scan of/ })).toBeNull();
    // Choosing a word turns the pager to its page.
    await user.click(screen.getByRole("button", { name: "zin" }));
    expect(screen.getByText("Page 1 of 3")).toBeInTheDocument();
    expect(screen.getByRole("img", { name: "The scanned page" })).toHaveAttribute("src", "p1");
    expect(screen.getByRole("img", { name: "The scan of “zin”" })).toBeInTheDocument();
  });

  it("keeps the pager while a page's photo loads", () => {
    render(
      <OcrReview
        value={initReview("Tekst.", [])}
        onChange={() => {}}
        pages={[1, 2]}
        image={() => undefined}
        actions={null}
      />,
    );
    expect(screen.queryByRole("img", { name: "The scanned page" })).toBeNull();
    expect(screen.getByText("Page 1 of 2")).toBeInTheDocument();
  });

  it("a single page has no pager", () => {
    const [value] = [initReview("Tekst.", [])];
    render(
      <OcrReview
        value={value}
        onChange={() => {}}
        image={() => ({ src: "p1", width: 10, height: 14 })}
        actions={null}
      />,
    );
    expect(screen.queryByRole("button", { name: "Next page" })).toBeNull();
  });
});

/** A window with the layout of a phone, where Add text has tabs. */
function onAPhone() {
  const real = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...real(q), matches: q.includes("max-width: 699px") }) as MediaQueryList,
  );
}

async function toReview(layout: "computer" | "phone" = "computer") {
  if (layout === "phone") onAPhone();
  const services = createMockServices({ latencyMs: 0 });
  const history = createMemoryHistory({ initialEntries: ["/import"] });
  render(<App services={services} history={history} />);
  const user = userEvent.setup();
  const photo = new File(["x"], "page.jpg", { type: "image/jpeg" });
  if (layout === "phone") {
    await user.click(await screen.findByRole("tab", { name: "Photo" }));
    await user.upload(screen.getByLabelText("Choose a photo or drop it here"), photo);
  } else {
    // A computer has one sheet, without tabs.
    await user.upload(await screen.findByLabelText("Choose a file"), photo);
  }
  await user.click(screen.getByRole("button", { name: "Add text" }));
  await screen.findByRole("heading", { name: "Check the text" });
  return { services, history, user };
}

describe("OCR review in Import", () => {
  it.each(["computer", "phone"] as const)(
    "fixes words by keyboard and by Accept all, then imports the corrected text, on a %s",
    async (layout) => {
      const { services, history, user } = await toReview(layout);
      expect(screen.getByRole("status")).toHaveTextContent("4 words to check");
      // The first flagged word is chosen: take its first suggestion with "1".
      expect(screen.getByRole("button", { name: "hu1s", pressed: true })).toBeInTheDocument();
      await user.keyboard("1");
      expect(screen.getByRole("status")).toHaveTextContent("3 words to check");
      // Now "rnaakt" is chosen; move on to "soep" and keep it.
      await user.keyboard("{ArrowRight}");
      expect(screen.getByRole("button", { name: "soep", pressed: true })).toBeInTheDocument();
      await user.keyboard("k");
      await user.click(screen.getByRole("button", { name: "Menu of this text" }));
      await user.click(await screen.findByRole("menuitem", { name: "Accept all suggestions" }));
      expect(screen.getByRole("status")).toHaveTextContent("All 4 words checked.");
      // The back link above the title is also "Add text": press the one beside Cancel.
      const checkActions = screen.getByRole("button", { name: "Cancel" }).parentElement!;
      await user.click(within(checkActions).getByRole("button", { name: "Add text" }));
      await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
      const id = history.location.pathname.split("/").pop() ?? "";
      const view = await services.getReading(id);
      const text = view?.text.content ?? "";
      expect(text).toContain("voor het huis");
      expect(text).toContain("maakt een grote pot soep");
      expect(text).toContain("onze vrienden");
    },
  );

  it("a scan's check lets the learner mark headings", async () => {
    const { user } = await toReview();
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark headings" }));
    expect(screen.getByRole("region", { name: "Headings" })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Add text" })).toBeInTheDocument();
  });

  it("types a correction and can cancel the import", async () => {
    const { history, user } = await toReview();
    await user.keyboard("e");
    const box = screen.getByLabelText("Correct word");
    await user.clear(box);
    await user.type(box, "huizen{Enter}");
    // A slow CI machine can take over a second to apply the typed word.
    expect(
      await screen.findByRole("button", { name: "huizen" }, { timeout: 5_000 }),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(await screen.findByRole("heading", { name: "Add text" })).toBeInTheDocument();
    expect(history.location.pathname).toBe("/import");
    // Many steps through the whole import: more than the default 5 s on a slow CI machine.
  }, 15_000);
});

/** Two pages: a heading on each, a page number and a footer left out, a caption on page 2. */
const SCAN =
  "Op de markt\n\nWij kochten vis en kaas bij de kraam.\n\nThuis\n\nFoto: de kraam\n\nWe aten de vis met brood.";
const at = (s: string) => SCAN.indexOf(s);
const block = (page: number, s: string, extra: Partial<OcrBlock> = {}): OcrBlock => ({
  page,
  kind: "para",
  text: s,
  offset: at(s),
  ...extra,
});
const leftOut = (page: number, reason: string, s: string, where: number): LeftOutBlock => ({
  page,
  reason,
  text: s,
  at: where,
});
const LAYOUT: ReviewLayout = {
  outline: [
    { level: 1, text: "Op de markt", char: 0 },
    { level: 2, text: "Thuis", char: at("Thuis") },
  ],
  blocks: [
    block(1, "Op de markt", { kind: "title" }),
    block(1, "Wij kochten vis en kaas bij de kraam."),
    block(2, "Thuis", { kind: "heading" }),
    block(2, "Foto: de kraam", { mark: "caption" }),
    block(2, "We aten de vis met brood."),
  ],
  leftOut: [
    leftOut(1, "number", "12", at("Thuis")),
    leftOut(2, "footer", "Uitgeverij Kraam", SCAN.length),
  ],
};

function Check({
  text = SCAN,
  layout = LAYOUT,
  headings = true,
  flags = [],
  actions = null,
  allowTextEdit = false,
  more,
  seen,
}: {
  text?: string;
  layout?: ReviewLayout;
  headings?: boolean;
  flags?: OcrFlag[];
  actions?: React.ReactNode;
  allowTextEdit?: boolean;
  more?: MenuItem[];
  seen?: (s: ReviewState) => void;
}) {
  const [value, setValue] = useState(() => initReview(text, flags, layout));
  return (
    <OcrReview
      value={value}
      onChange={(next) => {
        setValue(next);
        seen?.(next);
      }}
      pages={[1, 2]}
      image={(n) => ({ src: "p" + n, width: 10, height: 14 })}
      headings={headings}
      allowTextEdit={allowTextEdit}
      {...(more ? { more } : {})}
      actions={actions}
    />
  );
}

/** The text the screen shows: the prose without its controls, labels and left-out groups. */
function shown(container: HTMLElement): string {
  const prose = container.querySelector(".ocr-review__prose")!.cloneNode(true) as HTMLElement;
  for (const ui of prose.querySelectorAll("[data-ui]")) ui.remove();
  return prose.textContent ?? "";
}

/** True when `a` comes before `b` in the document. */
const before = (a: Element, b: Element) =>
  Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

describe("OcrReview outline and left-out blocks", () => {
  it("shows the outline above the text and turns a heading into text", async () => {
    const user = userEvent.setup();
    let state: ReviewState | undefined;
    render(<Check seen={(s) => (state = s)} />);
    const outline = screen.getByRole("region", { name: "Headings" });
    const items = within(outline).getAllByRole("listitem");
    expect(items.map((li) => li.textContent)).toEqual([
      expect.stringContaining("Op de markt"),
      expect.stringContaining("Thuis"),
    ]);
    expect(
      before(outline, screen.getByText("Wij kochten vis en kaas bij de kraam.", { exact: false })),
    ).toBe(true);
    await user.click(within(outline).getByRole("button", { name: "“Thuis” is not a heading" }));
    expect(reviewOutline(state!)).toEqual([{ level: 1, text: "Op de markt", char: 0 }]);
    expect(within(outline).getAllByRole("listitem")).toHaveLength(1);
    // The focus stays in the outline.
    expect(outline.contains(document.activeElement)).toBe(true);
    // Back again from the text: each paragraph start has a Heading toggle while marking.
    await user.click(within(outline).getByRole("button", { name: "Mark headings" }));
    const toggle = screen.getByRole("button", { name: "Heading: Thuis" });
    expect(toggle).toHaveAttribute("aria-pressed", "false");
    await user.click(toggle);
    expect(toggle).toHaveAttribute("aria-pressed", "true");
    expect(reviewOutline(state!).map((o) => o.text)).toEqual(["Op de markt", "Thuis"]);
  });

  it("shows left-out blocks struck out under their page and brings one back", async () => {
    const user = userEvent.setup();
    let state: ReviewState | undefined;
    render(<Check seen={(s) => (state = s)} />);
    const page1 = screen.getByRole("group", { name: "Left out of page 1" });
    const page2 = screen.getByRole("group", { name: "Left out of page 2" });
    // Under page 1's text, before page 2's.
    expect(
      before(screen.getByText("Wij kochten vis en kaas bij de kraam.", { exact: false }), page1),
    ).toBe(true);
    expect(before(page1, screen.getByText("We aten de vis met brood.", { exact: false }))).toBe(
      true,
    );
    expect(within(page1).getByText("Page number")).toBeInTheDocument();
    expect(within(page1).getByText("12").closest("s")).not.toBeNull();
    expect(within(page2).getByText("Page footer")).toBeInTheDocument();
    await user.click(within(page1).getByRole("button", { name: "Bring back “12”" }));
    expect(reviewText(state!)).toContain("kraam.\n\n12\n\nThuis");
    // Back in the text at its place; page 1 has nothing left out now.
    expect(screen.queryByRole("group", { name: "Left out of page 1" })).toBeNull();
    const out = screen.getByRole("button", { name: "Leave out “12”" });
    expect(out).toHaveFocus();
    await user.click(out);
    expect(reviewText(state!)).toBe(SCAN);
    expect(
      screen.getByRole("group", { name: "Left out of page 1" }).querySelector("button"),
    ).toHaveFocus();
  });

  it("shows a brought-back block where it goes into the text", async () => {
    const user = userEvent.setup();
    const text = "Op de markt\n\nWij kochten vis.\n\nWe aten soep.";
    let state: ReviewState | undefined;
    const { container } = render(
      <Check
        text={text}
        layout={{
          leftOut: [leftOut(1, "header", "Kookboek", 0), leftOut(1, "number", "12", text.length)],
        }}
        seen={(s) => (state = s)}
      />,
    );
    expect(shown(container)).toBe(text);
    await user.click(screen.getByRole("button", { name: "Bring back “Kookboek”" }));
    // The header goes in at the top of the page, as it is added.
    expect(shown(container)).toBe(reviewText(state!));
    expect(reviewText(state!).startsWith("Kookboek\n\nOp de markt")).toBe(true);
    const group = screen.getByRole("group", { name: /Left out/ });
    expect(group).not.toHaveTextContent("Kookboek");
    expect(group).toHaveTextContent("12");
    await user.click(screen.getByRole("button", { name: "Bring back “12”" }));
    expect(shown(container)).toBe(reviewText(state!));
    expect(screen.queryByRole("group", { name: /Left out/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Leave out “Kookboek”" }));
    expect(shown(container)).toBe(reviewText(state!));
    expect(reviewText(state!)).toBe(text + "\n\n12");
  });

  it("a marked caption can be struck", async () => {
    const user = userEvent.setup();
    let state: ReviewState | undefined;
    render(<Check seen={(s) => (state = s)} />);
    expect(screen.getByText("Caption")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Leave out “Foto: de kraam”" }));
    expect(reviewText(state!)).not.toContain("Foto");
    expect(screen.getByText("Foto: de kraam", { exact: false }).closest("s")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Bring back “Foto: de kraam”" }));
    expect(reviewText(state!)).toBe(SCAN);
  });

  it("a text without blocks shows the screen as before", () => {
    for (const headings of [false, true]) {
      const { container, unmount } = render(<Check layout={{}} headings={headings} />);
      expect(screen.queryByRole("region", { name: "Headings" })).toBeNull();
      expect(screen.queryByRole("group", { name: /Left out/ })).toBeNull();
      expect(screen.queryByRole("button", { name: /^Heading:|Leave out|Bring back/ })).toBeNull();
      expect(container.querySelector(".ocr-review__prose")?.textContent).toBe(SCAN);
      unmount();
    }
  });

  it("a text without blocks can still get headings through the menu", async () => {
    const user = userEvent.setup();
    let state: ReviewState | undefined;
    render(<Check layout={{}} seen={(s) => (state = s)} />);
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark headings" }));
    await user.click(screen.getByRole("button", { name: "Heading: Thuis" }));
    expect(reviewOutline(state!).map((o) => o.text)).toEqual(["Thuis"]);
  });

  it("puts the word to check before the headings, and the headings before the text", () => {
    const flag: OcrFlag = {
      start: SCAN.indexOf("kaas"),
      end: SCAN.indexOf("kaas") + 4,
      word: "kaas",
      reason: "unknown",
      conf: 0.5,
      suggestions: [],
      box: { page: 1, x: 0.1, y: 0.1, w: 0.1, h: 0.05 },
    };
    const { container } = render(<Check flags={[flag]} />);
    const word = screen.getByLabelText("Chosen word");
    const outline = screen.getByRole("region", { name: "Headings" });
    expect(before(word, outline)).toBe(true);
    expect(before(outline, container.querySelector(".ocr-review__prose")!)).toBe(true);
  });

  it("a marked caption offers no Heading toggle", async () => {
    const user = userEvent.setup();
    render(<Check />);
    await user.click(screen.getByRole("button", { name: "Mark headings" }));
    expect(screen.getByRole("button", { name: "Heading: Thuis" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /^Heading: Foto/ })).toBeNull();
  });

  it("a struck caption says it is left out to a screen reader", async () => {
    const user = userEvent.setup();
    render(<Check />);
    await user.click(screen.getByRole("button", { name: "Leave out “Foto: de kraam”" }));
    const mark = screen.getByRole("button", { name: "Bring back “Foto: de kraam”" }).parentElement!;
    expect(within(mark).getByText("Left out:")).toHaveClass("k-sr");
  });

  it("the focus goes to the menu when the headings section goes", async () => {
    const user = userEvent.setup();
    render(<Check layout={{}} />);
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Mark headings" }));
    await user.click(screen.getByRole("button", { name: "Mark headings" }));
    expect(screen.queryByRole("region", { name: "Headings" })).toBeNull();
    expect(screen.getByRole("button", { name: "Menu of this text" })).toHaveFocus();
  });

  it("hides the screen's actions while the whole text is edited", async () => {
    const user = userEvent.setup();
    render(<Check allowTextEdit actions={<button type="button">Add text</button>} />);
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit the whole text" }));
    expect(screen.queryByRole("button", { name: "Add text" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Add text" })).toBeInTheDocument();
  });

  it("offers the screen's menu items only when the whole text is not being edited", async () => {
    const user = userEvent.setup();
    render(<Check allowTextEdit more={[{ label: "Skip review", onSelect: () => {} }]} />);
    const more = screen.getByRole("button", { name: "Menu of this text" });
    await user.click(more);
    await user.click(await screen.findByRole("menuitem", { name: "Edit the whole text" }));
    const still = screen.queryByRole("button", { name: "Menu of this text" });
    if (still) await user.click(still);
    expect(screen.queryByRole("menuitem", { name: "Skip review" })).toBeNull();
  });

  it("says which edge a line at the edge of the page is on", () => {
    const box = (y: number) => ({ page: 1, x: 0.1, y, w: 0.5, h: 0.02 });
    expect(reasonLabel("head", box(0.01))).toBe("Line at the top of the page");
    expect(reasonLabel("head", box(0.97))).toBe("Line at the bottom of the page");
    expect(reasonLabel("head")).toBe("Line at the top or bottom of the page");
  });

  it("every reason the server can give has its own label", () => {
    // server/nlp scan_layout.py REASONS, then the marks of blocks that stay in the text.
    const reasons = [
      "header", "footer", "number", "head", "sideways", "address", "code", "label", "logo", "noise",
      "caption", "footnote", "aside",
    ]; // prettier-ignore
    const labels = reasons.map((r) => reasonLabel(r));
    expect(labels).not.toContain(reasonLabel("something new"));
    expect(new Set(labels).size).toBe(reasons.length);
  });

  it("a reason the app does not know reads Other", () => {
    expect(reasonLabel("something new")).toBe("Other");
  });
});

const DAY = ["Mijn dag", "De kat zat op de rnat.", "Het was een rnooie dag."];
/** A scan of one or more pages, each a list of blocks, joined by blank lines. */
function pagesOf(pages: string[][]): { text: string; blocks: OcrBlock[] } {
  const blocks: OcrBlock[] = [];
  let text = "";
  pages.forEach((parts, k) =>
    parts.forEach((part) => {
      if (text) text += "\n\n";
      blocks.push({ page: k + 1, kind: "para", text: part, offset: text.length });
      text += part;
    }),
  );
  return { text, blocks };
}
const fix = (i: number, block: string, before: string, after: string): CarefulChange => ({
  i,
  op: "fix",
  block,
  blocks: [block],
  before,
  after,
  broughtIn: [after],
});
const done = (changes: CarefulChange[]): CarefulOutcome => ({
  status: "corrected",
  result: { blocks: [], leftOut: [], changes, refused: [], broughtIn: [] },
  ms: 1,
});

describe("OcrReview careful changes", () => {
  it("shows each change with undo", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const careful = [
      { n: 1, outcome: done([fix(0, "2", "rnat", "mat"), fix(1, "3", "rnooie", "mooie")]) },
    ];
    const { container } = render(<Check text={text} layout={{ blocks, careful }} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 AI changes to check");
    // Already in the text, the first one chosen.
    expect(shown(container)).toBe(text.replace("rnat", "mat").replace("rnooie", "mooie"));
    const mat = screen.getByRole("button", { name: "mat: The AI fixed this word.", pressed: true });
    // Chosen, it reads what we read there before.
    expect(mat).toHaveAccessibleDescription("We read “rnat”.");
    const card = screen.getByRole("group", { name: "Chosen AI change" });
    expect(within(card).getByText("The AI fixed this word.")).toBeInTheDocument();
    expect(card).toHaveTextContent("We read “rnat”.");
    await user.click(within(card).getByRole("button", { name: "Undo" }));
    expect(shown(container)).toBe(text.replace("rnooie", "mooie"));
    expect(screen.getByRole("status")).toHaveTextContent("1 AI change to check");
    // On to the next one; Accept keeps it.
    expect(
      screen.getByRole("button", { name: "mooie: The AI fixed this word.", pressed: true }),
    ).toBeInTheDocument();
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Accept",
      }),
    );
    expect(screen.getByRole("status")).not.toHaveTextContent("AI change");
    expect(
      screen.getByRole("button", { name: "mooie: The AI fixed this word. Accepted." }),
    ).toBeInTheDocument();
    // The undone one stays marked and can be redone.
    await user.click(screen.getByRole("button", { name: "rnat: The AI fixed this word. Undone." }));
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Redo",
      }),
    );
    expect(shown(container)).toBe(text.replace("rnat", "mat").replace("rnooie", "mooie"));
  });

  it("shows a block the AI left out struck out, with Bring back", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const drop: CarefulChange = {
      i: 0,
      op: "drop",
      block: "1",
      blocks: ["1"],
      before: DAY[0]!,
      after: "",
      broughtIn: [],
    };
    const { container } = render(
      <Check text={text} layout={{ blocks, careful: [{ n: 1, outcome: done([drop]) }] }} />,
    );
    const struck = container.querySelector(".ocr-review__prose s.ocr-change");
    expect(struck).toHaveTextContent("Mijn dag");
    expect(struck).toHaveAccessibleName("Mijn dag: The AI left this out.");
    // Accept would mean keep it out: the card says so.
    const card = screen.getByRole("group", { name: "Chosen AI change" });
    expect(within(card).getByRole("button", { name: "Leave out" })).toBeInTheDocument();
    expect(within(card).queryByRole("button", { name: "Accept" })).toBeNull();
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Bring back",
      }),
    );
    expect(container.querySelector(".ocr-review__prose s.ocr-change")).toBeNull();
    expect(shown(container)).toBe(text);
    // Undone, its words stay a button to redo it; the paragraph break after them is not one.
    const undone = [...container.querySelectorAll('.ocr-review__prose [data-state="undone"]')];
    expect(undone.map((el) => el.textContent)).toEqual(["Mijn dag"]);
  });

  it("marks brought-in words", () => {
    const { text, blocks } = pagesOf([DAY]);
    const rewrite: CarefulChange = {
      i: 0,
      op: "rewrite",
      block: "3",
      blocks: ["3"],
      before: DAY[2]!,
      after: "Het was een heel mooie dag.",
      broughtIn: ["heel", "mooie"],
    };
    const { container } = render(
      <Check
        text={text}
        layout={{
          blocks,
          careful: [{ n: 1, outcome: done([fix(1, "2", "rnat", "mat"), rewrite]) }],
        }}
      />,
    );
    const marks = [...container.querySelectorAll(".ocr-review__prose .ocr-brought")];
    // The fix's own word is not marked again. Words side by side are one mark: a word for
    // screen readers once, then the words.
    expect(marks.map((m) => m.lastChild?.textContent)).toEqual(["heel mooie"]);
    const sr = [...container.querySelectorAll(".ocr-review__prose .k-sr")];
    expect(sr.map((m) => m.textContent)).toEqual(["added by the AI: "]);
  });

  it("marks the AI's copy of a repeated word, before and after Edit the whole text", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([["de man zag hond."]]);
    const rewrite: CarefulChange = {
      i: 0,
      op: "rewrite",
      block: "1",
      blocks: ["1"],
      before: "de man zag hond.",
      after: "nu ziet de man de hond.",
      broughtIn: ["de", "nu", "ziet"],
    };
    const { container } = render(
      <Check
        text={text}
        allowTextEdit
        layout={{ blocks, careful: [{ n: 1, outcome: done([rewrite]) }] }}
      />,
    );
    /** The text before each mark, and the mark: where the marks sit. */
    const placed = () =>
      [...container.querySelectorAll(".ocr-review__prose .ocr-brought")].map((m) => {
        const prose = container.querySelector(".ocr-review__prose")!;
        const range = document.createRange();
        range.setStart(prose, 0);
        range.setEndBefore(m);
        const clone = range.cloneContents();
        for (const ui of clone.querySelectorAll("[data-ui]")) ui.remove();
        return `${clone.textContent}[${m.lastChild?.textContent}]`;
      });
    expect(placed()).toEqual(["[nu ziet]", "nu ziet de man [de]"]);
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Accept",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    await user.click(await screen.findByRole("menuitem", { name: "Edit the whole text" }));
    await user.click(screen.getByRole("button", { name: "Done editing" }));
    // Kept, the words keep the brought-in mark, one per run.
    expect(placed()).toEqual(["[nu ziet]", "nu ziet de man [de]"]);
  });

  it("says when a page stayed as read", () => {
    const { text, blocks } = pagesOf([["Een zin."], DAY]);
    const careful = [
      { n: 1, outcome: { status: "unchanged", reason: "provider" } as CarefulOutcome },
      { n: 2, outcome: done([fix(0, "2", "rnat", "mat")]) },
    ];
    render(<Check text={text} layout={{ blocks, careful }} />);
    // Page 1 was never checked: the provider failed.
    expect(
      screen.getByText("The AI could not check page 1. It stays as we read it."),
    ).toBeInTheDocument();
    expect(screen.queryByText("The AI left page 1 as we read it.")).toBeNull();
    expect(screen.queryByText(/page 2 as we read it/)).toBeNull();
  });

  it("says when the AI checked a page and left it as read", () => {
    const { text, blocks } = pagesOf([["Een zin."], DAY]);
    const careful = [
      { n: 1, outcome: done([]) },
      { n: 2, outcome: { status: "unchanged", reason: "not-json" } as CarefulOutcome },
    ];
    render(<Check text={text} layout={{ blocks, careful }} />);
    expect(screen.getByText("The AI left page 1 as we read it.")).toBeInTheDocument();
    expect(
      screen.getByText("The AI could not check page 2. It stays as we read it."),
    ).toBeInTheDocument();
  });

  it("shows both readings of a page read again, and the one picked", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([["Een zin."], DAY]);
    const reread: CarefulOutcome = {
      status: "reread",
      ours: [],
      changes: [fix(0, "2", "rnat", "mat")],
      broughtIn: [],
      leftOut: [],
      theirs: [
        { id: "x0", kind: "para", text: "Mijn dag" },
        { id: "x1", kind: "para", text: "De kat zat op de mat." },
        { id: "x2", kind: "para", text: "Het was een mooie zonnige dag." },
      ],
      theirsBroughtIn: ["zonnige"],
      ms: 1,
    };
    const { container } = render(
      <Check text={text} layout={{ blocks, careful: [{ n: 2, outcome: reread }] }} />,
    );
    const both = screen.getByRole("group", { name: "Two readings of page 2" });
    // "mat" stands where we read "rnat": changed, not added. "zonnige" has no word of ours.
    const theirs = both.querySelectorAll(".ocr-readings__col")[1] as HTMLElement;
    const marked = (root: Element, cls: string) =>
      [...root.querySelectorAll(cls)].map((m) => m.lastChild?.textContent);
    expect(marked(theirs, ".ocr-changed")).toEqual(["mat", "mooie"]);
    expect(marked(theirs, ".ocr-brought")).toEqual(["zonnige"]);
    expect(screen.getByRole("status")).toHaveTextContent("Pick a reading for page 2.");
    await user.click(within(both).getByRole("button", { name: "Use the AI's reading" }));
    expect(shown(container)).toBe(
      "Een zin.\n\nMijn dag\n\nDe kat zat op de mat.\n\nHet was een mooie zonnige dag.",
    );
    const prose = container.querySelector(".ocr-review__prose") as HTMLElement;
    expect(marked(prose, ".ocr-changed")).toEqual(["mat", "mooie"]);
    expect(marked(prose, ".ocr-brought")).toEqual(["zonnige"]);
    // The focus goes to the row that replaced the two readings.
    expect(screen.getByRole("button", { name: "Use our reading of page 2" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Use our reading of page 2" }));
    expect(shown(container)).toBe(text.replace("rnat", "mat"));
    expect(screen.getByRole("status")).toHaveTextContent("1 AI change to check");
  });

  it("one word is chosen at a time: a change or a word to check", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const flags: OcrFlag[] = [
      {
        start: text.indexOf("rnooie"),
        end: text.indexOf("rnooie") + 6,
        word: "rnooie",
        reason: "unknown",
        conf: 0.5,
        suggestions: ["mooie"],
        box: { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 },
      },
    ];
    render(
      <Check
        text={text}
        flags={flags}
        layout={{ blocks, careful: [{ n: 1, outcome: done([fix(0, "2", "rnat", "mat")]) }] }}
      />,
    );
    const word = screen.getByRole("button", { name: "rnooie" });
    expect(word).toHaveAttribute("aria-pressed", "false");
    expect(word).not.toHaveAttribute("data-active");
    await user.click(word);
    expect(word).toHaveAttribute("aria-pressed", "true");
    const mat = screen.getByRole("button", { name: "mat: The AI fixed this word." });
    expect(mat).toHaveAttribute("aria-pressed", "false");
    expect(mat).not.toHaveAttribute("data-active");
  });

  it("a split says what the AI did once", () => {
    const { text, blocks } = pagesOf([["De kat zat. De hond lag."]]);
    const split: CarefulChange = {
      i: 0,
      op: "split",
      block: "1",
      blocks: ["1"],
      before: "De kat zat. De hond lag.",
      after: "De kat zat.\nDe hond lag.",
      broughtIn: [],
    };
    render(<Check text={text} layout={{ blocks, careful: [{ n: 1, outcome: done([split]) }] }} />);
    const card = screen.getByRole("group", { name: "Chosen AI change" });
    expect(within(card).getAllByText(/The AI split a paragraph in two/)).toHaveLength(1);
  });

  it("a paragraph the AI made a heading looks like a heading", () => {
    const { text, blocks } = pagesOf([DAY]);
    const kind: CarefulChange = {
      i: 0,
      op: "kind",
      block: "1",
      blocks: ["1"],
      kind: "heading",
      before: "",
      after: "",
      broughtIn: [],
    };
    const { container } = render(
      <Check text={text} layout={{ blocks, careful: [{ n: 1, outcome: done([kind]) }] }} />,
    );
    const run = [...container.querySelectorAll(".ocr-review__prose [data-heading]")];
    expect(run.map((r) => r.textContent)).toEqual(["Mijn dag"]);
  });

  it("counts only the words to check on the reading that stands", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const reread: CarefulOutcome = {
      status: "reread",
      ours: [],
      changes: [],
      broughtIn: [],
      leftOut: [],
      theirs: [
        { id: "x0", kind: "para", text: "Mijn dag" },
        { id: "x1", kind: "para", text: "De kat zat op de mat." },
        { id: "x2", kind: "para", text: "Het was een mooie dag." },
      ],
      theirsBroughtIn: [],
      ms: 1,
    };
    const flags: OcrFlag[] = [
      {
        start: text.indexOf("rnat"),
        end: text.indexOf("rnat") + 4,
        word: "rnat",
        reason: "unknown",
        conf: 0.5,
        suggestions: [],
        box: { page: 1, x: 0, y: 0, w: 0.1, h: 0.1 },
      },
    ];
    render(
      <Check text={text} flags={flags} layout={{ blocks, careful: [{ n: 1, outcome: reread }] }} />,
    );
    await user.click(screen.getByRole("button", { name: "Use the AI's reading" }));
    expect(screen.getByRole("status")).toHaveTextContent("Nothing to check.");
  });

  it("an undone addition or join keeps a mark to redo it", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const insert: CarefulChange = {
      i: 0,
      op: "insert",
      block: "n1",
      blocks: ["1"],
      kind: "para",
      before: "",
      after: "Nieuw.",
      broughtIn: [],
    };
    const { container } = render(
      <Check text={text} layout={{ blocks, careful: [{ n: 1, outcome: done([insert]) }] }} />,
    );
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Undo",
      }),
    );
    expect(shown(container)).toBe(text);
    const mark = screen.getByRole("button", { name: "The AI added this paragraph. Undone." });
    expect(mark).toHaveAttribute("data-state", "undone");
    await user.click(mark);
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Redo",
      }),
    );
    expect(shown(container)).toContain("Nieuw.");
  });

  it("a heading the AI made shows pressed while marking headings", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    const kind: CarefulChange = {
      i: 0,
      op: "kind",
      block: "2",
      blocks: ["2"],
      kind: "heading",
      before: "",
      after: "",
      broughtIn: [],
    };
    render(<Check text={text} layout={{ blocks, careful: [{ n: 1, outcome: done([kind]) }] }} />);
    await user.click(screen.getByRole("button", { name: "Mark headings" }));
    expect(screen.getByRole("button", { name: "Heading: De kat zat op de…" })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
  });

  it("offers Edit the whole text only when no change is pending", async () => {
    const user = userEvent.setup();
    const { text, blocks } = pagesOf([DAY]);
    render(
      <Check
        text={text}
        allowTextEdit
        layout={{ blocks, careful: [{ n: 1, outcome: done([fix(0, "2", "rnat", "mat")]) }] }}
      />,
    );
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    expect(screen.queryByRole("menuitem", { name: "Edit the whole text" })).toBeNull();
    await user.keyboard("{Escape}");
    await user.click(
      within(screen.getByRole("group", { name: "Chosen AI change" })).getByRole("button", {
        name: "Accept",
      }),
    );
    await user.click(screen.getByRole("button", { name: "Menu of this text" }));
    expect(
      await screen.findByRole("menuitem", { name: "Edit the whole text" }),
    ).toBeInTheDocument();
  });
});

describe("the menu of the text", () => {
  it.each([
    [412, "dialog"],
    [1440, "menu"],
  ])("the menu of a window of %i px is a %s", async (width, role) => {
    const real = window.matchMedia;
    window.matchMedia = ((q: string) => ({
      ...real(q),
      matches: width <= Number(/max-width: ([\d.]+)px/.exec(q)?.[1] ?? -1),
    })) as typeof window.matchMedia;
    try {
      const user = userEvent.setup();
      const { text, blocks } = pagesOf([DAY]);
      render(<Check text={text} allowTextEdit layout={{ blocks }} />);
      await user.click(screen.getByRole("button", { name: "Menu of this text" }));
      const menu = await screen.findByRole(role, { name: "Menu of this text" });
      expect(menu).toHaveClass(role === "dialog" ? "k-sheet--menu" : "k-menu");
      await user.click(within(menu).getByRole("menuitem", { name: "Edit the whole text" }));
      expect(screen.getByRole("textbox")).toHaveValue(text);
    } finally {
      window.matchMedia = real;
    }
  });
});

describe("the keys and a field", () => {
  it("do nothing while the word is typed", async () => {
    const { user } = await toReview();
    await user.keyboard("e");
    const box = screen.getByLabelText("Correct word");
    await user.clear(box);
    await user.type(box, "1k{ArrowLeft}2e");
    expect(box).toHaveValue("12ek");
    expect(screen.getByRole("status")).toHaveTextContent("4 words to check");
  });
});
