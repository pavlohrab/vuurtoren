import { QueryClient } from "@tanstack/react-query";
import { renderHook } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useFinishWords } from "./useFinishWords.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

function setup(enabled: boolean, ...answers: { done: number; merged: number; waiting: boolean }[]) {
  const finishWords = vi.fn(async () => answers.shift() ?? { done: 0, merged: 0, waiting: true });
  const qc = new QueryClient();
  const invalidate = vi.spyOn(qc, "invalidateQueries");
  const hook = renderHook(() => useFinishWords({ finishWords }, qc, enabled));
  return { finishWords, invalidate, hook };
}

it("finishes the words once at the start, and shows them", async () => {
  const s = setup(true, { done: 3, merged: 0, waiting: false });
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(s.finishWords).toHaveBeenCalledTimes(1);
  expect(s.invalidate).toHaveBeenCalled();
});

it("tries once more after a minute when the language server was not up yet", async () => {
  const s = setup(true);
  await vi.advanceTimersByTimeAsync(0);
  expect(s.finishWords).toHaveBeenCalledTimes(1);
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(s.finishWords).toHaveBeenCalledTimes(2);
  expect(s.invalidate).not.toHaveBeenCalled();
});

it("does nothing for someone whose words are in Anki, or after the app closed", async () => {
  const off = setup(false);
  const closed = setup(true);
  await vi.advanceTimersByTimeAsync(0);
  closed.hook.unmount();
  await vi.advanceTimersByTimeAsync(10 * 60_000);
  expect(off.finishWords).not.toHaveBeenCalled();
  expect(closed.finishWords).toHaveBeenCalledTimes(1);
});
