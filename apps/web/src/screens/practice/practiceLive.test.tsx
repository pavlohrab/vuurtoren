/** The whole app over a database: which visits to Practice read, with all that runs behind them. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultProfile } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { App } from "../../App.js";
import { createLiveServices } from "../../services/live.js";
import { tapped } from "../../services/todayEvents.js";
import { DAY, HOUR, cards, stateSet, storyText, usedApp } from "../../services/todayTestKit.js";

let repo: VuurtorenRepository;
beforeEach(() => vi.stubGlobal("fetch", () => Promise.reject(new Error("offline"))));
afterEach(async () => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
  await repo.close();
});
const pause = (ms: number) => act(() => new Promise((done) => setTimeout(done, ms)));

/** A device that is in use, with two words met in a text and one that is known. */
async function used() {
  repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  await repo.append({
    type: "LanguageProfileSet",
    profile: { ...defaultProfile("nl", [], "native"), starterFrom: 1 },
  });
  await repo.appendAll([
    ...usedApp(),
    ...storyText("t1", "Hier is een gracht. Daar is een brug."),
    ...tapped("t1", ["gracht", "brug"], Date.now() - HOUR),
    cards([
      { key: "straat", id: 700, due: Date.now() + 60 * DAY, lastReview: Date.now() - 9 * DAY },
    ]),
    // A card that comes in with its schedule counts as marked "I know it", which would wait for its
    // check.
    stateSet("straat", "learning"),
  ]);
}

it("a visit after which nothing was written reads nothing, and a write behind the page counts", async () => {
  await used();
  const live = createLiveServices(repo);
  // The first start of a day makes its plan behind the page, and that is a write.
  await live.autoSync?.("start");
  await live.today?.();
  const slips = vi.fn(live.slips);
  const practiceOverview = vi.fn(live.practiceOverview);
  const history = createMemoryHistory({ initialEntries: ["/practice"] });
  render(<App services={{ ...live, slips, practiceOverview }} history={history} />);
  const visit = async () => {
    act(() => history.push("/settings"));
    await waitFor(() => expect(document.querySelector(".practice")).toBeNull());
    slips.mockClear();
    practiceOverview.mockClear();
    act(() => history.push("/practice"));
    await screen.findByText("Exercises", undefined, { timeout: 10_000 });
    await pause(1200);
    return [
      slips.mock.calls.filter(([place]) => place === "practice").length,
      practiceOverview.mock.calls.length,
    ];
  };
  await screen.findByText("Exercises", undefined, { timeout: 10_000 });
  await pause(3000);
  expect(await visit()).toEqual([0, 0]);
  // Past the rule around the services of the page (learnerData.ts).
  await live.recordLookup("t1", "gracht");
  expect(await visit()).toEqual([1, 1]);
  expect(await visit()).toEqual([0, 0]);
}, 60_000);

it("a plan of the day that can't be saved is not made again and again, and the slips come", async () => {
  await used();
  const { append } = repo;
  const plans = vi.fn();
  const full: VuurtorenRepository = {
    ...repo,
    append: async (event, press) => {
      if (event.type !== "TodayPlanned") return append(event, press);
      plans();
      // Without an end the test could not say what is wrong.
      if (plans.mock.calls.length > 30) return append(event, press);
      throw new Error("disk full");
    },
  };
  const live = createLiveServices(full);
  const slips = vi.fn(live.slips);
  const history = createMemoryHistory({ initialEntries: ["/practice"] });
  render(<App services={{ ...live, slips }} history={history} />);
  await screen.findByRole("button", { name: "Practice these words" }, { timeout: 5000 });
  await pause(1000);
  expect(plans).toHaveBeenCalled();
  expect(slips.mock.calls.length).toBeLessThan(5);
}, 30_000);
