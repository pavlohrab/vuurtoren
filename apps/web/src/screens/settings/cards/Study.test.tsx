import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";

/** Cards and new words over the demo services. */
function page({
  mode = "native",
  ...over
}: Partial<AppServices> & { mode?: "native" | "connected" } = {}) {
  const base = createMockServices({ latencyMs: 0, native: mode === "native" });
  const services = { ...base, ...over };
  const history = createMemoryHistory({ initialEntries: ["/settings?section=words"] });
  render(<App services={services} history={history} />);
  return { base, user: userEvent.setup() };
}

describe("Cards and new words, as it is", () => {
  it("C1 says how many cards each deck has and how many are due", async () => {
    page();
    const table = await screen.findByRole("table", { name: "Decks" });
    expect(table).toHaveTextContent(/\d+ · \d+ due/);
  });

  it("C2 has Dutch chosen as the language", async () => {
    page();
    expect(await screen.findByRole("radio", { name: /Nederlands/ })).toBeChecked();
  });

  it("C7 the English → Dutch cards are off at first and save their own field", async () => {
    const save = vi.fn(async () => {});
    const { user } = page({ saveSettings: save });
    const box = await screen.findByRole("checkbox", { name: /Also review English → Dutch/ });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(save).toHaveBeenCalledWith({ reverseCards: true });
  });
});
