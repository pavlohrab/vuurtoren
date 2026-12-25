/** Cards and new words with words in Anki: the connection, the decks, moving (K1 to K9). */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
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
    const again = await screen.findByRole("button", { name: "Check the connection" });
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

  it.each(["wordRungs", "words"] as const)(
    "K3 the lines stand without their numbers when the words can't be counted (%s)",
    async (read) => {
      const { user } = setup({
        [read]: async () => {
          throw new Error("The database is busy");
        },
      });
      const conn = await screen.findByRole("group", { name: "Anki connection" });
      const last = await within(conn).findByText(/^Last synced [^:]+\.$/);
      expect(last).toBeVisible();
      await user.click(within(conn).getByRole("button", { name: "Sync from Anki" }));
      expect(await within(conn).findByText("Synced.")).toBeVisible();
    },
  );

  it("K3 the line keeps its room, unseen, while the words are counted", async () => {
    setup({ wordRungs: () => new Promise(() => {}) });
    const conn = await screen.findByRole("group", { name: "Anki connection" });
    expect(await within(conn).findByText(/^Last synced /)).not.toBeVisible();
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
    await user.click(await screen.findByRole("button", { name: "Keep my cards in Vuurtoren" }));
    expect(await screen.findByText("Vuurtoren keeps your cards now")).toBeVisible();
    expect((await services.languageProfile())?.mode).toBe("native");
    expect(moveFromAnki).not.toHaveBeenCalled();
  });

  it("keeping the cards in Vuurtoren asks first, and Cancel changes nothing", async () => {
    const { user, services } = setup();
    const save = vi.spyOn(services, "saveLanguageProfile");
    const link = await screen.findByRole("button", { name: /^I don't use Anki/ });
    await user.click(link);
    const ask = screen.getByRole("alertdialog", { name: "Keep your cards in Vuurtoren?" });
    expect(ask).toHaveAccessibleDescription(
      "You review here from now on. Cards that are only in Anki stay there.",
    );
    const cancel = within(ask).getByRole("button", { name: "Cancel" });
    expect(cancel).toHaveFocus();
    await user.click(cancel);
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(link).toHaveFocus();
    await user.click(link);
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(save).not.toHaveBeenCalled();
  });

  it.each([
    ["connected", { connected: true, state: "connected", version: 6 }, /^Anki is connected$/],
    [
      "not running",
      { connected: false, state: "not-running" },
      /add-on is not installed\. Open Anki/,
    ],
    ["needs a key", { connected: false, state: "needs-key" }, /has an API key set\. Enter it in/],
    ["busy", { connected: false, state: "busy" }, /Look for a dialog open in Anki/],
    ["refused", { connected: false, state: "not-allowed" }, /this site is not allowed yet/],
  ] as const)("Anki's five states each say what to do: %s", async (_, status, says) => {
    setup({ ankiStatus: async () => status });
    expect(await screen.findByText(says)).toBeVisible();
    expect(screen.getByRole("button", { name: "Check the connection" })).toBeVisible();
    expect(
      screen.getByRole("button", { name: status.connected ? "Sync from Anki" : "Connect to Anki" }),
    ).toBeVisible();
  });

  it("the key's path opens Advanced", async () => {
    const { user, history } = setup({
      ankiStatus: async () => ({ connected: false, state: "needs-key" }),
    });
    const advanced = (await screen.findByText("Advanced", { selector: "summary" })).closest(
      "details",
    )!;
    expect(advanced).not.toHaveAttribute("open");
    await user.click(
      await screen.findByRole("link", { name: "Settings → Cards and new words → Advanced" }),
    );
    await waitFor(() => expect(advanced).toHaveAttribute("open"));
    expect(history.location.href).toContain("fold=advanced");
    expect(await screen.findByLabelText("AnkiConnect key")).toBeVisible();
  });

  it("the key's path opens Advanced again after a person closed it", async () => {
    const { user } = setup({
      ankiStatus: async () => ({ connected: false, state: "needs-key" }),
    });
    const summary = await screen.findByText("Advanced", { selector: "summary" });
    const advanced = summary.closest("details")!;
    const link = await screen.findByRole("link", {
      name: "Settings → Cards and new words → Advanced",
    });
    await user.click(link);
    await waitFor(() => expect(advanced).toHaveAttribute("open"));
    await user.click(summary);
    expect(advanced).not.toHaveAttribute("open");
    await user.click(link);
    await waitFor(() => expect(advanced).toHaveAttribute("open"));
  });

  it("an address that names a fold opens it each time it is asked for", async () => {
    const { history } = setup({}, "/settings?section=devices&fold=advanced");
    const summary = await screen.findByText("Advanced", { selector: "summary" });
    const advanced = summary.closest("details")!;
    await waitFor(() => expect(advanced).toHaveAttribute("open"));
    await userEvent.click(summary);
    expect(advanced).not.toHaveAttribute("open");
    act(() => history.push("/settings?section=devices&fold=advanced"));
    await waitFor(() => expect(advanced).toHaveAttribute("open"));
  });

  it("a deck is a switch and its card type and word field open under it", async () => {
    const { user, services } = setup();
    await user.click(await screen.findByRole("button", { name: "Detect decks" }));
    const deck = await screen.findByRole("switch", { name: "Dutch::Core 2k" });
    expect(deck).toHaveAccessibleDescription(/Basic \(and reversed card\), word field “Front”/);
    expect(screen.queryByRole("checkbox", { name: /Core 2k/ })).toBeNull();
    const was = deck.getAttribute("aria-checked") === "true";
    await user.click(deck);
    await waitFor(async () =>
      expect(
        (await services.languageProfile())?.sources.some((d) => d.deck === "Dutch::Core 2k"),
      ).toBe(!was),
    );
  });

  it("a deck switch shows what is saved when the save fails", async () => {
    const saveLanguageProfile = vi.fn(async () => {
      throw new Error("disk full");
    });
    const { user } = setup({ saveLanguageProfile });
    await user.click(await screen.findByRole("button", { name: "Detect decks" }));
    const deck = await screen.findByRole("switch", { name: "Dutch::Core 2k" });
    const was = (deck as HTMLInputElement).checked;
    await user.click(deck);
    expect(await screen.findByText(/disk full/)).toBeVisible();
    expect((deck as HTMLInputElement).checked).toBe(was);
  });

  it("K6 one deck field is open, the rest waits in a fold, and only its own field is saved", async () => {
    const { user, services } = setup();
    expect(await screen.findByLabelText("Default deck")).toBeVisible();
    const fold = screen.getByText("A deck per source", { selector: "summary" });
    expect(screen.getByLabelText("Talk")).not.toBeVisible();
    await user.click(fold);
    const before = (await services.languageProfile())!;
    await user.type(screen.getByLabelText("Talk"), "Dutch::Talk2");
    await waitFor(async () =>
      expect((await services.languageProfile())?.destinations.converse).toContain("Talk2"),
    );
    expect((await services.languageProfile())?.sources).toEqual(before.sources);
    expect(screen.getByLabelText("Claude (MCP)")).toBeVisible();
    await user.click(screen.getByRole("combobox", { name: "Words from a course go to" }));
    await user.click(await screen.findByRole("option", { name: "One deck per course" }));
    await waitFor(async () =>
      expect((await services.languageProfile())?.courseDecks).toBe("course"),
    );
    const example = screen.getByText("De Opmaat").closest("p");
    expect(example).toHaveTextContent(/^For example .+::De Opmaat\.$/);
  });

  it("K8 'Move my words' asks first and moves nothing by itself", async () => {
    const { user, services } = setup();
    const move = vi.spyOn(services, "moveFromAnki");
    expect(await screen.findByRole("heading", { name: "Where your cards live" })).toBeVisible();
    expect(
      screen.getByText(
        "Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.",
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Your decks and their review history are copied once. Anki stays as it is."),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Move my words" }));
    expect(screen.getByText(/Keep Anki open while it runs/)).toBeVisible();
    expect(move).not.toHaveBeenCalled();
  });

  it("no Advanced with words in Vuurtoren", async () => {
    setup(createMockServices({ latencyMs: 0, synced: true, native: true }));
    expect(await screen.findByText("How your cards are scheduled")).toBeVisible();
    expect(screen.queryByText("Advanced", { selector: "summary" })).toBeNull();
    expect(screen.queryByLabelText("AnkiConnect key")).toBeNull();
  });
});
