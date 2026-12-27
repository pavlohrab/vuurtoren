import { act, screen } from "@testing-library/react";
import { onTestFinished, vi } from "vitest";

/**
 * Holds the clock of `performance.now`: it moves only when the test says so. A test of the first
 * moment of an end then says the same on a slow computer.
 */
export function holdClock(): (ms: number) => void {
  let now = performance.now();
  const spy = vi.spyOn(performance, "now").mockImplementation(() => now);
  onTestFinished(() => spy.mockRestore());
  return (ms) => {
    now += ms;
  };
}

/** The result of an answer has come and rested for 400 ms, so a press goes on from it. */
export async function resultRested(): Promise<void> {
  await screen.findByTestId("result");
  await act(() => new Promise<void>((r) => setTimeout(r, 410)));
}
