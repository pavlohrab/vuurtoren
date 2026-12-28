/** The beam after a lesson: when it plays, and what a tap does to it. */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { type Mock, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFeel, DEFAULT_FEEL } from "../../practice/feel.js";
import { forgetFinished, lessonFinished } from "../lessonToday.js";
import { beamChange } from "./Beam.js";
import { cards, dayOf, lesson } from "../lesson/testDay.js";
import { demo, renderApp } from "./testKit.js";

/** jsdom has no animations: these only say what was asked, and end when they are told to. */
interface Played {
  el: Element;
  frames: Keyframe[];
  options: KeyframeAnimationOptions;
  finish: Mock<() => void>;
}
let played: Played[] = [];
const fills = () => played.filter((p) => p.el.classList.contains("td-beam-fill"));
const sparks = () => played.filter((p) => p.el.classList.contains("td-spark"));

beforeEach(() => {
  played = [];
  localStorage.setItem("vuurtoren.note050", "seen");
  Object.assign(Element.prototype, {
    getAnimations: () => [],
    animate(this: Element, frames: Keyframe[], options: KeyframeAnimationOptions) {
      let end = () => {};
      const finished = new Promise<void>((r) => (end = r));
      const a = { el: this, frames, options, finished, finish: vi.fn(() => end()) };
      played.push(a);
      return a;
    },
  });
});
afterEach(() => {
  delete (Element.prototype as Partial<Element>).animate;
  delete (Element.prototype as Partial<Element>).getAnimations;
  vi.unstubAllGlobals();
  vi.useRealTimers();
  forgetFinished();
  localStorage.clear();
  sessionStorage.clear();
});

const start = () => screen.findByRole("link", { name: "Continue" });
async function finishLesson() {
  await userEvent.click(await start());
  await screen.findByRole("button", { name: /sister/ });
  // A question takes no tap in its first moment.
  await waitFor(
    () => {
      if (!screen.queryByRole("button", { name: /^Finish/ }))
        fireEvent.click(screen.getByRole("button", { name: /sister/ }));
      expect(screen.getByRole("button", { name: /^Finish/ })).toBeVisible();
    },
    { timeout: 3000 },
  );
  const back = { name: /^(Stop here|Back to Today)$/ };
  await waitFor(() => {
    const go = screen.queryByRole("button", { name: /^Finish/ });
    if (go) fireEvent.click(go);
    expect(screen.getByRole("link", back)).toBeVisible();
  });
  // The end of a lesson takes no tap in its first moment.
  await act(() => new Promise((done) => setTimeout(done, 450)));
  played = [];
  await userEvent.click(screen.getByRole("link", back));
}

it("what the beam plays", () => {
  expect([beamChange(null, 2), beamChange(2, 2), beamChange(1, 2)]).toEqual([
    "none",
    "none",
    "segment",
  ]);
  // A part of a lesson is no lesson, fewer lessons are none, and the last one lights it all.
  expect([beamChange(1, 1.5), beamChange(2, 1), beamChange(0.5, 1), beamChange(3, 4, 4)]).toEqual([
    "none",
    "none",
    "segment",
    "lit",
  ]);
});

