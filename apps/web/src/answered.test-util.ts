import { act, waitFor } from "@testing-library/react";
import { type Mock, expect } from "vitest";

/** The query has its answer and the screen has drawn it. */
export async function answered(query: Mock<() => Promise<boolean>>): Promise<void> {
  await waitFor(() => expect(query).toHaveBeenCalled());
  await act(async () => {
    await query.mock.results[0]!.value;
    await new Promise((r) => setTimeout(r, 0));
  });
}
