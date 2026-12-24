/**
 * One learner in a real database: Today, Words, Progress, Your route and the word card say the
 * same about the words that count.
 */
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { defaultProfile, studyDayStart } from "@app/core";
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { App } from "./App.js";
import { createLiveServices } from "./services/live.js";
import { readPages, startDayOn } from "./services/todayEvents.js";
import { DAY, HOUR, answered, cards } from "./services/todayTestKit.js";

const slow = { timeout: 15_000 };
const TODAY = studyDayStart(Date.now());
const ago = (days: number) => studyDayStart(TODAY - days * DAY + 12 * HOUR);

beforeEach(() => vi.stubGlobal("fetch", () => Promise.reject(new Error("offline"))));
afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** Right at Understand on two days counts; on one day it does not; a known card does. */
const COUNT = ["huis", "water", "boek"];
const ONE_DAY = "straat";
const CARD = "kind";

async function learner() {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  const right = (key: string, day: number) =>
    answered(key, day + 5 * HOUR, { kind: "meaning-choice", due: TODAY + 90 * DAY });
  await repo.append({
    type: "LanguageProfileSet",
    profile: { ...defaultProfile("nl", [], "native"), starterFrom: 1 },
  });
  await repo.appendAll([
    ...startDayOn(ago(70)),
    // Nine weeks with days that count, so Your route has the goals and their times.
    ...readPages(Array.from({ length: 30 }, (_, i) => ago(2 + 2 * i))),
    ...COUNT.flatMap((key) => [right(key, ago(20)), right(key, ago(10))]),
    right(ONE_DAY, ago(10)),
    cards(
      [...COUNT, ONE_DAY, CARD].map((key, i) => ({
        key,
        id: 7000 + i,
        ...(key === CARD && {
          due: TODAY + 40 * DAY,
          lastReview: TODAY - DAY,
          stability: 60,
        }),
      })),
    ),
  ]);
  return createLiveServices(repo);
}

it("the words that count are one number on five places", async () => {
  const services = await learner();
  const open = (url: string) => {
    cleanup();
    render(<App services={services} history={createMemoryHistory({ initialEntries: [url] })} />);
  };
  const known = COUNT.length + 1;
  const goal = new RegExp(`Words for A1 ?${known} ?of 800`);

  open("/");
  const today = (await screen.findByText("Words for A1", undefined, slow)).closest("a")!;
  await waitFor(() => expect(today).toHaveTextContent(goal), slow);

  open("/words");
  const words = await screen.findByRole("link", { name: /^Words for A1/ }, slow);
  await waitFor(() => expect(words).toHaveTextContent(goal), slow);

  open("/progress");
  const plate = await screen.findByRole("region", { name: "On your way to A1" }, slow);
  await waitFor(() => expect(plate).toHaveTextContent(goal), slow);
  const skills = await screen.findByRole("region", { name: "Words" }, slow);
  await waitFor(
    () =>
      expect(skills).toHaveTextContent(
        new RegExp(`^WordsAll your words ?Understand(\\+\\d this week)?${known}Build`),
      ),
    slow,
  );

  open("/route");
  const stops = await screen.findByRole("list", { name: "Your route" }, slow);
  expect(stops).toHaveTextContent(goal);

  for (const key of [...COUNT, CARD, ONE_DAY]) {
    open(`/words?word=${key}`);
    const card = await screen.findByRole("dialog", { name: new RegExp(key) }, slow);
    const status = await within(card).findByRole("status", {}, slow);
    await waitFor(
      () => expect(status).toHaveTextContent(key === ONE_DAY ? /^Learning/ : /^Known/),
      slow,
    );
  }
}, 120_000);
