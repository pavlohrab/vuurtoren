/**
 * Book places the bookmarks (the ticks, the pages in Contents) with one sweep over the words. It
 * sweeps when there is something to place and the layout or the bookmarks change, never on a
 * page turn.
 */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import { fakeBookLayout } from "../fakeFlowLayout.js";

const sweeps = vi.hoisted(() => ({ n: 0 }));
vi.mock("./bookPlace.js", async (real) => {
  const mod = await real<typeof import("./bookPlace.js")>();
  return {
    ...mod,
    bookmarkScreens: (...args: Parameters<typeof mod.bookmarkScreens>) => {
      sweeps.n++;
      return mod.bookmarkScreens(...args);
    },
  };
});

const SLOW = { timeout: 4000 };

describe("Book's bookmark sweeps", () => {
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  let restore = () => {};
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "turn", turn: "none" }));
    restore = fakeBookLayout();
    sweeps.n = 0;
  });
  afterEach(() => restore());

  /** A text of six paragraphs, with bookmarks on the paragraphs in `marked`. */
  async function open(marked: number[]) {
    const words = ["boom", "huis", "kat", "fiets", "brood", "water"];
    const sizes = [2, 8, 8, 2, 2, 6];
    const content = sizes.map((n, p) => Array<string>(n).fill(words[p]!).join(" ")).join("\n\n");
    const starts = content
      .split("\n\n")
      .map((_, p, all) => all.slice(0, p).reduce((n, x) => n + x.length + 2, 0));
    const services = createMockServices({ latencyMs: 0 });
    const id = await services.importText({
      kind: "paste",
      title: "Zes alinea's",
      content,
      ref: "story:sweeps",
    });
    for (const p of marked)
      await services.addAnnotation!({
        textId: id,
        kind: "bookmark",
        start: starts[p]!,
        end: starts[p]!,
        segment: 0,
        quote: content.slice(starts[p]!, starts[p]! + 30),
      });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: [`/read/${id}`] })}
      />,
    );
    await screen.findAllByRole("button", { name: "Contents" }, SLOW);
    await waitFor(() => expect(document.querySelector(".book-left")?.textContent).toMatch(/of 7/));
  }
  const pageLine = () => document.querySelector(".book-left")!.textContent!;
  async function turn(times: number) {
    act(() => document.body.focus());
    for (let k = 0; k < times; k++) {
      const was = pageLine();
      fireEvent.keyDown(document.body, { key: "ArrowRight" });
      await waitFor(() => expect(pageLine()).not.toBe(was));
    }
  }

  it("no bookmarks and Contents closed: no sweep at all", async () => {
    await open([]);
    await turn(3);
    expect(sweeps.n).toBe(0);
  });

  it("a page turn does not sweep, with Contents closed or open; opening Contents sweeps once", async () => {
    await open([1, 4]);
    await waitFor(() => expect(document.querySelectorAll(".book-scrub-tick")).toHaveLength(2));
    const settled = sweeps.n;
    expect(settled).toBeGreaterThan(0);
    await turn(3);
    expect(sweeps.n).toBe(settled);

    await userEvent.click(document.querySelector<HTMLElement>(".rbar-contents--desk")!);
    await waitFor(() =>
      expect(document.querySelector(".contents-bm .contents-page")).not.toBeNull(),
    );
    expect(sweeps.n).toBe(settled + 1);
    await turn(2);
    expect(sweeps.n).toBe(settled + 1);
  });
});
