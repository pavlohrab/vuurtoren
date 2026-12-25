/** "Practice these words", and what the address starts. */
import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { OPTIONS_KEY } from "../practiceOptions.js";
import { demo, renderApp } from "../today/testKit.js";

// The slips as a phone has them. PracticeSheet.test.tsx has the sheet of a computer.
beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

describe("Practice these words", () => {
  it("names the words, and leads to the day", async () => {
    renderApp("/practice?words=huis,kat", demo({ day: "normal" }));
    expect(await screen.findByRole("button", { name: "Start, 2 words" })).toBeVisible();
    expect(await screen.findByRole("link", { name: "Open Today" })).toHaveAttribute("href", "/");
    expect(screen.queryByText("All due exercises")).toBeNull();
  });

  it("has the head of the other pages, with the way to the day in it and Start under it", async () => {
    renderApp("/practice?words=huis,kat", demo({ day: "normal" }));
    const title = await screen.findByRole("heading", { level: 1, name: "Practice these words" });
    const head = title.closest<HTMLElement>(".k-pagehead")!;
    expect(head).toHaveTextContent("2 words: huis, kat");
    expect(await within(head).findByRole("link", { name: "Open Today" })).toBeVisible();
    expect(within(head).queryByRole("button")).toBeNull();
    const start = screen.getByRole("button", { name: "Start, 2 words" });
    expect(head.compareDocumentPosition(start)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(start.compareDocumentPosition(screen.getByText(/^Keys: /))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("with words in Anki it has no way to the day", async () => {
    renderApp("/practice?words=huis,kat", demo({ mode: "connected" }));
    await screen.findByRole("button", { name: "Start, 2 words" });
    await waitFor(() => expect(screen.queryByRole("link", { name: "Open Today" })).toBeNull());
  });

  it("the button says what the lesson asks, the line all the words", async () => {
    const words = Array.from({ length: 30 }, (_, i) => `w${i}`);
    renderApp(`/practice?words=${words.join(",")}`, demo({ day: "normal" }));
    expect(await screen.findByRole("button", { name: "Start, 10 words" })).toBeVisible();
    expect(screen.getByText(/30 words:/)).toBeVisible();
  });

  it("says nothing of Anki before the overview is read", async () => {
    renderApp("/practice?words=huis,kat", {
      ...demo({ day: "normal" }),
      reviewOverview: () => new Promise<never>(() => undefined),
    } as AppServices);
    await screen.findByRole("button", { name: "Start, 2 words" });
    expect(screen.queryByText(/Your Anki cards stay in Anki/)).toBeNull();
  });

  it("names the first 8 words", async () => {
    renderApp("/practice?words=a,b,c,d,e,f,g,h,i", demo({ day: "normal" }));
    expect(await screen.findByText("a, b, c, d, e, f, g, h")).toHaveAttribute("lang", "nl");
  });

  it("start with no kind left on", async () => {
    localStorage.setItem(OPTIONS_KEY, JSON.stringify({ skills: ["listening"] }));
    const start = vi.fn(async () => []);
    renderApp("/practice?words=huis,kat&start=1", {
      ...demo({ day: "normal" }),
      startPractice: start,
    } as AppServices);
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(expect.objectContaining({ keys: ["huis", "kat"] })),
    );
  });

  it("the address can name the rung, and keeps it once the lesson has started", async () => {
    const start = vi.fn(async () => []);
    const { history } = renderApp("/practice?words=huis,kat&rung=2&start=1", {
      ...demo({ day: "normal" }),
      startPractice: start,
    } as AppServices);
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ keys: ["huis", "kat"], atRung: 2 }),
      ),
    );
    await waitFor(() => expect(history.location.search).not.toContain("start"));
    const search = new URLSearchParams(history.location.search);
    expect(search.get("words")).toBe("huis,kat");
    expect(search.get("rung")).toMatch(/^"?2"?$/);
  });

  it.each(["", "&rung=", "&rung=0", "&rung=4", "&rung=x", "&rung=2.5"])(
    "an address with no rung or a wrong one starts the lesson as before (%s)",
    async (rung) => {
      const start = vi.fn<AppServices["startPractice"]>(async () => []);
      renderApp(`/practice?words=huis,kat&start=1${rung}`, {
        ...demo({ day: "normal" }),
        startPractice: start,
      } as AppServices);
      await waitFor(() => expect(start).toHaveBeenCalledOnce());
      expect(start.mock.calls[0]![0]).toMatchObject({ keys: ["huis", "kat"] });
      expect(start.mock.calls[0]![0]).not.toHaveProperty("atRung");
    },
  );

  it("start=1 with words in Anki starts a lesson by choice", async () => {
    const start = vi.fn(async () => []);
    renderApp("/practice?start=1", {
      ...demo({ mode: "connected" }),
      startPractice: start,
    } as AppServices);
    await waitFor(() => expect(start).toHaveBeenCalledOnce());
  });
});
