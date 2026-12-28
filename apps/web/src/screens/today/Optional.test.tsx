import { cleanup, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { demo, renderApp } from "./testKit.js";

// A computer leaves out two of its parts (TodayComputer.test.tsx).
beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const day = (patch: Partial<AppServices> = {}) => ({ ...demo({ day: "normal" }), ...patch });
const optional = () => screen.findByRole("region", { name: "Optional" });
const NONE = { met: null, mistakes: null, more: null, topics: [] };

describe("Today, Optional", () => {
  it("slips and the last part", async () => {
    // Lessons only, none done: no flashcard is open.
    renderApp("/", demo({ day: "walk" }));
    const o = await optional();
    await within(o).findByRole("link", { name: /Exam.*Lezen/ });
    const links = within(o).getAllByRole("link");
    expect(links.map((l) => l.textContent?.match(/^[A-Z][a-z]+( [a-z]+)*/)?.[0])).toHaveLength(5);
    const met = within(o).getByRole("link", { name: /Words you met while reading/ });
    const to = new URL(met.getAttribute("href")!, "http://x");
    // Flashcards, as new words start as flashcards (300).
    expect(to.pathname + to.search).toBe("/review?more=met&from=today");
    expect(within(o).getByRole("link", { name: /Your mistakes this week/ })).toBeVisible();
    const more = within(o).getByRole("link", { name: /^Learn new words 10 / });
    const lesson = new URL(more.getAttribute("href")!, "http://x");
    expect(lesson.pathname).toBe("/lesson");
    expect([...lesson.searchParams.keys()].sort()).toEqual(["from", "more"]);
    expect(within(o).getByRole("link", { name: /Grammar, \d+% right/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/grammar/"),
    );
    expect(within(o).getByRole("link", { name: /Exam.*Lezen/ })).toHaveAttribute(
      "href",
      "/exam/lezen",
    );
    expect(o.querySelector(".k-btn--primary")).toBeNull();
  });

  it.each(["normal", "half"] as const)(
    "no new words while the day's flashcards are open (%s)",
    async (kind) => {
      renderApp("/", demo({ day: kind }));
      const o = await optional();
      await within(o).findByRole("link", { name: /Your mistakes this week/ });
      expect(within(o).queryByRole("link", { name: /^Learn new words/ })).toBeNull();
    },
  );

  it("no new words while due words did not fit in the day (244)", async () => {
    const services = demo({ day: "walk" });
    const view = (await services.today())!;
    renderApp("/", {
      ...services,
      today: async () => ({ ...view, plan: { ...view.plan, spread: 12 } }),
    });
    const o = await optional();
    await within(o).findByRole("link", { name: /Your mistakes this week/ });
    expect(within(o).queryByRole("link", { name: /^Learn new words/ })).toBeNull();
  });

  it("with words in Anki the words you met stay a lesson", async () => {
    renderApp("/", demo({ mode: "connected" }));
    const o = await optional();
    const met = await within(o).findByRole("link", { name: /Words you met while reading/ });
    const to = new URL(met.getAttribute("href")!, "http://x");
    expect(to.pathname).toBe("/practice");
    expect([...to.searchParams.keys()].sort()).toEqual(["from", "start", "words"]);
  });

  it("no words to meet: the slip is gone", async () => {
    renderApp("/", day({ slips: async () => NONE, lastPart: async () => ({ kind: "talk" }) }));
    const o = await optional();
    expect(await within(o).findByRole("link", { name: "Talk" })).toBeVisible();
    expect(within(o).queryByText("Words you met while reading")).toBeNull();
  });

  it("nothing at all: no Optional, whatever the story and news", async () => {
    const services = day({ slips: async () => NONE, lastPart: async () => null });
    const slips = vi.spyOn(services, "slips");
    renderApp("/", services);
    await screen.findByRole("region", { name: "Today's story and news" });
    await waitFor(() => expect(slips).toHaveResolved());
    await waitFor(() => expect(screen.queryByRole("region", { name: "Optional" })).toBeNull());
  });

  it("asks for the slips only after the day is known", async () => {
    let give!: () => void;
    const held = new Promise<void>((done) => (give = done));
    const services = day();
    const today = services.today.bind(services);
    const slips = vi.spyOn(services, "slips");
    renderApp("/", Object.assign(services, { today: async () => (await held, today()) }));
    await screen.findByRole("heading", { level: 1 });
    expect(slips).not.toHaveBeenCalled();
    give();
    await waitFor(() => expect(slips).toHaveBeenCalled());
  });

  it("a finished day has no Learn new words", async () => {
    renderApp("/", demo({ day: "done" }));
    const o = await optional();
    await within(o).findByRole("link", { name: /Your mistakes this week/ });
    expect(within(o).queryByRole("link", { name: /^Learn new words/ })).toBeNull();
  });
});

it("on a day with nothing only the card offers new words", async () => {
  renderApp("/", demo({ day: "none" }));
  expect(await screen.findByRole("link", { name: /Learn 10 new words/ })).toBeVisible();
  await screen.findByRole("region", { name: "Optional" });
  expect(screen.queryByRole("link", { name: /^Learn new words/ })).toBeNull();
});
