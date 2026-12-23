import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook, waitFor } from "@testing-library/react";
import { expect, it, vi } from "vitest";
import type { Exercise } from "@app/core";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";
import { liveLesson } from "./practiceReturn.js";
import { type Resume, initSession, usePracticeSession } from "./practiceSession.js";

const sentence = (id: string) =>
  ({
    id,
    kind: "say",
    skill: "recall",
    key: "deur",
    instruction: "Say this sentence",
    prompt: { text: "De deur is open.", sentence: "De deur is open." },
    answer: "De deur is open.",
  }) as Exercise;

/** The running lesson of these exercises, with services that check the answer. */
function lessonOf(planned: Exercise[], focusKey?: string, resume?: Resume) {
  const answerExercise = vi.fn<AppServices["answerExercise"]>(async (ex, a) => ({
    grade: a.answer === ex.answer ? "good" : "again",
    correct: a.answer === ex.answer,
  }));
  const services: AppServices = { ...createMockServices({ latencyMs: 0 }), answerExercise };
  const deps = {
    focusKey,
    listening: true,
    feel: { sounds: false, movement: false } as never,
    onFinish: () => undefined,
  };
  const client = new QueryClient();
  const { result } = renderHook(() => usePracticeSession(planned, resume, deps), {
    wrapper: ({ children }) => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ServicesProvider services={services}>{children}</ServicesProvider>
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  return { result, answerExercise };
}

it("keeps what was missed and what was done before, for coming back to the lesson", async () => {
  const planned = [sentence("say-1"), sentence("say-2")];
  const before = { done: 6, right: 5 };
  const { result } = lessonOf(planned, "", initSession(planned, undefined, before));
  await act(() => result.current.submit({ answer: "De deur", hintsUsed: 0 }));
  await waitFor(() => expect(liveLesson("")?.missed).toEqual(new Set(["say-1"])));
  expect(liveLesson("")?.before).toEqual(before);
});

it("sends Try again after a missed sentence as a second go", async () => {
  const say = sentence("say-1");
  const { result, answerExercise } = lessonOf([say]);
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
