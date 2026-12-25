import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices, Settings } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";

function setup(url: string) {
  const base = createMockServices({ latencyMs: 0 });
  const saves: Partial<Settings>[] = [];
  const services: AppServices = {
    ...base,
    saveSettings: async (patch) => {
      saves.push(patch);
      return base.saveSettings(patch);
    },
  };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [url] })} />);
  return { saves, user: userEvent.setup() };
}

// The reader prefs are per device: each test starts from the defaults.
afterEach(() => localStorage.removeItem("vuurtoren-reader-prefs"));

describe("Settings: the list, the way back and the links out", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("on a phone Back from a page goes to the list", async () => {
    layout("phone");
    const history = createMemoryHistory({ initialEntries: ["/library", "/settings"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    await userEvent.click(within(nav).getByRole("link", { name: /^Reading/ }));
    await screen.findByRole("heading", { name: "Reading" });
    await userEvent.click(screen.getByRole("link", { name: "Settings" }));
    await waitFor(() => expect(history.location.href).toBe("/settings"));
    act(() => history.back());
    await waitFor(() => expect(history.location.href).toBe("/library"));
  });

  it("on a computer the page's title is the first heading", async () => {
    layout("computer");
    setup("/settings?section=reading");
    await screen.findByRole("heading", { name: "This app" });
    expect(screen.getAllByRole("heading")[0]).toHaveTextContent("Reading");
  });

  it("Support opens the website", async () => {
    setup("/settings");
    await screen.findByRole("navigation", { name: "Settings sections" });
    const support = screen.getByRole("link", { name: "Support" });
    expect(support).toHaveAttribute("href", "https://vuurtoren.app/#why");
    expect(support).toHaveAttribute("target", "_blank");
  });

  it("Data keeps the speed report, which shows and copies", async () => {
    const { user } = setup("/settings?section=data");
    await user.click(await screen.findByText("Advanced", { selector: "summary" }));
    const report = screen.getByText("Speed report").closest("section")!;
    await user.click(within(report).getByRole("button", { name: "Show" }));
    expect(within(report).getByRole("button", { name: "Copy" })).toBeVisible();
    expect(within(report).getByRole("button", { name: "Refresh" })).toBeVisible();
  });

  it("Change my level opens at the row with the level, with the focus on it", async () => {
    const shown: Element[] = [];
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      this: Element,
    ) {
      shown.push(this);
    });
    onTestFinished(() => scroll.mockRestore());
    const services = createMockServices({ latencyMs: 0, native: true });
    services.starterLevels = async () => ({ held: [1, 2], all: 10, from: 1 });
    const history = createMemoryHistory({
      initialEntries: ["/settings?section=words#starter-h"],
    });
    render(<App services={services} history={history} />);
    const level = await screen.findByRole("combobox", { name: "Start new words from level" });
    await waitFor(() => expect(level).toHaveFocus());
    expect(shown.some((el) => el.contains(level))).toBe(true);
  });

  it("without a known profile it leads to Set up step by step", async () => {
    const services = createMockServices({ latencyMs: 0 });
    services.languageProfile = async () => null;
    const history = createMemoryHistory({ initialEntries: ["/settings?section=words"] });
    render(<App services={services} history={history} />);
    expect(await screen.findByText(/Vuurtoren does not know your decks yet/)).toBeVisible();
    expect(screen.getByRole("link", { name: "Set up step by step" })).toHaveAttribute(
      "href",
      "/welcome",
    );
  });
});

