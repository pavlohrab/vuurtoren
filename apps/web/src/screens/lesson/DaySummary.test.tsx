/** The end of a day's lesson, over the app with its services stubbed where a number comes from. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { App } from "../../App.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { clearLesson } from "../practiceReturn.js";

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  cleanup();
  clearLesson();
  localStorage.clear();
  sessionStorage.clear();
});

const questions = (n: number, topic?: string): Exercise[] =>
  Array.from(
    { length: n },
    (_, i) =>
      ({
        id: `q-${i}`,
        kind: "meaning-choice",
        skill: "recognition",
        key: `woord${i}`,
        instruction: "Choose the meaning",
        prompt: { text: `woord${i}` },
        choices: [`goed${i}`, "fout"],
        answer: `goed${i}`,
        ...(topic ? { topic } : {}),
      }) as Exercise,
  );

interface Lesson {
  items?: number;
  /** How many of the first ones are answered wrong. */
  wrong?: number;
  topic?: string;
  more?: Partial<AppServices>;
}

/** Start the day's lesson and answer all of it. */
async function finish({ items = 2, wrong = 0, topic, more = {} }: Lesson = {}) {
  const mock = createMockServices({ latencyMs: 0, native: true });
  delete mock.comeBack;
  const exercises = questions(items, topic);
  const services: AppServices = {
    ...mock,
    startToday: async () => ({
      lesson: { step: "words", refs: [], index: 1, of: 1 } as never,
      stepName: "Your words",
      exercises,
      before: { done: 0, right: 0 },
    }),
    answerExercise: async (x, a) => ({
      grade: a.answer === x.answer ? "good" : "again",
      correct: a.answer === x.answer,
    }),
    ...more,
  };
  const history = createMemoryHistory({ initialEntries: ["/words"] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(document.querySelector("#content")).not.toBeNull());
  act(() => history.push("/lesson"));
  await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
  const user = userEvent.setup();
  let answered = 0;
  for (let step = 0; step < 40 && !done(); step++) {
    const shown = () => document.querySelector(".k-lesson")?.textContent;
    const before = shown();
    const go = screen.queryByRole("button", { name: /^(Continue|Finish)/ });
    if (go) await user.keyboard("{Enter}");
    else await user.keyboard(answered++ < wrong ? "2" : "1");
    // A wrong choice comes back at the end with the same words.
    await waitFor(() => expect(done() || shown() !== before).toBe(true));
  }
  await screen.findByRole("heading", { level: 1, name: /done$/ });
  return { user, history };
}
const done = () => screen.queryByRole("heading", { level: 1, name: /done$/ }) !== null;

describe("the first tests, before the change", () => {
  it("after a second lesson the page says how many lessons today, and its minutes", async () => {
    localStorage.setItem(
      "vuurtoren.practice.today",
      JSON.stringify({ day: new Date().toDateString(), n: 1 }),
    );
    await finish();
    expect((await screen.findByText(/2 lessons today/)).parentElement).toHaveTextContent("1 min");
  });
  it("two misses of one grammar point show Read about it with its topic", async () => {
    await finish({ items: 2, wrong: 2, topic: "de-het" });
    const link = await screen.findByRole("link", { name: "Read about it" });
    expect(link.parentElement).toHaveTextContent(/: 2 missed/);
  });
  it("with an open text the page has Continue reading, and Enter opens it", async () => {
    const { user, history } = await finish({
      // Nothing left to practice, so Enter is the reading's.
      more: { practiceOverview: () => new Promise<never>(() => {}) },
    });
    await screen.findByRole("link", { name: /Continue reading|Next text/ });
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });
});
