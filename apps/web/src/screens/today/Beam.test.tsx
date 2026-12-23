/** The beam after a lesson: when it plays, and what a tap does to it. */
import { act, cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { writeFeel, DEFAULT_FEEL } from "../../practice/feel.js";
import { forgetFinished, lessonFinished } from "../lessonToday.js";
import { beamChange } from "./Beam.js";
import { demo, renderApp } from "./testKit.js";

/** jsdom has no animations: these only say what was asked, and end when they are told to. */
interface Played {
  el: Element;
  frames: Keyframe[];
  finish: ReturnType<typeof vi.fn>;
}
let played: Played[] = [];
const fills = () => played.filter((p) => p.el.classList.contains("td-beam-fill"));
const sparks = () => played.filter((p) => p.el.classList.contains("td-spark"));

beforeEach(() => {
  played = [];
  localStorage.setItem("vuurtoren.note050", "seen");
  Object.assign(Element.prototype, {
    getAnimations: () => [],
    animate(this: Element, frames: Keyframe[]) {
      let end = () => {};
      const finished = new Promise<void>((r) => (end = r));
      const a = { el: this, frames, finished, finish: vi.fn(() => end()) };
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

const start = () => screen.findByRole("link", { name: "Start lesson" });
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
    expect(await start()).toBeVisible();
    played = [];
    act(() => history.push("/library"));
    await screen.findByRole("heading", { level: 1, name: "Library" });
    act(() => history.push("/"));
    await start();
    expect(fills()).toHaveLength(0);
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
    expect(screen.getByText(/^Lesson 2 of 4/)).toBeVisible();
  });

  it("the last lesson turns the light, and without weather there are no sparks", async () => {
    renderApp("/", demo({ day: "walkend" }));
    await finishLesson();
    expect(await screen.findByRole("heading", { name: "Done for today" })).toBeVisible();
    await waitFor(() =>
      expect(played.some((p) => JSON.stringify(p.frames).includes("scaleY(0.12)"))).toBe(true),
    );
    expect(sparks()).toHaveLength(0);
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
    ["more words", "/lesson?more=1&from=today"],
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
          if (go) fireEvent.click(go);
          else fireEvent.keyDown(document.body, { key: "1" });
          expect(document.querySelector(".ld")).not.toBeNull();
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
