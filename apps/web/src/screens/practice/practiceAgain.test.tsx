/** Practice opened again reads nothing when nothing was written, and never shows an old number. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { nextStudyDayStart } from "@app/core";
import { type VuurtorenRepository, contentHash } from "@app/db";
import { App } from "../../App.js";
import { clearDegraded, reportDegraded, resetDegraded } from "../../services/degraded.js";
import { createMockServices } from "../../services/mock.js";
import { studyChanged, watchWrites } from "../../services/studyWrites.js";
import { tapped } from "../../services/todayEvents.js";
import {
  AT_9,
  DAY,
  MIN,
  cards,
  closeAll,
  saved,
  storyText,
  tappedFour,
  todaySetup,
} from "../../services/todayTestKit.js";
import type { AppServices, CountedOverview } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { saving } from "../answerSaves.js";

beforeEach(() => layout("phone"));
afterEach(async () => {
  vi.useRealTimers();
  cleanup();
  resetDegraded();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
  await closeAll();
});

const KNOWN = /^Words you know/;
const knownSlip = () => screen.findByRole("button", { name: KNOWN }, { timeout: 5000 });
/** The tile of Words, which reads the same slips as Practice. */
const metTile = () =>
  screen.findByRole("link", { name: /^Words you met while reading/ }, { timeout: 5000 });
const settled = () => act(() => new Promise((done) => setTimeout(done, 150)));

/** The app on Practice with its two reads counted. */
async function open(given: Partial<AppServices> = {}) {
  const base = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    lessonSources: async () => ({ weak: null, tomorrow: [] }),
    ...given,
  } as AppServices;
  const slips = vi.fn(base.slips);
  const overview = vi.fn(base.practiceOverview);
  const services = { ...base, slips, practiceOverview: overview } as AppServices;
  const history = createMemoryHistory({ initialEntries: ["/practice"] });
  const app = render(<App services={services} history={history} />);
  await knownSlip();
  await waitFor(() => expect(overview).toHaveBeenCalled());
  await settled();
  /** Of Practice: Today asks for slips of its own. */
  const reads = () => ({
    slips: slips.mock.calls.filter(([place]) => place === "practice").length,
    overview: overview.mock.calls.length,
  });
  const leave = async () => {
    act(() => history.push("/settings"));
    await waitFor(() => expect(document.querySelector(".practice")).toBeNull());
    await settled();
  };
  const back = async (to = "/practice") => {
    act(() => history.push(to));
    await knownSlip();
    await settled();
  };
  const words = async () => {
    act(() => history.push("/words"));
    const tile = await metTile();
    await settled();
    return tile;
  };
  return { app, services, history, reads, leave, back, words };
}

/** What was read between leaving and coming back, with `meanwhile` in between. */
async function between(
  p: Awaited<ReturnType<typeof open>>,
  meanwhile: () => unknown = () => undefined,
) {
  await p.leave();
  const before = p.reads();
  await act(async () => void (await meanwhile()));
  await p.back();
  const after = p.reads();
  return { slips: after.slips - before.slips, overview: after.overview - before.overview };
}
const NONE = { slips: 0, overview: 0 };
const BOTH = { slips: 1, overview: 1 };

const kitOn = () =>
  todaySetup({
    starter: [],
    events: [
      ...tappedFour(),
      ...storyText("t2", "Nog een markt."),
      cards([{ key: "straat", id: 700, due: AT_9 + 60 * DAY, lastReview: AT_9 - 9 * DAY }]),
    ],
  });
const over = async (kit: Awaited<ReturnType<typeof kitOn>>) =>
  open(kit.services as unknown as Partial<AppServices>);

