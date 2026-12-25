import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeAll, beforeEach, describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { readPrefs } from "./readerPrefs.js";

const SLOW = { timeout: 4000 };

async function openSideBySide() {
  const history = createMemoryHistory({ initialEntries: ["/read/t-regen"] });
  render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }, SLOW));
  // The whole text as one flow: four sentences, one row each; the first two are the first page.
  await waitFor(() => expect(document.querySelectorAll(".k-sbs-row")).toHaveLength(4));
  return Array.from(document.querySelectorAll<HTMLElement>(".k-sbs-row"));
}

const word = (side: "nl" | "en", text: string, row?: HTMLElement) =>
  Array.from((row ?? document).querySelectorAll<HTMLElement>(`[data-side="${side}"]`)).find(
    (el) => el.textContent === text,
  )!;

// The reader is a code-split route: load it before the first test, so a cold import on a busy
// machine does not count against the first wait.
beforeAll(() => import("../ReaderPage.js"), 30_000);
// The scroll reader; the book, tested below, shows the same flow.
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
});

describe("side by side", () => {
  it("shows the English by default; on Hard sentences only, an easy one asks first", async () => {
    const all = await openSideBySide();
    expect(within(all[0]!).queryByRole("button", { name: "Show English" })).toBeNull();
    cleanup();
    localStorage.setItem(
      "vuurtoren-reader-prefs",
      JSON.stringify({ pages: "scroll", english: "hard", englishV: 2 }),
    );
    const [first, second] = await openSideBySide();
    // "Omdat … binnen" has two words to learn: below 85% known, so its English shows.
    expect(await within(second!).findByText("rained")).toBeInTheDocument();
    expect(within(first!).getByRole("button", { name: "Show English" })).toBeInTheDocument();

    await userEvent.click(within(first!).getByRole("button", { name: "Show English" }));
    await userEvent.hover(word("nl", "bel", first));
    expect(word("en", "call", first)).toHaveAttribute("data-active");
    expect(word("nl", "op", first)).toHaveAttribute("data-active");

    await userEvent.hover(word("en", "stayed", second));
    expect(word("nl", "bleven", second)).toHaveAttribute("data-active");
  });

  it("a click on an English word colours its pair; Ctrl+click adds the next colour", async () => {
    const [, second] = await openSideBySide();
    await within(second!).findByText("rained");
    fireEvent.click(word("en", "stayed", second));
    expect(word("en", "stayed", second)).toHaveAttribute("data-pc", "1");
    expect(word("nl", "bleven", second)).toHaveAttribute("data-pc", "1");
    fireEvent.click(word("en", "rained", second), { ctrlKey: true });
    expect(word("en", "rained", second)).toHaveAttribute("data-pc", "2");
    expect(word("en", "stayed", second)).toHaveAttribute("data-pc", "1");
    // A plain click starts again with that pair alone.
    fireEvent.click(word("en", "rained", second));
    expect(word("en", "rained", second)).toHaveAttribute("data-pc", "1");
    expect(word("en", "stayed", second)).not.toHaveAttribute("data-pc");
  });

  it("each sentence has a button that plays that sentence", async () => {
    // The log of what is said (audio/play.ts), and a recording for every sentence.
    const said: string[] = [];
    (window as { __sayLog?: string[] }).__sayLog = said;
    try {
      const services = {
        ...createMockServices({ latencyMs: 0 }),
        audioClip: async () => new Blob(),
      };
      const history = createMemoryHistory({ initialEntries: ["/read/t-regen"] });
      render(<App services={services} history={history} />);
      await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }, SLOW));
      await waitFor(() => expect(document.querySelectorAll(".k-sbs-row")).toHaveLength(4));
      const rows = Array.from(document.querySelectorAll<HTMLElement>(".k-sbs-row"));
      for (const row of rows)
        expect(await within(row).findByRole("button", { name: "Play the sentence" })).toBeVisible();
      await userEvent.click(within(rows[1]!).getByRole("button", { name: "Play the sentence" }));
      await waitFor(() => expect(said.some((l) => l.includes(" ask "))).toBe(true));
      expect(said.filter((l) => l.includes(" ask "))).toHaveLength(1);
      expect(said[0]).toMatch(/ask ".*regende.*"/);
      // Playing a sentence does not open a word.
      expect(document.querySelector("[data-selected=true]")).toBeNull();
    } finally {
      delete (window as { __sayLog?: string[] }).__sayLog;
    }
  });

  it("a Dutch word opens the word inspector", async () => {
    const [, second] = await openSideBySide();
    await userEvent.click(word("nl", "binnen", second));
    expect(word("nl", "binnen", second)).toHaveAttribute("data-selected", "true");
    const panel = await screen.findByRole("region", { name: "binnen" }, SLOW);
    expect(within(panel).getByRole("heading", { name: "binnen" })).toBeInTheDocument();
  });

  it("the structure view adds the word-order note from the grammar detectors", async () => {
    const [, second] = await openSideBySide();
    await userEvent.click(within(second!).getByRole("button", { name: "Structure" }));
    expect(second).toHaveAttribute("data-structure");
    expect(
      await within(second!).findByText(/the finite verb «regende» moves to the end/),
    ).toBeInTheDocument();
    expect(within(second!).getByText("Verb at the end.")).toBeInTheDocument();
    expect(word("nl", "regende", second)).toHaveAttribute("data-pc");
  });

  it("the English setting is kept with the reading preferences", async () => {
    const [first] = await openSideBySide();
    await userEvent.click(screen.getByRole("button", { name: "Reading settings" }));
    const group = await screen.findByRole("radiogroup", { name: "English" });
    await userEvent.click(within(group).getByRole("radio", { name: "Always" }));
    expect(readPrefs().english).toBe("always");
    expect(await within(first!).findByText("call")).toBeInTheDocument();
    await userEvent.click(within(group).getByRole("radio", { name: "Tap to show" }));
    expect(readPrefs().english).toBe("tap");
    // One for each sentence of the flow.
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: "Show English" })).toHaveLength(4),
    );
  });

  it("stays in the book: the whole text, English under each sentence", async () => {
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn" }));
    const history = createMemoryHistory({ initialEntries: ["/read/t-regen"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }, SLOW));
    await waitFor(() => expect(document.querySelectorAll(".book .k-sbs-row")).toHaveLength(4));
    expect(await screen.findByText("rained")).toBeInTheDocument();
  });
});
