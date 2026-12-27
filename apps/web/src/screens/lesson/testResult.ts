import { act, screen } from "@testing-library/react";

/** The result of an answer has come and rested for 400 ms, so a press goes on from it. */
export async function resultRested(): Promise<void> {
  await screen.findByTestId("result");
  await act(() => new Promise<void>((r) => setTimeout(r, 410)));
}