describe("Practice opened again", () => {
  it("reads nothing when nothing was written, and its slips can be pressed at once", async () => {
    const p = await open();
    expect(await between(p)).toEqual(NONE);
    expect(await between(p)).toEqual(NONE);
    await p.leave();
    act(() => p.history.push("/practice"));
    // Without a wait for a read.
    await screen.findByRole("button", { name: KNOWN });
    expect(p.reads()).toEqual({ slips: 1, overview: 1 });
  });

  it("reads nothing over the real services either, once the day has its plan", async () => {
    const p = await over(await kitOn());
    await between(p);
    expect(await between(p)).toEqual(NONE);
  });

  it("reads both after an answer and after a tap", async () => {
    const kit = await kitOn();
    const p = await over(kit);
    await between(p);
    expect(await between(p, () => kit.repo.appendAll(tapped("t2", ["markt"], AT_9)))).toEqual(BOTH);
    // Today makes its plan again for a saved word, so the slips can be read twice.
    const after = await between(p, () => kit.repo.append(saved(["brug"])));
    expect(after.slips).toBeGreaterThan(0);
    expect(after.overview).toBe(1);
    expect((await p.words()).textContent).not.toContain("brug");
    // The count began before that plan, so it is read once more.
    await between(p);
    expect(await between(p)).toEqual(NONE);
  });

  it("shows the new words after a tap in another text", async () => {
    const kit = await kitOn();
    const p = await over(kit);
    expect((await p.words()).textContent).toContain("4");
    await p.leave();
    kit.clock.set(AT_9 + MIN);
    await kit.repo.appendAll(tapped("t2", ["markt"], AT_9 + MIN));
    expect((await p.words()).textContent).toContain("markt");
  });

  it("reads both after a sync that brought changes", async () => {
    const kit = await kitOn();
    const other = await todaySetup({ deviceId: "b", starter: [], events: [saved(["huis"])] });
    const p = await over(kit);
    await between(p);
    const events = await other.repo.exportEvents(undefined, 9999, "b");
    const after = await between(p, () => kit.repo.importEvents(events));
    expect(after.slips).toBeGreaterThan(0);
    expect(after.overview).toBe(1);
  });

  it("reads both after a text's analysis ended in the background", async () => {
    const kit = await kitOn();
    const p = await over(kit);
    await between(p);
    const text = (await kit.repo.getText("t2"))!;
    const analysis = {
      textId: "t2",
      contentHash: contentHash(text.content),
      tokens: text.tokens ?? [],
      analyzerVersion: "9",
    };
    expect(await between(p, () => kit.repo.saveTextAnalysis(analysis))).toEqual(BOTH);
  });

  it("reads both after a new plan, and the slips at once when they are in view", async () => {
    const kit = await kitOn();
    const p = await over(kit);
    await between(p);
    const plan = (await kit.services.today())!.plan;
    const planned = () =>
      kit.repo.append({
        type: "TodayPlanned",
        lang: "nl",
        day: plan.day,
        dayEnd: plan.dayEnd,
        plan,
      });
    expect(await between(p, planned)).toEqual(BOTH);
    const before = p.reads().slips;
    await act(async () => void (await planned()));
    await waitFor(() => expect(p.reads().slips).toBe(before + 1));
    await settled();
    expect(p.reads().slips).toBe(before + 1);
  });

  it("reads both when the English of a word came in, which no table has", async () => {
    const p = await open();
    expect(await between(p, studyChanged)).toEqual(BOTH);
  });

  it("reads both when the server that prepares texts goes away or comes back", async () => {
    const p = await open();
    expect(await between(p, () => reportDegraded("nlp", "away"))).toEqual(BOTH);
    expect(await between(p)).toEqual(NONE);
    expect(await between(p, () => clearDegraded("nlp"))).toEqual(BOTH);
  });

  it("reads both while a write is still under way", async () => {
    const p = await open();
    let end!: () => void;
    const repo = watchWrites({
      append: () => new Promise<void>((done) => (end = done)),
    } as unknown as VuurtorenRepository);
    expect(await between(p, () => void repo.append({} as never))).toEqual(BOTH);
    end();
    await settled();
    // They were read while it ran, so they may miss it.
    expect(await between(p)).toEqual(BOTH);
    expect(await between(p)).toEqual(NONE);
  });

  it("waits for an answer that is still being saved", async () => {
    const p = await open();
    await p.leave();
    let end!: () => void;
    void saving(new Promise<void>((done) => (end = done)));
    const before = p.reads().slips;
    act(() => p.history.push("/practice"));
    await screen.findByText("Words you know");
    await settled();
    // Its number can't be pressed.
    expect(screen.queryByRole("button", { name: KNOWN })).toBeNull();
    end();
    await knownSlip();
    expect(p.reads().slips).toBe(before + 1);
  });
});

