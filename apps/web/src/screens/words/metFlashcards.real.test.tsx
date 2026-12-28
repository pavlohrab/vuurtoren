/** Words tapped in a text, on the real services in memory: the tile on Words and its flashcards. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppEvent } from "@app/db";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import {
  AT_9,
  DAY0,
  FOUR,
  HOUR,
  closeAll,
  starterList,
  storyText,
  tappedFour,
  todaySetup,
  usedApp,
} from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { forgetRetries } from "../review/reviewRetries.js";

beforeEach(() => {
  layout("computer");
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(AT_9);
  forgetRetries();
});
afterEach(async () => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  await closeAll();
});

const slow = { timeout: 5000 };
const READ = /^Words you met while reading/;

async function words(events: AppEvent[], o: Parameters<typeof todaySetup>[0] = {}) {
  const kit = await todaySetup({ starter: starterList(1, 50), ...o, events });
  await kit.services.today();
  const real = kit.services as unknown as AppServices;
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, synced: true, native: true }),
    slips: real.slips,
    metCards: real.metCards,
    reviewOverview: real.reviewOverview,
    reviewQueue: real.reviewQueue,
    answerReview: real.answerReview,
    keepReview: real.keepReview!,
    lastReview: real.lastReview,
    undoReview: real.undoReview,
  };
  const history = createMemoryHistory({ initialEntries: ["/words"] });
  render(<App services={services} history={history} />);
  return { kit, history, user: userEvent.setup() };
}

const shownWord = () => document.querySelector(".review-card .review-word")?.textContent?.trim();

/** Answers Good to the next `n` cards, all different, and gives the words in their order. */
async function answerAll(n: number, before?: string): Promise<string[]> {
  const asked: string[] = [];
  for (let i = 0; i < n; i++) {
    await screen.findByRole("button", { name: /Show answer/ }, slow);
    await waitFor(() => expect(asked.length ? asked : [before]).not.toContain(shownWord()), slow);
    asked.push(shownWord()!);
    fireEvent.keyDown(window, { key: " " });
    fireEvent.keyDown(window, { key: "3" });
  }
  return asked;
}

const answers = async (kit: Awaited<ReturnType<typeof todaySetup>>) =>
  (await kit.repo.events()).flatMap((e) =>
    e.event.type === "CardReviewed" && e.event.at >= DAY0 ? [e.event.cardId] : [],
  );

it("the tile's number and words are the flashcards asked, each until its steps are done", async () => {
  const { kit, history, user } = await words(tappedFour());
  const tile = await screen.findByRole("link", { name: READ }, slow);
  expect(tile).toHaveAccessibleName(/^Words you met while reading 4 /);
  expect(tile).toHaveAttribute("href", "/review?more=met&from=words");
  const { met } = await kit.services.slips("practice", { asCards: true });
  expect([...met!.keys].sort()).toEqual([...FOUR].sort());

  await user.click(tile);
  const asked = await answerAll(4);
  expect(asked.map((w) => w.replace(/^(de|het) /, ""))).toEqual(met!.keys);
  // The second Good of each ends its learning steps.
  expect((await answerAll(4, asked.at(-1))).sort()).toEqual([...asked].sort());
  await screen.findByRole("link", { name: "Back to Words" }, slow);
  expect(screen.queryByRole("button", { name: /Show answer/ })).toBeNull();
  // Two answers for each card: the first is its step, and the second sets its date, once.
  const ids = await answers(kit);
  expect(ids).toHaveLength(8);
  expect(new Set(ids).size).toBe(4);

  await user.click(screen.getByRole("link", { name: "Back to Words" }));
  await waitFor(() => expect(history.location.pathname).toBe("/words"));
  await screen.findByRole("link", { name: /^Review/ }, slow);
  await waitFor(() => expect(screen.queryByRole("link", { name: READ })).toBeNull(), slow);
});

it("a word that only the server can explain is neither counted nor asked", async () => {
  const at = AT_9 - HOUR;
  const { kit, user } = await words(
    [
      ...usedApp(),
      ...storyText(
        "t1",
        "Wij lopen elke dag langs de oude gracht. De nieuwe brug is heel erg mooi en lang. " +
          "Daar ligt een grote zwerfkei in onze kleine tuin.",
        { gracht: "NOUN", brug: "NOUN", zwerfkei: "NOUN" },
      ),
      ...["gracht", "brug", "zwerfkei"].map(
        (key) => ({ type: "WordLookedUp", lang: "nl", key, textId: "t1", at }) as AppEvent,
      ),
    ],
    {
      practice: {
        dictionaryHere: async (lemmas) => ({
          found: Object.fromEntries(
            lemmas
              .filter((l) => l !== "zwerfkei")
              .map((l) => [l, [{ lemma: l, pos: "NOUN", article: "de", glosses: [`the ${l}`] }]]),
          ),
          pack: false,
        }),
      },
    },
  );
  const tile = await screen.findByRole("link", { name: READ }, slow);
  expect(tile).toHaveAccessibleName(/^Words you met while reading 2 /);
  // Also with a Dutch voice, when a word without a meaning could be asked by ear.
  const { met } = await kit.services.slips("practice", { asCards: true });
  expect(met!.keys).toHaveLength(2);
  expect(await kit.services.metCards("practice")).toHaveLength(2);
  await user.click(tile);
  const asked = await answerAll(2);
  expect(asked.join()).not.toContain("zwerfkei");
  expect((await answerAll(2, asked.at(-1))).sort()).toEqual([...asked].sort());
  await screen.findByRole("link", { name: "Back to Words" }, slow);
});
