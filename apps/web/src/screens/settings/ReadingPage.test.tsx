/** Settings → Reading, and the two card switches that left it (F2, R1 to R13). */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

afterEach(() => localStorage.clear());

function open(section: "reading" | "words", services: AppServices) {
  render(
    <App
      services={services}
      history={createMemoryHistory({ initialEntries: [`/settings?section=${section}`] })}
    />,
  );
  return userEvent.setup();
}
const mock = (native = true) => createMockServices({ latencyMs: 0, native, synced: !native });
const CARD_SWITCHES = [/^Say the word when a card shows/, /^Then say its sentence/];

describe("Reading", { timeout: 20_000 }, () => {
  it("Help while reading saves once, when the slider rests", async () => {
    const services = mock();
    const save = vi.spyOn(services, "saveSettings");
    const user = open("reading", services);
    const dial = await screen.findByRole("slider", { name: "Help while reading" });
    act(() => dial.focus());
    const at = Number(dial.getAttribute("aria-valuenow"));
    await user.keyboard("{ArrowRight>20/}");
    expect(dial).toHaveAttribute("aria-valuenow", String(at + 20));
    await waitFor(() => expect(save).toHaveBeenCalled(), { timeout: 3000 });
    expect(save.mock.calls).toEqual([[{ help: (at + 20) / 100 }]]);
  });

  it("the two card switches stand here and not in Reading", async () => {
    open("words", mock());
    for (const name of CARD_SWITCHES)
      expect(await screen.findByRole("switch", { name })).toBeInTheDocument();
    cleanup();
    open("reading", mock());
    await screen.findByRole("switch", { name: /^Grammar marks/ });
    for (const name of CARD_SWITCHES) expect(screen.queryByRole("switch", { name })).toBeNull();
  });

  it("with words in Anki the two card switches are gone", async () => {
    open("words", mock(false));
    await screen.findByRole("group", { name: "Anki connection" });
    await screen.findByRole("switch", { name: /^Sounds/ });
    for (const name of CARD_SWITCHES) expect(screen.queryByRole("switch", { name })).toBeNull();
  });

  it("English from AI has its line on and off, and is not there without a provider", async () => {
    const line =
      "Texts you add from now on get their English from your AI provider. Each sentence is sent once with your own key, so this may cost you money.";
    const base = mock();
    const status = await base.aiStatus();
    const user = open("reading", {
      ...base,
      aiStatus: async () => ({ ...status, configured: true }),
    });
    const ai = await screen.findByRole("switch", { name: "English from AI" });
    expect(ai).toHaveAccessibleDescription(line);
    expect(ai).not.toBeChecked();
    await user.click(ai);
    await waitFor(() => expect(ai).toBeChecked());
    expect(ai).toHaveAccessibleDescription(line);
    cleanup();
    open("reading", { ...base, aiStatus: async () => ({ ...status, configured: false }) });
    await screen.findByRole("switch", { name: /^Grammar marks/ });
    expect(screen.queryByRole("switch", { name: "English from AI" })).toBeNull();
  });

  it("the tour is the last part of Reading", async () => {
    open("reading", mock());
    const tour = await screen.findByRole("region", { name: "The tour" });
    expect(within(tour).getByText("The tour shows the reader in five steps.")).toBeVisible();
    expect(within(tour).getByRole("button", { name: "Show the tour" })).toBeVisible();
    expect(tour.nextElementSibling).toBeNull();
  });

  it("a save that fails shows the saved value and says so", async () => {
    const user = open("reading", {
      ...mock(),
      saveSettings: async () => {
        throw new Error("disk full");
      },
    });
    const marks = await screen.findByRole("switch", { name: /^Grammar marks/ });
    const before = (marks as HTMLInputElement).checked;
    await user.click(marks);
    expect(await screen.findByText(/^Not saved:/)).toBeInTheDocument();
    await waitFor(() => expect((marks as HTMLInputElement).checked).toBe(before));
  });

  it("Help changed right before the page is left says it when the save fails", async () => {
    const user = open("reading", {
      ...mock(),
      saveSettings: async () => {
        throw new Error("disk full");
      },
    });
    const dial = await screen.findByRole("slider", { name: "Help while reading" });
    act(() => dial.focus());
    await user.keyboard("{ArrowRight}");
    const nav = screen.getByRole("navigation", { name: "Main" });
    await user.click(within(nav).getByRole("link", { name: "Words" }));
    expect(await screen.findByText(/^Not saved:/)).toBeInTheDocument();
    expect(screen.queryByRole("slider", { name: "Help while reading" })).toBeNull();
  });
});
