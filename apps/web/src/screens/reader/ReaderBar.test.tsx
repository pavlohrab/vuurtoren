import { createMemoryHistory } from "@tanstack/react-router";
import {
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { fakeFlowLayout } from "./fakeFlowLayout.js";

beforeAll(async () => {
  configure({ asyncUtilTimeout: 5000 });
  await import("../ReaderPage.js");
}, 30_000);
vi.setConfig({ testTimeout: 20_000 });

let restoreLayout: () => void;
beforeEach(() => {
  localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
  restoreLayout = fakeFlowLayout();
});
afterEach(() => {
  cleanup();
  restoreLayout();
  vi.unstubAllGlobals();
  localStorage.clear();
});

/** A window of a phone's width. */
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    addEventListener: () => {},
    removeEventListener: () => {},
  }));

async function open(path = "/read/t-utrecht") {
  const history = createMemoryHistory({ initialEntries: [path] });
  const view = render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
  await screen.findByRole("heading", { level: 1, name: "Een dag in Utrecht" });
  return { ...view, history };
}

describe("the menu of modes on a phone", () => {
  it("says what each mode does, and marks the one in use", async () => {
    phone();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reading mode: Read" }));
    const menu = await screen.findByRole("radiogroup", { name: "Reading mode" });
    expect(
      within(menu)
        .getAllByRole("radio")
        .map((o) => o.textContent),
    ).toEqual([
      "ReadShows the text with new words marked.",
      "ClozeFill in words you know well.",
      "GlossShows English below the words you may not know.",
      "Side by sideShows Dutch and English sentence by sentence.",
    ]);
    expect(within(menu).getByRole("radio", { checked: true })).toHaveTextContent(/^Read/);
  });

  it("changes the mode and closes", async () => {
    phone();
    await open();
    fireEvent.click(screen.getByRole("button", { name: "Reading mode: Read" }));
    fireEvent.click(await screen.findByRole("radio", { name: /^Cloze/ }));
    expect(screen.getByRole("button", { name: "Reading mode: Cloze" })).toBeInTheDocument();
    await waitFor(() =>
      expect(screen.queryByRole("radiogroup", { name: "Reading mode" })).toBeNull(),
    );
  });
});

describe("the whole screen on Android", () => {
  it("a text takes it, and leaving the text gives the system bars back", async () => {
    phone();
    const calls: boolean[] = [];
    vi.stubGlobal("VuurtorenScreen", { setImmersive: (on: boolean) => calls.push(on) });
    const { unmount } = await open();
    await waitFor(() => expect(calls.at(-1)).toBe(true));
    unmount();
    expect(calls.at(-1)).toBe(false);
  });
});
