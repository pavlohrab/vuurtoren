/** The list of the words: of the old page before it goes, and of the new one at /words?next=1. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

function setup(url: string, patch: Partial<AppServices> = {}, native = true) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, native }), ...patch };
  const history = createMemoryHistory({ initialEntries: [url] });
  const { unmount } = render(<App services={services} history={history} />);
  return { services, history, unmount, user: userEvent.setup() };
}

describe("the old list, before it goes", () => {
  it("W53: a list that did not load says so, with Try again", async () => {
    const real = createMockServices({ latencyMs: 0, native: true });
    let down = true;
    const { user } = setup("/words/all?state=known", {
      words: async (o) => {
        if (down) throw new Error("no");
        return real.words(o);
      },
    });
    expect(
      await screen.findByText("Your words could not be loaded.", {}, { timeout: 8000 }),
    ).toBeVisible();
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect((await screen.findAllByRole("button", { name: /^Open / })).length).toBeGreaterThan(0);
  });

  it("W56: a search without a match says so, and Clear filters brings the words back", async () => {
    const { user } = setup("/words/all?layout=search&q=zzzz");
    expect(await screen.findByText("No words match")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Clear filters" }));
    await waitFor(() =>
      expect(screen.getAllByRole("button", { name: /^Open / }).length).toBeGreaterThan(0),
    );
  });
});
