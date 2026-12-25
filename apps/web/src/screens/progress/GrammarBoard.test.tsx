// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TopicScore } from "@app/core";
import { goalTopics } from "../../services/liveRoute.js";
import type { AppServices } from "../../services/types.js";
import { demo } from "../today/testKit.js";
import { GrammarBoard } from "./GrammarBoard.js";
import { renderSection } from "./testRender.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const score = (state: TopicScore["state"]) => ({ state }) as TopicScore;
/** The first `mastered` topics of A2 mastered, then `started` in progress. */
function scored(mastered: number, started: number): AppServices {
  const ids = goalTopics("A2");
  return {
    ...demo(),
    grammarScores: async () =>
      Object.fromEntries(
        ids
          .slice(0, mastered + started)
          .map((id, i) => [id, score(i < mastered ? "mastered" : "in-progress")])
          .reverse(),
      ),
  };
}
const squares = () => [...document.querySelectorAll<HTMLElement>(".ps-board li")];
const board = (name: string) => screen.findByRole("heading", { name });

describe("the grammar of the level", () => {
  it("17 squares at A2 and 13 at A1", async () => {
    renderSection(<GrammarBoard />, scored(9, 6));
    await board("Grammar at A2");
    await waitFor(() => expect(squares()).toHaveLength(17));
    expect(squares().map((s) => s.dataset.s)).toEqual([..."mmmmmmmmm", ..."pppppp", ..."nn"]);
    for (const text of ["Mastered 9", "In progress 6", "Not practiced yet 2"])
      expect(screen.getByText(text)).toBeVisible();
    // Each square says itself: the color is never the only sign.
    expect(squares()[0]!.textContent).toMatch(/.+, mastered$/);
    expect(screen.getByRole("link", { name: /All topics/ })).toHaveAttribute("href", "/grammar");
    cleanup();

    const first = demo({ day: "first" });
    renderSection(<GrammarBoard />, { ...first, grammarScores: async () => ({}) });
    await board("Grammar at A1");
    await waitFor(() => expect(squares()).toHaveLength(13));
    expect(screen.getByText("Not practiced yet 13")).toBeVisible();
    expect(screen.queryByText(/^Mastered/)).toBeNull();
    expect(screen.queryByText(/^In progress/)).toBeNull();
  });

  it("a topic mastered since the last visit fills once", async () => {
    const fills = () => document.querySelectorAll(".ps-board li[data-new]").length;
    const visit = async (mastered: number) => {
      renderSection(<GrammarBoard />, scored(mastered, 0));
      await waitFor(() => expect(squares()).toHaveLength(17));
      const count = fills();
      cleanup();
      return count;
    };
    expect(await visit(2)).toBe(0);
    expect(await visit(3)).toBe(1);
    expect(await visit(3)).toBe(0);
  });

  it("scores that can't be read keep the title and offer Try again", async () => {
    let fail = true;
    const services = demo();
    const read = vi.fn(async () => {
      if (fail) throw new Error("no");
      return services.grammarScores();
    });
    renderSection(<GrammarBoard />, { ...services, grammarScores: read });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByRole("heading", { name: "Grammar at A2" })).toBeVisible();
    expect(squares()).toHaveLength(0);
    await new Promise((r) => setTimeout(r, 100));
    expect(read.mock.calls.length).toBeLessThan(3);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(squares()).toHaveLength(17));
  });
});