describe("Practice opened while a press before it is still on its way", () => {
  /** Saves of the services that wait until they are let go, one by one. */
  const held = () => {
    const ends: (() => void)[] = [];
    const base = createMockServices({ latencyMs: 0, native: true, day: "normal" });
    const wait = () => new Promise<void>((done) => ends.push(done));
    return {
      ends,
      services: {
        ...base,
        answerReview: async (...a: Parameters<typeof base.answerReview>) => {
          await wait();
          return base.answerReview(...a);
        },
        undoReview: async (...a: Parameters<typeof base.undoReview>) => {
          await wait();
          return base.undoReview(...a);
        },
      } as AppServices,
    };
  };
  const press = (...keys: string[]) => {
    for (const key of keys) fireEvent.keyDown(window, { key });
  };
  /** Practice from Review: no slip can be pressed until every save of `ends` is done. */
  async function offUntil(
    p: Awaited<ReturnType<typeof open>>,
    ends: (() => void)[],
    saves: number,
  ) {
    act(() => p.history.push("/practice"));
    await screen.findByText("Words you know");
    for (let n = 0; n < saves; n++) {
      await waitFor(() => expect(ends.length).toBeGreaterThan(n));
      await settled();
      expect(screen.queryByRole("button", { name: KNOWN })).toBeNull();
      ends[n]!();
    }
    await knownSlip();
  }
  const cardShown = () =>
    waitFor(() => expect(document.querySelector(".review-card")).not.toBeNull());

  it("shows no slip to press before two answers of Review are saved, one after the other", async () => {
    const { ends, services } = held();
    const p = await open(services);
    act(() => p.history.push("/review"));
    await cardShown();
    press(" ", "3", " ", "3");
    await waitFor(() => expect(ends).toHaveLength(1));
    await offUntil(p, ends, 2);
  });

  it("nor before an undo of Review is", async () => {
    const { ends, services } = held();
    const p = await open(services);
    act(() => p.history.push("/review"));
    await cardShown();
    press(" ", "3");
    await waitFor(() => expect(ends).toHaveLength(1));
    ends[0]!();
    await settled();
    press("z");
    await waitFor(() => expect(ends).toHaveLength(2));
    ends.shift();
    await offUntil(p, ends, 1);
  });
});

describe("Practice opened again, by the clock", () => {
  const at = (ms: number) => vi.setSystemTime(ms);
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"], now: AT_9 });
  });

  it("reads both after five minutes and not before", async () => {
    const p = await open();
    const from = Date.now();
    expect(await between(p, () => at(from + 4 * MIN))).toEqual(NONE);
    expect(await between(p, () => at(from + 6 * MIN))).toEqual(BOTH);
  });

  it("reads both after 4:00", async () => {
    at(nextStudyDayStart(AT_9) - MIN);
    const p = await open();
    expect(await between(p, () => at(nextStudyDayStart(AT_9) + MIN))).toEqual(BOTH);
  });
});

describe("the count of Practice", () => {
  const mock = () => createMockServices({ latencyMs: 0, native: true, day: "normal" });
  const NOTE = /fewer kinds of\s+exercise/;

  it("keeps its note about fewer kinds of exercise until the server is back", async () => {
    let degraded = true;
    const real = mock();
    const p = await open({
      practiceOverview: async (...o) => ({ ...(await real.practiceOverview(...o)), degraded }),
    });
    expect(await screen.findByText(NOTE)).toBeVisible();
    expect(await between(p)).toEqual(NONE);
    expect(screen.getByText(NOTE)).toBeVisible();
    // As the services tell it (watchServer).
    const back = () => {
      degraded = false;
      studyChanged();
    };
    expect(await between(p, back)).toEqual(BOTH);
    expect(screen.queryByText(NOTE)).toBeNull();
  });

  it("is read again when the page was left before it was complete", async () => {
    const real = mock();
    let calls = 0;
    const p = await open({
      practiceOverview: async (ask, watch) => {
        const whole = await real.practiceOverview(ask);
        if (calls++ > 0) return whole;
        watch?.onPart?.({ ...whole, counting: true } as CountedOverview);
        return new Promise(() => undefined);
      },
    });
    expect(await between(p)).toEqual({ slips: 0, overview: 1 });
    expect(await between(p)).toEqual(NONE);
  });

  it("starts the lesson of ?start=1, or says that there is none, with the count it has", async () => {
    const start = vi.fn(async () => []);
    const real = mock();
    const p = await open({
      startPractice: start,
      practiceOverview: async (...o) => ({
        ...(await real.practiceOverview(...o)),
        due: 0,
        dueBySkill: {},
        waitingBySkill: {},
        newAvailable: 0,
      }),
    });
    await p.leave();
    await p.back("/practice?start=1");
    await waitFor(() => expect(p.history.location.search).not.toContain("start"));
    expect(p.reads().overview).toBe(1);
  });
});
