/** The card's line says Known by the word's rung, as the list on Words does (S61). */
import { QueryClient } from "@tanstack/react-query";
import { screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { refreshAfterAnswer, RUNGS } from "../../shell/todayBadge.js";
import { button, foot, open, says, word } from "./wordCardTestKit.js";

function services(rungs: AppServices["wordRungs"]): AppServices {
  const base = createMockServices({ latencyMs: 0, native: true });
  return {
    ...base,
    wordRungs: vi.fn(rungs),
    inspectWord: async (...a: Parameters<typeof base.inspectWord>) => {
      const e = await base.inspectWord(...a);
      const card = {
        status: "review" as const,
        noteIds: [1],
        cardIds: [10],
        detail: "due in 3 days",
      };
      return e && { ...e, state: "learning" as const, anki: { ...e.anki, ...card } };
    },
  };
}
const credited = async () => [{ key: "gracht", rank: 1, credit: 1 as const, use: false }];

describe("the card's line and the rung", () => {
  it("says Known for a word with a credit rung, and reads the rungs once for all cards", async () => {
    const s = services(credited);
    const user = open(s);
    await user.click(word("gracht"));
    await says("Known, due in 3 days");
    await user.click(word("fiets"));
    await says("Learning, due in 3 days");
    expect(vi.mocked(s.wordRungs)).toHaveBeenCalledTimes(1);
  });

  it("says nothing of Known or Learning while the rungs are read", async () => {
    let read: () => void = () => {};
    const user = open(services(() => new Promise((r) => (read = () => void credited().then(r)))));
    await user.click(word("gracht"));
    await button("I know it");
    expect(foot()).not.toHaveTextContent(/Known|Learning/);
    read();
    await says("Known, due in 3 days");
    expect(screen.queryByText(/Learning,/)).toBeNull();
  });
});

describe("the rungs after a save or an answer", () => {
  it("are read again after I know it, and marked old by an answer", async () => {
    const s = services(credited);
    const user = open(s);
    await user.click(word("gracht"));
    await says("Known, due in 3 days");
    await user.click(await button("I know it"));
    await waitFor(() => expect(vi.mocked(s.wordRungs).mock.calls.length).toBeGreaterThan(1));
    const client = new QueryClient();
    client.setQueryData(RUNGS, []);
    refreshAfterAnswer(client);
    expect(client.getQueryState(RUNGS)?.isInvalidated).toBe(true);
  });
});
