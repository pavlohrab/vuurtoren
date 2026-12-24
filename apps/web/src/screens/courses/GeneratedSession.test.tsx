import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { RUNGS } from "../../shell/todayBadge.js";
import { GeneratedSession } from "./GeneratedSession.js";

vi.mock("@app/ui", async (original) => ({
  ...(await original<typeof import("@app/ui")>()),
  ExerciseCard: ({ onSubmit }: { onSubmit: (s: object) => void }) => (
    <button onClick={() => onSubmit({ answer: "de straat", hintsUsed: 0 })}>Answer</button>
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
});
