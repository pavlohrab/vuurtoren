/** While an answer is being saved, it stands: Try again sends what the person sees. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { App } from "../../App.js";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { clearLesson } from "../practiceReturn.js";

/** A lesson of one exercise whose first save fails when `fail` is called. */
async function run(exercise: Exercise) {
  const mock = createMockServices({ latencyMs: 0 });
  delete mock.comeBack;
  const sent: string[] = [];
  let fail!: () => void;
  const answerExercise: AppServices["answerExercise"] = (_x, a) => {
    sent.push(a.answer);
    if (sent.length > 1) return Promise.resolve({ grade: "good", correct: true });
    return new Promise((_yes, no) => (fail = () => no(new Error("disk full"))));
  };
  const services = { ...mock, startPractice: vi.fn(async () => [exercise]), answerExercise };
  const history = createMemoryHistory({ initialEntries: ["/words"] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(document.querySelector("#content")).not.toBeNull());
  act(() => history.push("/practice?words=een&start=1"));
  await screen.findByRole("region", { name: "Exercise" }, { timeout: 5000 });
  // The question takes taps 300 ms after it came.
  await act(() => new Promise<void>((r) => setTimeout(r, 310)));
  return { sent, fail: () => act(async () => fail()), user: userEvent.setup() };
}

const retry = async (user: ReturnType<typeof userEvent.setup>) => {
  const button = await screen.findByRole("button", { name: /Try again/ });
  // The panel takes presses 400 ms after it came.
  await act(() => new Promise<void>((r) => setTimeout(r, 410)));
  await user.click(button);
};

beforeEach(() => {
  clearLesson();
  writeFeel({ ...DEFAULT_FEEL, movement: false, sounds: false, sayDutch: false });
});
afterEach(() => {
  clearLesson();
  localStorage.clear();
});

describe("an answer that is being saved", () => {
  it("leaves a typed answer as it was sent", async () => {
    const app = await run({
      id: "t",
      kind: "typed-recall",
      skill: "production",
      key: "een",
      instruction: "Type it in Dutch",
      prompt: { text: "one" },
      answer: "een",
    } as unknown as Exercise);
    const field = () => screen.getByRole<HTMLInputElement>("textbox");
    await app.user.type(field(), "fout{Enter}");
    await app.user.type(field(), "{Backspace>4}");
    await app.user.type(field(), "een");
    await app.fail();
    const seen = field().value;
    await retry(app.user);
    await waitFor(() => expect(app.sent).toHaveLength(2));
    expect(app.sent[1]).toBe(seen);
  });

  it("leaves the word tiles as they were sent", async () => {
    const app = await run({
      id: "s",
      kind: "scramble",
      skill: "production",
      key: "een",
      instruction: "Build the sentence",
      prompt: { text: "I see one." },
      pieces: ["zie", "Ik", "een."],
      answer: "Ik zie een.",
    } as unknown as Exercise);
    const built = () =>
      [...document.querySelectorAll("[data-piece]")].map((el) => el.textContent).join(" ");
    await app.user.keyboard("123");
    await app.user.keyboard("{Enter}");
    await app.user.keyboard("{Backspace}{Backspace}");
    await app.user.click(document.querySelector<HTMLElement>("[data-piece]")!);
    await app.fail();
    const seen = built();
    await retry(app.user);
    await waitFor(() => expect(app.sent).toHaveLength(2));
    expect(app.sent[1]).toBe(seen);
  });
});