describe("Settings", () => {
  it("has five sections in plain words, with Anki's connection at the top of Cards and new words", async () => {
    setup("/settings");
    const nav = await screen.findByRole("navigation", { name: "Settings sections" });
    const names = within(nav)
      .getAllByRole("link")
      .map((l) => l.firstChild?.nextSibling?.firstChild?.textContent);
    expect(names).toEqual([
      "Cards and new words",
      "Reading",
      "Your devices",
      "AI settings",
      "Data",
    ]);
    expect(screen.getByRole("heading", { level: 1, name: "Cards and new words" })).toBeVisible();
    // With words in Anki there are no minutes to name.
    expect(await screen.findByText("Your cards and deck files.")).toBeVisible();
    const anki = await screen.findByRole("group", { name: "Anki connection" });
    expect(await within(anki).findByText(/Anki is (connected|not connected)/)).toBeInTheDocument();
    // The theme is in This app, under the list.
    expect(screen.getByRole("radiogroup", { name: "Theme" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /Save settings/ })).toBeNull();
  });

  it("links to the element gallery only in a test build that has it", async () => {
    setup("/settings");
    await screen.findByRole("navigation", { name: "Settings sections" });
    expect(screen.queryByRole("link", { name: "Elements" })).toBeNull();
  });

  it("a phone has no address bar, so a test build opens the gallery from here", async () => {
    vi.stubEnv("VITE_ELEMENTS", "1");
    onTestFinished(() => void vi.unstubAllEnvs());
    const { user } = setup("/settings");
    await user.click(await screen.findByRole("link", { name: "Elements" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Elements" })).toBeInTheDocument();
  });

  it("opens old section links in their new home", async () => {
    setup("/settings?section=sync");
    expect(await screen.findByRole("heading", { level: 1, name: "Your devices" })).toBeVisible();
  });

  it("explains each reading switch in a line, and English under sentences is on this device", async () => {
    const { user } = setup("/settings?section=reading");
    expect(
      await screen.findByRole("switch", { name: /Fill-in blanks while you read/ }),
    ).toBeInTheDocument();
    expect(screen.getByRole("switch", { name: /English above a blank/ })).toBeChecked();
    await user.click(screen.getByRole("switch", { name: /English above a blank/ }));
    expect(JSON.parse(localStorage.getItem("vuurtoren-reader-prefs") ?? "{}")).toMatchObject({
      clozeMeaning: false,
    });
    expect(screen.getByRole("radiogroup", { name: "English under sentences" })).toBeInTheDocument();
  });

  it("names the tour button as the menu does: Show the tour", async () => {
    setup("/settings?section=reading");
    expect(await screen.findByRole("button", { name: "Show the tour" })).toBeInTheDocument();
  });

  it("Show the tour goes history back when Read is the entry before", async () => {
    onTestFinished(() => localStorage.clear());
    const history = createMemoryHistory({ initialEntries: ["/"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    await screen.findAllByRole("link");
    act(() => history.push("/settings?section=reading"));
    const moves: string[] = [];
    history.subscribe(({ location, action }) => moves.push(`${action.type} ${location.pathname}`));
    await userEvent.click(await screen.findByRole("button", { name: "Show the tour" }));
    await waitFor(() => expect(moves[0]).toBeDefined());
    expect(moves[0]).toBe("BACK /");
  });

  it("Show the tour goes up to Read in place of Settings", async () => {
    // The tour waits in storage: the tests after this one start without it.
    onTestFinished(() => localStorage.clear());
    const history = createMemoryHistory({ initialEntries: ["/settings?section=reading"] });
    render(<App services={createMockServices({ latencyMs: 0 })} history={history} />);
    // How the app leaves Settings for Read (the tour then goes on to a story by itself).
    const moves: string[] = [];
    history.subscribe(({ location, action }) => moves.push(`${action.type} ${location.pathname}`));
    await userEvent.click(await screen.findByRole("button", { name: "Show the tour" }));
    await waitFor(() => expect(moves[0]).toBeDefined());
    expect(moves[0]).toBe("REPLACE /");
  });

  it("switches the daily story and news off on this device, and Library shows no Today", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const shelf = vi.spyOn(services, "newsShelf");
    const history = createMemoryHistory({ initialEntries: ["/settings?section=reading"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    const daily = await screen.findByRole("switch", { name: /Daily story and news/ });
    expect(daily).toBeChecked();
    expect(daily).toHaveAccessibleDescription(
      "You get a new story and the news in easy Dutch every day. Today shows the ones you can read well, and the others are in Library. This choice is only for this device.",
    );
    await user.click(daily);
    expect(daily).not.toBeChecked();
    expect(JSON.parse(localStorage.getItem("vuurtoren-reader-prefs") ?? "{}")).toMatchObject({
      daily: false,
    });
    await act(() => history.push("/library"));
    await screen.findByRole("heading", { name: "Stories for you" });
    expect(screen.queryByRole("region", { name: "Today's story and news" })).toBeNull();
    expect(shelf).not.toHaveBeenCalled();
  });

  it("has no Daily switch for a learner of another language than Dutch", async () => {
    const services = createMockServices({ latencyMs: 0 });
    await services.saveLanguageProfile({ ...(await services.languageProfile())!, lang: "uk" });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/settings?section=reading"] })}
      />,
    );
    await screen.findByRole("switch", { name: /Grammar marks/ });
    expect(screen.queryByRole("switch", { name: /Daily story and news/ })).toBeNull();
    expect(screen.queryByText("Daily story and news")).toBeNull();
  });

  it("saves reading settings on their own and says so quietly", async () => {
    const { saves, user } = setup("/settings?section=reading");
    const box = await screen.findByRole("switch", { name: /Grammar marks/ });
    const before = (box as HTMLInputElement).checked;
    await user.click(box);
    await waitFor(() => expect(saves.at(-1)?.grammarMarks).toBe(!before), {
      timeout: 2000,
    });
    expect(await screen.findByText("Saved")).toBeInTheDocument();
  });

  describe("English from AI", () => {
    const withAI = (ready: boolean) => {
      const base = createMockServices({ latencyMs: 0 });
      const saves: Partial<Settings>[] = [];
      const services: AppServices = {
        ...base,
        aiStatus: async () => ({ ...(await base.aiStatus()), configured: ready }),
        saveSettings: async (patch) => {
          saves.push(patch);
          return base.saveSettings(patch);
        },
      };
      render(
        <App
          services={services}
          history={createMemoryHistory({ initialEntries: ["/settings?section=reading"] })}
        />,
      );
      return { saves, user: userEvent.setup() };
    };
    const hint =
      "Texts you add from now on get their English from your AI provider. Each sentence is sent once with your own key, so this may cost you money.";

    it("is hidden without an AI provider", async () => {
      withAI(false);
      await screen.findByRole("switch", { name: /Grammar marks/ });
      expect(screen.queryByRole("switch", { name: /English from AI/ })).toBeNull();
    });

    it("is off by default with its hint shown, and turning it on saves ai", async () => {
      const { saves, user } = withAI(true);
      const box = await screen.findByRole("switch", { name: /English from AI/ });
      expect(box).not.toBeChecked();
      // The learner reads where the sentences go before turning it on.
      expect(screen.getByText(hint)).toBeInTheDocument();
      await user.click(box);
      await waitFor(() => expect(saves.at(-1)?.translationSource).toBe("ai"), { timeout: 2000 });
      expect(screen.getByText(hint)).toBeInTheDocument();
      await user.click(box);
      await waitFor(() => expect(saves.at(-1)?.translationSource).toBe("offline"), {
        timeout: 2000,
      });
    });
  });

  it("saves the voice and the speed", async () => {
    const { saves, user } = setup("/settings?section=reading");
    await user.click(await screen.findByRole("radio", { name: "Male" }));
    await user.click(screen.getByRole("combobox", { name: "Speed" }));
    await user.click(await screen.findByRole("option", { name: "0.8×" }));
    await waitFor(() => expect(saves).toEqual([{ voice: "male" }, { audioRate: 0.8 }]), {
      timeout: 2000,
    });
  });

  it("saves the autoplay choices", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    const saves: Partial<Settings>[] = [];
    const services: AppServices = {
      ...base,
      saveSettings: async (patch) => {
        saves.push(patch);
        return base.saveSettings(patch);
      },
    };
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/settings?section=words"] })}
      />,
    );
    const user = userEvent.setup();
    const word = await screen.findByRole("switch", { name: /^Say the word when a card shows/ });
    const sentence = screen.getByRole("switch", { name: /Then say its sentence/ });
    expect(word).toBeChecked();
    expect(sentence).toBeChecked();
    await user.click(sentence);
    await user.click(word);
    await waitFor(
      () => expect(saves).toEqual([{ autoplaySentence: false }, { autoplayWord: false }]),
      { timeout: 2000 },
    );
  });

  it("saves only what was touched, so a value written since stays", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const saves: Partial<Settings>[] = [];
    const services: AppServices = {
      ...base,
      saveSettings: async (patch) => {
        saves.push(patch);
        return base.saveSettings(patch);
      },
    };
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/settings?section=reading"] })}
      />,
    );
    const user = userEvent.setup();
    const marks = await screen.findByRole("switch", { name: /Grammar marks/ });
    await user.click(marks);
    await waitFor(() => expect(saves).toHaveLength(1), { timeout: 2000 });
    expect(Object.keys(saves[0]!).sort()).toEqual(["grammarMarks"]);
    // A sync, or the carry-over, writes while the section is still open.
    await base.saveSettings({ minutesPerDay: 45, lessonSize: 15 });
    await user.click(screen.getByRole("switch", { name: /Fill-in blanks while you read/ }));
    await waitFor(() => expect(saves).toHaveLength(2), { timeout: 2000 });
    expect(Object.keys(saves[1]!).sort()).toEqual(["glossClozes"]);
    expect(await base.getSettings()).toMatchObject({ minutesPerDay: 45, lessonSize: 15 });
  });

  it("an emptied AnkiConnect key is saved as none", async () => {
    const base = createMockServices({ latencyMs: 0 });
    await base.saveSettings({ ankiKey: "secret" });
    const saves: Partial<Settings>[] = [];
    const services: AppServices = {
      ...base,
      saveSettings: async (patch) => {
        saves.push(patch);
        return base.saveSettings(patch);
      },
    };
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/settings?section=words&fold=advanced"] })}
      />,
    );
    const user = userEvent.setup();
    const field = await screen.findByLabelText("AnkiConnect key");
    await user.clear(field);
    await waitFor(() => expect(saves).toHaveLength(1), { timeout: 2000 });
    expect(saves[0]!.ankiKey).toBe("");
    expect(field).toHaveValue("");
  });

  it("keeps the language server's address under Advanced of Your devices", async () => {
    const { saves, user } = setup("/settings?section=advanced");
    const field = await screen.findByLabelText("Language server address");
    await user.clear(field);
    await user.type(field, "http://nlp.local");
    await waitFor(() => expect(saves.at(-1)?.nlpUrl).toBe("http://nlp.local"), {
      timeout: 2000,
    });
  });

  it("saving a new address asks the language server status again", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const asked: string[] = [];
    let nlpUrl = "";
    const services: AppServices = {
      ...base,
      getSettings: async () => ({ ...(await base.getSettings()), nlpUrl: nlpUrl || "/nlp" }),
      saveSettings: async (patch) => {
        if (patch.nlpUrl) nlpUrl = patch.nlpUrl;
        return base.saveSettings(patch);
      },
      languageHealth: async () => {
        const url = nlpUrl || "/nlp";
        asked.push(url);
        return { where: "own", url, health: { version: "1" } };
      },
    };
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/settings?section=advanced"] })}
      />,
    );
    const user = userEvent.setup();
    const field = await screen.findByLabelText("Language server address");
    await waitFor(() => expect(asked).toEqual(["/nlp"]));
    await user.clear(field);
    await user.type(field, "http://nlp.local");
    await waitFor(() => expect(asked.at(-1)).toBe("http://nlp.local"), { timeout: 3000 });
  });

  describe("server status", () => {
    afterEach(() => vi.unstubAllGlobals());

    it("shows the version and what the language server is missing", async () => {
      vi.stubGlobal(
        "fetch",
        vi.fn(async (url: string) =>
          String(url).endsWith("/health")
            ? new Response(
                JSON.stringify({
                  status: "ok",
                  version: "9.9.9",
                  analyzerVersion: "a1-abc",
                  data: { dictionary: true, sentences: false, translation: true, listen: false },
                }),
              )
            : new Response("", { status: 404 }),
        ),
      );
      setup("/settings?section=advanced");
      const status = await screen.findByRole("region", { name: "Server status" });
      expect(within(status).getByText("Vuurtoren")).toBeInTheDocument();
      expect(within(status).getByText(/^\d+\.\d+\.\d+/)).toBeInTheDocument();
      expect(
        await within(status).findByText(
          /version 9\.9\.9, not included: example sentences$/,
          {},
          {
            timeout: 3000,
          },
        ),
      ).toBeInTheDocument();
      // Speech recognition is optional, and the analysis version only goes into Copy.
      expect(within(status).queryByText(/listen|a1-abc/)).toBeNull();
      expect(within(status).getByText("Texts are analyzed")).toBeInTheDocument();
      expect(within(status).getByText("Anki")).toBeInTheDocument();
      expect(within(status).getByRole("button", { name: "Copy" })).toBeInTheDocument();
    });
  });
});

describe("Settings → AI settings: the page's line", () => {
  it("stands in the page's head, once", async () => {
    setup("/settings?section=ai");
    const line = await screen.findByText(
      "Stories, Talk and easier pages use your own AI key. Reading and practice work without it.",
    );
    const head = screen.getByRole("heading", { level: 1, name: "AI settings" }).closest("header");
    expect(head).toContainElement(line);
  });
});
