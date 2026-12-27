/** The number of a level is the number of rows that a tap on it shows: the live services over a real database. */
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createLiveServices } from "../../services/live.js";
import { loadRows } from "./wordsList.js";
import { cards, joinWords } from "../../services/todayTestKit.js";

const DAY = 86_400_000;
/** jsdom lays nothing out, and the list draws only the rows in sight. */
const laidOut = [
  [Element.prototype, "clientHeight", 800],
  [Element.prototype, "clientWidth", 400],
  [HTMLElement.prototype, "offsetHeight", 60],
  [HTMLElement.prototype, "offsetWidth", 400],
] as const;
let real: (PropertyDescriptor | undefined)[] = [];
beforeEach(() => {
  real = laidOut.map(([on, name, size]) => {
    const was = Object.getOwnPropertyDescriptor(on, name);
    Object.defineProperty(on, name, { configurable: true, get: () => size });
    return was;
  });
  // A phone: its levels stand on the page.
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
});
afterEach(() => {
  laidOut.forEach(([on, name], i) => Object.defineProperty(on, name, real[i]!));
  localStorage.clear();
  vi.unstubAllGlobals();
});

describe("a level and its rows", () => {
  it("shows each counted word once: a meaning only, and a word merged under an older name", async () => {
    const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
    const now = Date.now();
    await repo.append(
      cards(
        // "water" has no row of its own, and "huis" goes into "zijn huis".
        ["zijn huis", "huis", "water~sea"].map((key, i) => ({
          key,
          id: 7000 + i,
          due: now + 40 * DAY,
          lastReview: now - DAY,
          stability: 60,
        })),
      ),
    );
    await joinWords(repo, "zijn huis", "huis");
    const history = createMemoryHistory({
      initialEntries: ["/words?state=known&level=1"],
    });
    // A person who is past the welcome pages.
    const services = createLiveServices(repo);
    const profile = async () => ({ lang: "nl" }) as never;
    render(<App services={{ ...services, languageProfile: profile }} history={history} />);
    const slow = { timeout: 15_000 };
    const band = await screen.findByRole("button", { name: /^A1 1 to 500 / }, slow);
    await waitFor(() => expect(band).toHaveTextContent(/2 of 500$/), slow);
    const rows = () =>
      [...document.querySelectorAll<HTMLElement>(".wl-row:not([data-meaning])")].map(
        (r) => r.dataset["key"],
      );
    await waitFor(() => expect(rows().sort()).toEqual(["water", "zijn huis"]), slow);
  }, 60_000);
});

it("a search finds a word by its meaning too", async () => {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  await repo.append(cards(["broer", "zus"].map((key, i) => ({ key, id: 7000 + i }))));
  const found = async (query: string) =>
    (await loadRows(createLiveServices(repo), null, { view: "all", query, limit: 1000 })).map(
      (r) => r.key,
    );
  expect(await found("english broer")).toEqual(["broer"]);
  expect(await found("Zus")).toEqual(["zus"]);
});

it("a card that is not a word is in no row, so in no count", async () => {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  await repo.append(
    cards([
      { key: null, id: 7100 },
      { key: "broer", id: 7101 },
    ]),
  );
  const rows = await loadRows(createLiveServices(repo), null, { view: "all", limit: 1000 });
  expect(rows.map((r) => r.key)).toEqual(["broer"]);
});