describe("after a lesson", () => {
  it("the new piece fills once, and not on the next visit", async () => {
    const { history } = renderApp("/", demo({ day: "walk" }));
    await finishLesson();
    await waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()[0]!.frames).toEqual([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }]);
    expect(sparks()).toHaveLength(0);
    // The old count is longer than the new one: its arrow comes with the new one, not under it.
    const arrow = document.querySelector(".td-count > svg");
    expect(played.find((p) => p.el === arrow)?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(await start()).toBeVisible();
    played = [];
    act(() => history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    act(() => history.push("/"));
    await start();
    expect(fills()).toHaveLength(0);
  });

  it("the flashcards light their piece too, and the lesson stands on the card", async () => {
    const services = demo({ day: "normal" });
    const app = renderApp("/", services);
    await start();
    const { cards } = await services.reviewQueue();
    for (const c of cards) {
      await services.answerReview(c.cardId, 3, 1000);
      // The second Good of a new word ends its learning steps.
      if (c.returns?.[3]) await services.answerReview(c.cardId, 3, 1000);
    }
    lessonFinished(1);
    await app.hideAndShow();
    await waitFor(() => expect(fills()).toHaveLength(1));
    expect(fills()[0]!.frames).toEqual([{ transform: "scaleX(0)" }, { transform: "scaleX(1)" }]);
    expect(sparks()).toHaveLength(0);
    expect(await screen.findByRole("heading", { level: 2, name: "Lesson" })).toBeVisible();
  });

  it("with rounds only the end of a round lights its piece", async () => {
    const services = demo({ day: "normal" });
    await services.saveSettings({ mixRounds: true });
    const app = renderApp("/", services);
    await start();
    const { cards } = await services.reviewQueue();
    for (const c of cards.slice(0, 20)) await services.answerReview(c.cardId, 3, 1000);
    lessonFinished(1);
    await app.hideAndShow();
    await screen.findByRole("heading", { level: 2, name: "Lesson" });
    expect(fills()).toHaveLength(0);
    services.finishDayLesson!(2);
    lessonFinished(2);
    await app.hideAndShow();
    await screen.findByRole("heading", { level: 2, name: "Flashcards" });
    await waitFor(() => expect(fills()).toHaveLength(1));
  });

  it("a tap ends it all, and reaches its button", async () => {
    const { history } = renderApp("/", demo({ day: "walk" }));
    await finishLesson();
    await waitFor(() => expect(fills()).toHaveLength(1));
    const all = [...played];
    await userEvent.click(await start());
    for (const p of all) expect(p.finish).toHaveBeenCalled();
    expect(document.querySelector(".td-ghost, .td-beam-glow")).toBeNull();
    await waitFor(() => expect(history.location.pathname).toBe("/lesson"));
  });

  it("the words that were there are not read out", async () => {
    renderApp("/", demo({ day: "walk" }));
    await finishLesson();
    await waitFor(() => expect(document.querySelector(".td-ghost")).not.toBeNull());
    for (const old of document.querySelectorAll(".td-ghost")) {
      expect(old).toHaveAttribute("aria-hidden", "true");
      expect(old).toHaveAttribute("inert");
    }
    expect(screen.getByRole("button", { name: "18 of 40 done" })).toBeVisible();
  });

  it("the last lesson turns the light, and five sparks leave the lantern", async () => {
    renderApp("/", demo({ day: "walkend" }));
    await finishLesson();
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    await waitFor(() =>
      expect(played.some((p) => JSON.stringify(p.frames).includes("scaleY(0.12)"))).toBe(true),
    );
    expect(new Set(sparks().map((p) => p.el)).size).toBe(5);
  });

  it("after the last lesson Continue reading fills 150 ms after the light lands", async () => {
    renderApp("/", demo({ day: "walkend" }));
    expect(await screen.findByRole("link", { name: /^(Continue|Start) reading$/ })).toHaveClass(
      "k-link",
    );
    await finishLesson();
    await waitFor(() => expect(sparks()).not.toHaveLength(0));
    const button = screen.getByRole("link", { name: /^(Continue|Start) reading$/ });
    expect(button).toHaveClass("k-btn--primary");
    const [fill] = played.filter((p) => p.el === button);
    expect(fill!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    // It starts at 150, the piece fills 60 behind it in 500, and 150 more.
    expect(fill!.options.delay).toBe(860);
    // Meanwhile the quiet link stands over it, and takes no tap.
    const quiet = document.querySelector(".cr-text .td-ghost")!;
    expect(quiet.querySelector(".k-link")).toHaveTextContent(button.textContent!);
    expect(quiet).toHaveAttribute("inert");
    await userEvent.click(button);
    expect(document.querySelector(".td-ghost")).toBeNull();
  });

  it("after days away Continue reading fills with the light too", async () => {
    renderApp("/", demo({ day: "walklit" }));
    await finishLesson();
    await waitFor(() => expect(sparks()).not.toHaveLength(0));
    const button = screen.getByRole("link", { name: /^(Continue|Start) reading$/ });
    expect(button).toHaveClass("k-btn--primary");
    const [fill] = played.filter((p) => p.el === button);
    expect(fill?.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(document.querySelector(".cr-text .td-ghost")).not.toBeNull();
  });

  it("lit again: five sparks leave the lantern", async () => {
    renderApp("/", demo({ day: "walklit" }));
    await finishLesson();
    await waitFor(() => expect(new Set(sparks().map((p) => p.el)).size).toBe(5));
  });

  it.each(["the system", "Movement"])("with less motion by %s the piece only fades", async (by) => {
    if (by === "Movement") writeFeel({ ...DEFAULT_FEEL, movement: false });
    else
      vi.stubGlobal("matchMedia", (q: string) => ({
        matches: q.includes("reduce"),
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
    renderApp("/", demo({ day: "walk" }));
    await finishLesson();
    await waitFor(() => expect(fills()).toHaveLength(1));
    expect(played.flatMap((p) => p.frames).some((f) => "transform" in f)).toBe(false);
  });
});

describe("nothing plays", () => {
  const shown = (done: number, day = "walkend") => {
    renderApp("/", demo({ day: day as "walkend" }));
    return { done };
  };
  /** Today showed `done` lessons of this day in this tab before. */
  const before = async (done: number) => {
    const day = (await demo({ day: "walkend" }).today())!.plan.day;
    sessionStorage.setItem("vuurtoren.beam", JSON.stringify({ day, done }));
    return day;
  };

  it("when another device did the lesson", async () => {
    await before(2);
    shown(3);
    await start();
    expect(fills()).toHaveLength(0);
  });

  it("on a tab that did not show the day before", async () => {
    lessonFinished(3);
    shown(3);
    await start();
    expect(fills()).toHaveLength(0);
  });

  it("when the study day turned after the lesson", async () => {
    const day = await before(2);
    vi.spyOn(Date, "now").mockReturnValueOnce(day - 60_000);
    lessonFinished(3);
    shown(3);
    await start();
    expect(fills()).toHaveLength(0);
  });

  it("and it plays when a lesson ended here", async () => {
    await before(2);
    lessonFinished(3);
    shown(3);
    await start();
    expect(fills()).toHaveLength(1);
    cleanup();
    played = [];
    shown(3);
    await start();
    expect(fills()).toHaveLength(0);
  });

  it("when the lesson that ended here was shown before, and another device did the next one", async () => {
    await before(2);
    lessonFinished(2);
    shown(3);
    await start();
    expect(fills()).toHaveLength(0);
  });

  it.each([
    ["more words", "/review?more=new&from=today"],
    ["Practice", "/practice?words=huis&start=1"],
    ["a grammar topic", "/grammar/de-het/practice"],
  ])(
    "after a lesson of %s, also when the day's count rose meanwhile",
    async (_name, url) => {
      writeFeel({ ...DEFAULT_FEEL, sounds: false, sayDutch: false });
      await before(2);
      const services = demo({ day: "walkend" });
      // The same easy exercises in every lesson: which page ends it is what counts here.
      const start10 = () => services.startMoreWords();
      const { history } = renderApp(url, {
        ...services,
        startPractice: start10,
        startTopicPractice: start10,
      });
      await waitFor(
        async () => {
          const go = screen.queryByRole("button", { name: /^(Continue|Finish)/ });
          const show = screen.queryByRole("button", { name: /^Show answer/ });
          if (go ?? show) fireEvent.click((go ?? show)!);
          else fireEvent.keyDown(document.body, { key: url.startsWith("/review") ? "3" : "1" });
          expect(document.querySelector(".ld, .review-end")).not.toBeNull();
        },
        { timeout: 20_000, interval: 60 },
      );
      act(() => history.push("/"));
      await start();
      expect(fills()).toHaveLength(0);
    },
    30_000,
  );

  it("when the lesson was left", async () => {
    renderApp("/", demo({ day: "walk" }));
    await userEvent.click(await start());
    await screen.findByRole("button", { name: /sister/ });
    played = [];
    fireEvent.click(await screen.findByRole("button", { name: "Close the lesson" }));
    await start();
    expect(fills()).toHaveLength(0);
  });
});

describe("flashcards of today that were stopped before their end", () => {
  const layers = () => [
    ...new Set(
      [...document.querySelectorAll(".td-plate .td-lh [data-on]")].map((p) =>
        p.getAttribute("data-layer"),
      ),
    ),
  ];
  const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));

  /**
   * From Today to two flashcards, and `n` of them answered. With `repairs` the first answer takes
   * a layer away. `slowEnd` holds the reading of the day that the end after the last card needs.
   */
  async function stop(n: number, { repairs = true, slowEnd = false } = {}) {
    const full = await demo().reviewQueue();
    const { plan } = (await demo({ day: "walk" }).today())!;
    let left = full.cards.slice(0, 2);
    let held = slowEnd;
    let release = () => {};
    const { history } = renderApp("/", {
      ...demo({ day: "back" }),
      reviewQueue: async () => ({
        ...full,
        cards: [...left],
        remaining: left.length,
        waiting: 0,
        nextDue: null,
        waits: 0,
      }),
      answerReview: async (cardId) => {
        left = left.filter((c) => c.cardId !== cardId);
        return { reviewId: String(cardId) };
      },
      today: async () => {
        if (held && !left.length) {
          held = false;
          await new Promise<void>((r) => (release = r));
        }
        return { ...dayOf([cards(2, 2 - left.length), lesson(7, 6)]), plan };
      },
      weather: async () => ({
        stage: repairs && left.length < 2 ? 1 : 2,
        lit: false,
        days: 16,
        note: false,
      }),
    });
    await screen.findByRole("link", { name: "Continue" }, { timeout: 8000 });
    await waitFor(() => expect(layers()).toContain("rust"));
    await waitFor(() => expect(layers()).toContain("moss"));
    const before = layers().sort();
    act(() => history.push("/review?from=today"));
    const user = userEvent.setup();
    for (let i = 0; i < n; i++) {
      await screen.findByRole("button", { name: /Show answer/ });
      await user.keyboard(" ");
      await user.keyboard("3");
    }
    if (n < 2) await screen.findByRole("button", { name: /Show answer/ });
    else await screen.findByText("Checking for more cards…");
    played = [];
    await user.click(screen.getByRole("button", { name: "Close Review" }));
    // The day that the end asked for comes after the learner has left.
    release();
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await waitFor(() => expect(document.querySelector(".td-plate .td-beam")).not.toBeNull());
    return { before };
  }

  it.each([
    ["in the middle", 1, {}],
    ["after the last card, before the end has come", 2, { slowEnd: true }],
  ])("%s, the light reaches the beam before the layer goes", async (_name, n, how) => {
    const { before } = await stop(n, how);
    // Up to where the beam is: a half of the flashcards' segment, or the whole of it.
    await waitFor(() =>
      expect(fills()[0]?.frames).toEqual([
        { transform: "scaleX(0)" },
        { transform: `scaleX(${n / 2})` },
      ]),
    );
    await wait(300);
    expect(layers().sort()).toEqual(before);
    await waitFor(() => expect(layers().sort()).not.toEqual(before), { timeout: 2000 });
  });

  it("without a repair nothing plays", async () => {
    await stop(1, { repairs: false });
    await wait(500);
    expect(played.filter((p) => p.el.closest(".td-beam, .td-ghost"))).toHaveLength(0);
  });

  it("with less motion nothing moves", async () => {
    writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
    await stop(1);
    await wait(500);
    expect(played.flatMap((p) => p.frames).filter((f) => "transform" in f)).toEqual([]);
  });
});

describe("a count that a sync changes while Today is on the screen", () => {
  /** Two more items were done on another device. */
  async function synced() {
    let view = (await demo({ day: "walkend" }).today())!;
    const more = { ...view, progress: { ...view.progress, done: view.progress.done + 2 } };
    const app = renderApp("/", { ...demo({ day: "walkend" }), today: async () => view });
    const row = await screen.findByRole("button", { name: /^\d+ of 40/ });
    const before = row.querySelector("b")!.textContent!;
    expect(rolls()).toHaveLength(0);
    view = more;
    await app.hideAndShow();
    await waitFor(() => expect(row.querySelector("b")!.textContent).not.toBe(before));
    return { row, before };
  }
  const rolls = () => played.filter((p) => p.el.closest(".td-count"));

  it("rolls from the old number to the new one, and lights nothing", async () => {
    const { row, before } = await synced();
    const [old, now] = rolls();
    // "of 40" stands still: only the number before it rolls.
    expect(old!.el.textContent).toBe(before.split(" of ")[0]);
    expect(old!.el).toHaveAttribute("aria-hidden", "true");
    expect(now!.el).toBe(row.querySelector("b > span"));
    expect(row.querySelector("b")).toHaveTextContent(/^\d+ of 40$/);
    expect(rolls().map((p) => p.options.duration)).toEqual([300, 300]);
    expect(fills()).toHaveLength(0);
    act(() => rolls().forEach((p) => p.finish()));
    await waitFor(() => expect(row.querySelector(".td-ghost")).toBeNull());
  });

  it("is just there with less motion", async () => {
    writeFeel({ ...DEFAULT_FEEL, movement: false });
    await synced();
    expect(rolls()).toHaveLength(0);
  });
});
