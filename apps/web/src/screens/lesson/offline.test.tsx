import { createMemoryHistory } from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { MOCK_EXERCISES } from "../../services/mockPractice.js";
import type { AppServices } from "../../services/types.js";

const SERVER = "Speaking needs the server that prepares texts. You can skip this one.";
const say: Exercise = {
  id: "say-1",
  kind: "say",
  skill: "recall",
  key: "deur",
  instruction: "Say this sentence",
  prompt: { text: "De deur is open.", sentence: "De deur is open." },
  answer: "De deur is open.",
};

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** A lesson on a device that reaches nothing: no speech server, every request refused. */
async function lesson(exercises: Exercise[]) {
  vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new TypeError("Failed to fetch"))));
  const mock: AppServices = createMockServices({ latencyMs: 0 });
  delete mock.listening;
  delete mock.anotherExample;
  delete mock.comeBack;
  const answerExercise = vi.fn(mock.answerExercise);
  const services: AppServices = { ...mock, startPractice: async () => exercises, answerExercise };
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/practice"] })} />,
  );
  const user = userEvent.setup();
  const start = await screen.findByRole("button", { name: /^(Start|Practice)/ });
  await waitFor(() => expect(start).toBeEnabled());
  await user.click(start);
  await screen.findByRole("region", { name: "Exercise" });
  // Past the rest a new question takes before it listens to taps.
  await new Promise((ok) => setTimeout(ok, 350));
  return { user, answerExercise };
}

describe("a lesson without a server", () => {
  it("speaking says what it needs, and goes by unanswered", async () => {
    const gender = MOCK_EXERCISES.find((e) => e.kind === "gender")!;
    const { answerExercise } = await lesson([say, gender]);
    expect(await screen.findByText(SERVER)).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: /talk now/ }));
    expect(await screen.findByRole("group", { name: "Answers" })).toBeVisible();
    expect(answerExercise).not.toHaveBeenCalled();
  });
});
