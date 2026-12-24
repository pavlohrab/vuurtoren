import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { RUNGS } from "../../shell/todayBadge.js";
import { play } from "../../practice/feel.js";
import { GeneratedSession } from "./GeneratedSession.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
}));
vi.mock("@app/ui", async (original) => ({
  ...(await original<typeof import("@app/ui")>()),
  ExerciseCard: ({ onSubmit, onContinue }: Record<string, (s?: object) => void>) => (
    <>
      <button onClick={() => onSubmit!({ answer: "de straat", hintsUsed: 0 })}>Answer</button>
      <button onClick={() => onContinue!()}>Go on</button>
    </>
  ),
}));

afterEach(cleanup);

describe("GeneratedSession", () => {
  it("marks the words' rungs old after a saved answer, so the word card reads them again", async () => {
    const answerExercise = vi.fn(async () => ({ correct: true }));
    const services = { ...createMockServices({ latencyMs: 0 }), answerExercise };
    const client = new QueryClient();
    client.setQueryData(RUNGS, []);
    render(
      <QueryClientProvider client={client}>
        <ServicesProvider services={services as never}>
          <GeneratedSession
            label="Exercise 1"
            exercises={[{ id: "e1" } as Exercise]}
            onDone={() => {}}
          />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    expect(client.getQueryState(RUNGS)?.isInvalidated).toBe(false);
    // By key: a new question takes no tap for a moment.
    screen.getByRole("button", { name: "Answer" }).focus();
    await userEvent.setup().keyboard("{Enter}");
    await waitFor(() => expect(client.getQueryState(RUNGS)?.isInvalidated).toBe(true));
  });

  it.each([
    [true, "right"],
    [false, "wrong"],
  ])("sounds like a lesson: right is %s, and the end", async (correct, sound) => {
    vi.mocked(play).mockClear();
    const services = {
      ...createMockServices({ latencyMs: 0 }),
      answerExercise: async () => ({ correct }),
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services as never}>
          <GeneratedSession
            label="Exercise 1"
            exercises={[{ id: "e1" } as Exercise]}
            onDone={() => {}}
          />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    const user = userEvent.setup();
    const sounds = () => vi.mocked(play).mock.calls.map(([s]) => s);
    screen.getByRole("button", { name: "Answer" }).focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(sounds()).toEqual([sound]));
    screen.getByRole("button", { name: "Go on" }).focus();
    await user.keyboard("{Enter}");
    expect(await screen.findByText("Practice done")).toBeInTheDocument();
    expect(sounds()).toEqual([sound, "done"]);
  });

  it("makes no sound for an answer that is saved after the page was left", async () => {
    vi.mocked(play).mockClear();
    let saved!: (r: { correct: boolean }) => void;
    const answerExercise = vi.fn(() => new Promise<{ correct: boolean }>((r) => (saved = r)));
    const services = { ...createMockServices({ latencyMs: 0 }), answerExercise };
    const client = new QueryClient();
    client.setQueryData(RUNGS, []);
    const page = render(
      <QueryClientProvider client={client}>
        <ServicesProvider services={services as never}>
          <GeneratedSession
            label="Exercise 1"
            exercises={[{ id: "e1" } as Exercise]}
            onDone={() => {}}
          />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    screen.getByRole("button", { name: "Answer" }).focus();
    await userEvent.setup().keyboard("{Enter}");
    page.unmount();
    saved({ correct: true });
    // The save still counts.
    await waitFor(() => expect(client.getQueryState(RUNGS)?.isInvalidated).toBe(true));
    expect(play).not.toHaveBeenCalled();
  });
});
