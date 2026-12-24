import { ToastProvider } from "@app/ui";
import { QueryClient } from "@tanstack/react-query";
import { act, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { AppServices } from "../services/types.js";
import { useFinishWords } from "./useFinishWords.js";

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

type Answer = Awaited<ReturnType<AppServices["finishWords"]>>;

function setup(enabled: boolean, ...answers: Answer[]) {
  const finishWords = vi.fn(async () => answers.shift() ?? { done: 0, merged: 0, waiting: true });
  const qc = new QueryClient();
  const invalidate = vi.spyOn(qc, "invalidateQueries");
  const hook = renderHook(() => useFinishWords({ finishWords }, qc, enabled), {
    wrapper: ToastProvider,
  });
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

const FILE = "Vuurtoren-before-merge-2026-12-22.apkg";

it.each([
  [3, "3 of your words had two cards each. Vuurtoren merged them, so each word has one card now."],
  [1, "1 of your words had two cards. Vuurtoren merged them, so the word has one card now."],
])("says once that %i were joined, and where the cards from before are", async (words, said) => {
  const s = setup(true, {
    done: 0,
    merged: words,
    waiting: false,
    backup: { file: FILE, words },
  });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(
    screen.getAllByText(
      `${said} Your cards from before are saved in your Downloads folder as ${FILE}.`,
      { selector: ".k-toast-title" },
    ),
  ).toHaveLength(1);
  expect(s.invalidate).toHaveBeenCalled();
});

it("says nothing when no file was saved", async () => {
  setup(true, { done: 0, merged: 2, waiting: false });
  await act(() => vi.advanceTimersByTimeAsync(0));
  expect(document.querySelector(".k-toast")).toBeNull();
});
