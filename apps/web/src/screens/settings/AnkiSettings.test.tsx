/** Cards and new words with words in Anki: the connection, the decks, moving (K1 to K9). */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

function setup(over: Partial<AppServices> = {}, url = "/settings?section=words") {
  const services = { ...createMockServices({ latencyMs: 0, synced: true }), ...over };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

describe("Cards and new words, words in Anki", { timeout: 20_000 }, () => {
  it("K2 checking again asks Anki again", async () => {
    const ankiStatus = vi.fn(async () => ({ connected: true, state: "connected" as const }));
    const { user } = setup({ ankiStatus });
    const again = await screen.findByRole("button", { name: "Check again" });
    await waitFor(() => expect(again).toBeEnabled());
    const before = ankiStatus.mock.calls.length;
    await user.click(again);
    await waitFor(() => expect(ankiStatus.mock.calls.length).toBeGreaterThan(before));
  });

  it("K3 a sync shows its counts", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "Sync from Anki" }));
    expect(
      await screen.findByText(/^Synced\. [\d,]+ words known, [\d,]+ in progress/),
    ).toBeVisible();
  });

  it("K3 a sync that fails can be tried again", async () => {
    const syncAnki = vi.fn(async () => {
      throw new Error("Anki went away");
    });
    const { user } = setup({ syncAnki });
    await user.click(await screen.findByRole("button", { name: "Sync from Anki" }));
    expect(await screen.findByText("The sync did not finish.")).toBeVisible();
    const conn = screen.getByRole("group", { name: "Anki connection" });
    await user.click(within(conn).getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(syncAnki).toHaveBeenCalledTimes(2));
  });

  it("K7 without Anki, the cards are kept in Vuurtoren", async () => {
    const { user, services } = setup();
    const moveFromAnki = vi.spyOn(services, "moveFromAnki");
    await user.click(await screen.findByRole("button", { name: /^I don't use Anki/ }));
    expect(await screen.findByText("Vuurtoren keeps your cards now")).toBeVisible();
    expect((await services.languageProfile())?.mode).toBe("native");
    expect(moveFromAnki).not.toHaveBeenCalled();
  });
});
