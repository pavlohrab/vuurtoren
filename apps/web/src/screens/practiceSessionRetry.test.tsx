import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";
import { usePracticeSession } from "./practiceSession.js";

it("sends Try again after a missed sentence as a second go", async () => {
  const say = {
    id: "say-1",
    kind: "say",
    skill: "recall",
    key: "deur",
    instruction: "Say this sentence",
    prompt: { text: "De deur is open.", sentence: "De deur is open." },
    answer: "De deur is open.",
  } as Exercise;
  const answerExercise = vi.fn<AppServices["answerExercise"]>(async (_ex, a) => ({
    grade: a.answer === say.answer ? "good" : "again",
    correct: a.answer === say.answer,
  }));
  const services: AppServices = { ...createMockServices({ latencyMs: 0 }), answerExercise };
  const deps = {
    focusKey: undefined,
    listening: true,
    feel: { sounds: false, movement: false } as never,
    onFinish: () => undefined,
  };
  const { result } = renderHook(() => usePracticeSession([say], undefined, deps), {
    wrapper: ({ children }) => <ServicesProvider services={services}>{children}</ServicesProvider>,
  });
  await act(() => result.current.submit({ answer: "De deur", hintsUsed: 0 }));
  await waitFor(() => expect(result.current.state.feedback?.correct).toBe(false));
  act(() => result.current.tryAgain());
  await act(() => result.current.submit({ answer: say.answer, hintsUsed: 0 }));
  expect(answerExercise.mock.calls.map(([ex]) => [ex.id, ex.repeat])).toEqual([
    ["say-1", undefined],
    ["say-1", true],
  ]);
  // The retry takes the place of the miss.
  expect(result.current.state.answered.map((a) => a.result.correct)).toEqual([true]);
});
