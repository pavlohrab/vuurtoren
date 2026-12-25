import { createMemoryHistory } from "@tanstack/react-router";
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { App } from "../../App.js";
import { mergedText } from "../../importText.js";
import { currentDevice } from "../../platform/index.js";
import { createMockServices } from "../../services/mock.js";
import { loadStarterIndex } from "../words/levelData.js";
import type { AppServices } from "../../services/types.js";
import { PASS, PLACE, account, closeDevices } from "../../services/twoDevices.test-util.js";

// The dictionary line is its own component; here only where it is shown matters.
// Once installed it shows nothing on these screens.
const dictionary = vi.hoisted(() => ({ installed: false }));
vi.mock("../settings/DictionaryPack.js", () => ({
  DictionaryPackKeeper: () => null,
  DictionaryPack: (p: { onlyProblems?: boolean; autoStart?: boolean }) =>
    p.onlyProblems && dictionary.installed ? null : (
      <p data-testid="dictionary-pack">
        {p.onlyProblems ? "problems only" : "always"}
        {p.autoStart ? ", by itself" : ""}
      </p>
    ),
}));

vi.mock("../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const site = vi.hoisted(() => ({ on: false }));
vi.mock("../../platform/demoSite.js", async (load) => ({
  ...(await load<typeof import("../../platform/demoSite.js")>()),
  get DEMO_SITE() {
    return site.on;
  },
}));

// The wizard is a lazy route: allow for a slow first import when the whole suite runs at once.
configure({ asyncUtilTimeout: 10_000 });
// A whole wizard per test: more than the default 5 s when the full run is busy.
vi.setConfig({ testTimeout: 30_000 });
afterEach(() => {
  site.on = false;
  localStorage.clear();
});

function setup(patch: Partial<AppServices> = {}, path = "/") {
  const base = createMockServices({ latencyMs: 0 });
  let saved: LanguageProfile | null = null;
  const saveLanguageProfile = vi.fn(async (p: LanguageProfile) => {
    saved = p;
    // The mock's own too: its Today goes by it.
    await base.saveLanguageProfile(p);
  });
  const services: AppServices = {
    ...base,
    languageProfile: async () => saved,
    saveLanguageProfile,
    ...patch,
  };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { services, history, saveLanguageProfile, user: userEvent.setup() };
}

/** What the last page says of Today. */
const LESSON_TOO = "Today has your first lesson and your first story.";
const STORY_ONLY = "Today has your first story.";
/** What ends the first visit. */
const LAST = "Open Today";
const HOW_MUCH = "How much Dutch do you know?";
const MINUTES = "How many minutes a day do you want to study at most?";
const WORDS_A1 = "Start with the most common A1 words?";
const READY = "You are ready";
const LEVELS = {
  A1: /^I am starting/,
  A2: /^I can read short texts/,
  B1: /^I can follow the news/,
} as const;
type User = ReturnType<typeof userEvent.setup>;
/** From the level to the question about the common words. */
async function toWords(user: User, level: keyof typeof LEVELS = "A1") {
  await user.click(await screen.findByRole("button", { name: LEVELS[level] }));
  await screen.findByRole("heading", { name: MINUTES });
  await user.click(cont());
  await screen.findByRole("heading", { name: `Start with the most common ${level} words?` });
}
const cont = () => screen.getByRole("button", { name: "Continue" });

describe("Android Back in the welcome steps", () => {
  afterEach(() => Reflect.deleteProperty(window, "__VUURTOREN_DESKTOP__"));

  it("goes one step back, and from the first step moves the app to the background", async () => {
    // Without a listener here, Tauri's fallback finished the activity on Android 11 and lower,
    // and the process then crashed in exit().
    let fire: ((e: { canGoBack: boolean }) => void) | null = null;
    const exit = vi.fn(() => Promise.resolve());
    Object.defineProperty(window, "__VUURTOREN_DESKTOP__", {
      configurable: true,
      value: {
        back: {
          listen: (fn: typeof fire) => {
            fire = fn;
            return () => {
              if (fire === fn) fire = null;
            };
          },
          exit,
        },
      },
    });
    const { user, history } = setup();
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    // The listener of the shell, mounted before the redirect, is gone: one for these steps.
    await waitFor(() => expect(fire).not.toBeNull());
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: "Your Anki cards" })).toBeVisible();
    act(() => fire!({ canGoBack: false }));
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(exit).not.toHaveBeenCalled();
    act(() => fire!({ canGoBack: false }));
    expect(exit).toHaveBeenCalledOnce();
    expect(history.location.pathname).toBe("/welcome");
  });
});

/** The first `n` words with a known card: each counts at Understand. */
const knownRungs =
  (n = Infinity) =>
  async () => {
    const { rank } = await loadStarterIndex();
    return [...rank]
      .slice(0, n)
      .map(([key, r]) => ({ key, rank: r, credit: 1 as const, use: false }));
  };

describe("onboarding", () => {
  it("a new learner confirms suggested decks and chooses where new words go", async () => {
    const { user, history, saveLanguageProfile } = setup();
    // One question first, nothing to explain.
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(history.location.pathname).toBe("/welcome");
    expect(screen.queryByRole("radio", { name: /Nederlands/ })).toBeNull();
    // Three fixed parts, whatever the answers add.
    const parts = () =>
      within(screen.getByRole("list", { name: "Setup steps" }))
        .getAllByRole("listitem")
        .map((li) => li.textContent);
    expect(parts()).toEqual(["1. Getting started", "2. Your words", "3. Start reading"]);
    // The answer is the button: no Continue.
    expect(screen.queryByRole("button", { name: "Continue" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: "Your Anki cards" })).toBeVisible();
    expect(parts()).toHaveLength(3);
    await user.click(screen.getByRole("radio", { name: /Keep using Anki/ }));
    expect(screen.getByText(/Keep Anki open to send it new words/)).toBeVisible();
    await user.click(cont());

    expect(await screen.findByRole("heading", { name: "Connect Anki" })).toBeVisible();
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());

    expect(
      await screen.findByRole("heading", { name: "Which decks hold your Dutch words?" }),
    ).toBeVisible();
    const core = await screen.findByRole("checkbox", { name: /Dutch::Core 2k/ });
    expect(core).toBeChecked();
    expect(screen.getByRole("checkbox", { name: /Opmaat::Thema 01/ })).not.toBeChecked();
    expect(screen.getByText("de fiets, gezellig, lopen")).toBeVisible();
    // Untick one suggestion
    await user.click(screen.getByRole("checkbox", { name: /A Frequency Dictionary/ }));
    await user.click(cont());

    expect(await screen.findByRole("heading", { name: "Where new words go" })).toBeVisible();
    expect(screen.getByLabelText("Default deck")).toHaveValue("Vuurtoren::Nederlands");
    // Course decks are a Settings choice: no question about them here.
    expect(screen.queryByText("Words from a course go to")).toBeNull();
    expect(screen.queryByRole("radio", { name: "One deck per course" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    // Decks were chosen: no placement check. The level is asked, without the 20 words.
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Check my level/ })).toBeNull();
    expect(saveLanguageProfile).toHaveBeenCalledTimes(1);
    const p = saveLanguageProfile.mock.calls[0]![0];
    expect(p.sources.map((s) => s.deck)).toEqual(["Dutch::Core 2k"]);
    expect(p.sources[0]).toMatchObject({
      modelName: "Basic (and reversed card)",
      wordField: "Front",
    });
    expect(p.destinations.reading).toBe("Vuurtoren::Nederlands::Reading");
    expect(p.courseDecks).toBe("unit");
    expect(p.tags).toEqual(["nl"]);
    expect(p.mode).toBe("connected");

    // Words in Anki: no minutes and no common words (197).
    await user.click(screen.getByRole("button", { name: LEVELS.A2 }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(screen.getByText("Today has your first story.")).toBeVisible();
    expect(saveLanguageProfile.mock.lastCall![0]).toMatchObject({
      mode: "connected",
      sources: p.sources,
      starterFrom: 3,
    });
    await user.click(screen.getByRole("button", { name: "Add my own text" }));
    await waitFor(() => expect(history.location.pathname).toBe("/import"));
  });

  it("without Anki: clear help, start fresh, placement recorded app-only", async () => {
    const savePlacement = vi.fn(async () => {});
    const suggestDecks = vi.fn(async () => []);
    const { user, saveLanguageProfile } = setup({
      ankiStatus: async () => ({ connected: false, state: "not-running" }),
      savePlacement,
      suggestDecks,
    });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    await user.click(await screen.findByRole("radio", { name: /Keep using Anki/ }));
    await user.click(cont());
    expect(await screen.findByText(/Anki is not running/)).toBeVisible();
    expect(screen.getByRole("button", { name: "Check the connection" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Continue without Anki" }));

    expect(await screen.findByText(/Vuurtoren starts fresh/)).toBeVisible();
    expect(suggestDecks).not.toHaveBeenCalled();
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Save and continue" }));
    expect(saveLanguageProfile.mock.calls[0]![0].sources).toEqual([]);

    expect(await screen.findByRole("heading", { name: "Words you already know" })).toBeVisible();
    await user.click(await screen.findByRole("checkbox", { name: /het huis/ }));
    await user.click(screen.getByRole("checkbox", { name: /gezellig/ }));
    await user.click(screen.getByRole("button", { name: "Continue with 2 known" }));
    await waitFor(() => expect(savePlacement).toHaveBeenCalledWith(["huis", "gezellig"]));
    // The words were checked: no second test offered.
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(screen.queryByRole("button", { name: /Check my level/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: LEVELS.A1 }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(screen.getByRole("button", { name: "Try a lesson" })).toBeVisible();
  });

  it("says what the app is, and counts only the steps shown", async () => {
    const { user } = setup();
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(
      screen.getByText(
        /^Vuurtoren helps you read Dutch and keep the words you meet\. It is free, and your words stay/,
      ),
    ).toBeVisible();
    expect(
      screen.getByText("Anki is a flashcard app. Vuurtoren works with it or on its own."),
    ).toBeVisible();
    expect(screen.getByText("Step 1 of 5")).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "No" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(screen.getByText("Step 2 of 5")).toBeInTheDocument();
    await toWords(user);
    expect(screen.getByText("You get 10 new ones on the first day.")).toBeVisible();
    expect(screen.getByText("Step 4 of 5")).toBeInTheDocument();
  });

  it("the step bar fills by scale, not width (I3)", async () => {
    setup();
    await screen.findByRole("heading", { name: "Do you use Anki?" });
    expect(screen.getByText("Step 1 of 5")).toBeInTheDocument();
    const bar = document.querySelector<HTMLElement>(".ob-progress b")!;
    expect(bar.style.getPropertyValue("--p")).toBe("0.2");
    expect(bar.style.width).toBe("");
  });

  it("no Anki: the level, the minutes, the words, and no Anki and no deck questions", async () => {
    const ankiStatus = vi.fn(async () => ({ connected: true, state: "connected" as const }));
    const { user, saveLanguageProfile, history } = setup({ ankiStatus });
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toHaveFocus();
    expect(saveLanguageProfile.mock.calls[0]![0]).toMatchObject({ mode: "native", sources: [] });
    // The dictionary shows only while it downloads or fails.
    expect(screen.getByTestId("dictionary-pack")).toHaveTextContent("problems only");
    await toWords(user);
    expect(ankiStatus).not.toHaveBeenCalled();
    expect(screen.queryByText(/Anki/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: READY })).toHaveFocus();
    expect(screen.getByText("Today has your first lesson and your first story.")).toBeVisible();
    expect(screen.queryByTestId("dictionary-pack")).toBeNull();
    // A lesson is optional from there.
    await user.click(screen.getByRole("button", { name: "Try a lesson" }));
    expect(await screen.findByRole("heading", { name: "Try a lesson" })).toBeVisible();
    for (let i = 0; i < 3; i++) {
      await user.click(
        (await screen.findAllByRole("button", { name: /\w/ })).find((b) =>
          b.closest(".ex-choices"),
        )!,
      );
      const check = screen.queryByRole("button", { name: "Check" });
      if (check) await user.click(check);
      const go = await screen.findByRole("button", { name: i < 2 ? /^Continue/ : /^Next/ });
      // The panel takes no press in its first 400 ms.
      await new Promise((r) => setTimeout(r, 410));
      await user.click(go);
    }
    // The lesson done: how it went, then back to the last step.
    expect(await screen.findByText(/^\d of 3 right$/)).toBeVisible();
    expect(screen.getByText("Three questions with your first words.")).toBeVisible();
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    await user.click(screen.getByRole("button", { name: LAST }));
    await waitFor(() => expect(history.location.pathname).not.toBe("/welcome"));
    expect(localStorage.getItem("vuurtoren.onboarding")).toBeNull();
  });

  it("the check of 20 words says the level, marks the words, and can be taken back", async () => {
    const markKnown = vi.fn(async () => ({}));
    const { user, saveLanguageProfile } = setup({ markKnown });
    await user.click(await screen.findByRole("button", { name: "No" }));
    const checkLevel = async () => {
      await user.click(await screen.findByRole("button", { name: "Check my level with 20 words" }));
      expect(await screen.findByRole("heading", { name: "Check your level" })).toHaveFocus();
      for (let i = 0; i < 20; i++)
        await user.click(await screen.findByRole("button", { name: "I know it" }));
      expect(
        await screen.findByRole("heading", { name: /^You know about [\d,]+ words$/ }),
      ).toHaveFocus();
    };
    await checkLevel();
    await waitFor(() => expect(markKnown).toHaveBeenCalled());
    const band = /around (A\d|B\d)/.exec(screen.getByText(/around/).textContent!)![1]!;
    expect(band).not.toBe("A1");
    expect(localStorage.getItem("vuurtoren.startLevel")).toBe(band);
    // A tap by mistake can be fixed: Back leads to the question.
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(localStorage.getItem("vuurtoren.startLevel")).toBeNull();
    await checkLevel();
    await user.click(cont());
    expect(await screen.findByRole("heading", { name: MINUTES })).toBeVisible();
    expect(saveLanguageProfile.mock.lastCall![0].starterFrom).toBeGreaterThan(2);
    expect(localStorage.getItem("vuurtoren.startLevel")).toBe(band);
    // The words are named by the same level.
    await user.click(cont());
    expect(
      await screen.findByRole("heading", { name: `Start with the most common ${band} words?` }),
    ).toBeVisible();
  });

  it("the words of the check are kept from the press, before any of them is read", async () => {
    const read = vi.fn(() => new Promise<never>(() => undefined));
    const keepKnown = vi.fn(() => read);
    const { user } = setup({ keepKnown: keepKnown as never });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: "Check my level with 20 words" }));
    for (let i = 0; i < 20; i++)
      await user.click(await screen.findByRole("button", { name: "I know it" }));
    expect(await screen.findByText(/around/)).toBeVisible();
    expect(keepKnown).toHaveBeenCalledTimes(20);
    expect(read).toHaveBeenCalledTimes(20);
  });

  it("the common words wait for the words of the check, so no word gets two cards", async () => {
    let marked!: () => void;
    const mark = new Promise<object>((done) => (marked = () => done({})));
    const addStarterLevels = vi.fn(async () => ({ added: 1, skipped: 0 }));
    const { user } = setup({ keepKnown: (() => () => mark) as never, addStarterLevels });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: "Check my level with 20 words" }));
    for (let i = 0; i < 20; i++)
      await user.click(await screen.findByRole("button", { name: "I know it" }));
    expect(await screen.findByText(/around/)).toBeVisible();
    await user.click(cont());
    expect(await screen.findByRole("heading", { name: MINUTES })).toBeVisible();
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByText("Adding the words…")).toBeVisible();
    await new Promise((r) => setTimeout(r, 50));
    expect(addStarterLevels).not.toHaveBeenCalled();
    marked();
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(addStarterLevels).toHaveBeenCalledTimes(1);
  });

  it("the check of 20 words can be left, and starts nothing", async () => {
    const { user, saveLanguageProfile } = setup();
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: "Check my level with 20 words" }));
    await user.click(await screen.findByRole("button", { name: "I know it" }));
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(saveLanguageProfile).toHaveBeenCalledTimes(1);
  });

  it("the level from Anki reviews is the start level too", async () => {
    const words = vi.fn(async (q: { keys?: string[] }) =>
      (q.keys ?? []).map((key) => ({ key, state: "known" })),
    );
    // The saved wizard is at its last step, after the Anki import.
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "known", usesAnki: true }));
    const wordRungs = knownRungs();
    setup({ words: words as never, wordRungs });
    const around = await screen.findByText(/around (A\d|B\d)/);
    const band = /around (A\d|B\d)/.exec(around.textContent ?? "")![1]!;
    expect(band).not.toBe("A1");
    await waitFor(() => expect(localStorage.getItem("vuurtoren.startLevel")).toBe(band));
  });

  it("starting onboarding over clears the start level", async () => {
    localStorage.setItem("vuurtoren.startLevel", "B1");
    setup();
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(localStorage.getItem("vuurtoren.startLevel")).toBeNull();
  });

  it("no Anki: Yes adds every level of the most common words", async () => {
    const addStarterLevels = vi.fn(async () => ({ added: 4930, skipped: 0 }));
    const { user } = setup({ addStarterLevels });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await toWords(user);
    expect(addStarterLevels).not.toHaveBeenCalled();
    expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Skip setup for now" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(addStarterLevels).toHaveBeenCalledExactlyOnceWith(
      { levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], from: 1 },
      expect.any(Function),
    );
  });

  it("while the words are added, the choices wait and the count shows", async () => {
    let finish: () => void = () => {};
    const addStarterLevels = vi.fn(
      (_req: unknown, onProgress?: (done: number, total: number) => void) =>
        new Promise<{ added: number; skipped: number }>((resolve) => {
          onProgress?.(1500, 4930);
          finish = () => resolve({ added: 4930, skipped: 0 });
        }),
    );
    const { user } = setup({ addStarterLevels });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await toWords(user);
    await user.click(screen.getByRole("button", { name: "Yes" }));
    expect(await screen.findByText("Adding words… 1,500 of 4,930")).toBeVisible();
    for (const name of ["Back", "Not now"])
      expect(screen.getByRole("button", { name })).toBeDisabled();
    // A button that works keeps the focus.
    expect(screen.getByRole("button", { name: "Yes" })).toHaveAttribute("aria-disabled", "true");
    act(() => finish());
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
  });

  it("a Lens scan while Connect your phone is open stays in onboarding", async () => {
    const real = currentDevice();
    let notify = () => {};
    const links = {
      take: async () => [],
      onArrive: (callback: () => void) => {
        notify = callback;
        return () => {
          notify = () => {};
        };
      },
    };
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android", links });
    try {
      let pending: string | null = null;
      const base = createMockServices({ latencyMs: 0 });
      const { user, history } = setup({
        syncStatus: async () => ({ ...(await base.syncStatus()), scan: true }),
        pendingConnectLink: async () => pending,
      });
      await user.click(await screen.findByRole("button", { name: "No" }));
      await screen.findByRole("button", { name: /^Connect your computer/ });
      pending =
        "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK";
      act(() => notify());
      expect(await screen.findByText("Connect to home.example.org?")).toBeVisible();
      expect(history.location.pathname).toBe("/welcome");
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

  it("on a phone: Connect your phone after the Anki question, Not now goes on", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    try {
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "No" }));
      expect(await screen.findByRole("heading", { name: "Connect your phone" })).toBeVisible();
      expect(screen.getByText("Your phone needs a computer or a server to read new texts."));
      // Two rows, and not the whole form of Settings.
      expect(
        await screen.findByRole("button", {
          name: "Connect your computer With a pairing code from your computer.",
        }),
      ).toBeVisible();
      expect(
        screen.getByRole("button", { name: "Use your own server With a username and password." }),
      ).toBeVisible();
      expect(screen.queryByRole("textbox")).toBeNull();
      await user.click(screen.getByRole("button", { name: "Not now" }));
      expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("heading", { name: "Connect your phone" })).toBeVisible();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

  it.each([
    [/^Connect your computer/, "Connect with a pairing code", "Pairing code"],
    [/^Use your own server/, "Use your own server", "Username"],
  ])(
    "on a phone: the row %s opens its page, and Back leads to the rows",
    async (row, title, field) => {
      const real = currentDevice();
      vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
      try {
        const { user } = setup();
        await user.click(await screen.findByRole("button", { name: "No" }));
        await user.click(await screen.findByRole("button", { name: row }));
        expect(await screen.findByRole("heading", { level: 1, name: title })).toHaveFocus();
        expect(screen.getByLabelText(field)).toBeVisible();
        expect(screen.getByLabelText("Link or server address")).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Back" }));
        expect(await screen.findByRole("heading", { name: "Connect your phone" })).toHaveFocus();
        expect(screen.getByRole("button", { name: row })).toBeVisible();
        await user.click(screen.getByRole("button", { name: "Back" }));
        expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
      } finally {
        vi.mocked(currentDevice).mockImplementation(() => real);
      }
    },
  );

  it("on a phone, Yes to Anki offers a deck file (.apkg) or Vuurtoren's cards, not AnkiConnect", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    try {
      const { user, saveLanguageProfile } = setup();
      await user.click(await screen.findByRole("button", { name: "Yes" }));
      expect(await screen.findByRole("heading", { name: "Connect your phone" })).toBeVisible();
      expect(saveLanguageProfile.mock.calls[0]![0].mode).toBe("native");
      await user.click(screen.getByRole("button", { name: "Not now" }));
      expect(await screen.findByRole("heading", { name: "Your Anki cards" })).toBeVisible();
      expect(screen.getByText(/Anki Deck Package/)).toBeVisible();
      expect(screen.getByLabelText("Choose a file")).toHaveAttribute("accept", ".apkg,.colpkg");
      expect(screen.getByText("Choose a file").querySelector("svg")).not.toBeNull();
      expect(screen.queryByRole("heading", { name: "Connect Anki" })).toBeNull();
      await user.click(cont());
      // What the reviews of the file say, then the question.
      expect(await screen.findByText(/^From your Anki reviews/)).toBeVisible();
      await user.click(cont());
      expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

  describe.each([
    ["an iPhone", "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) Safari"],
    ["an Android phone", "Mozilla/5.0 (Linux; Android 16; K) Chrome/142.0.0.0 Mobile Safari"],
  ])("on %s, in the browser", (_, phoneAgent) => {
    const agent = navigator.userAgent;
    const setAgent = (value: string) =>
      Object.defineProperty(navigator, "userAgent", { configurable: true, value });
    beforeEach(() => setAgent(phoneAgent));
    afterEach(() => setAgent(agent));

    it("Yes to Anki offers a deck file, not AnkiConnect, and no server", async () => {
      const { user, saveLanguageProfile } = setup();
      await user.click(await screen.findByRole("button", { name: "Yes" }));
      expect(await screen.findByRole("heading", { name: "Your Anki cards" })).toBeVisible();
      expect(screen.getByLabelText("Choose a file")).toHaveAttribute("accept", ".apkg,.colpkg");
      expect(screen.queryByText(/Keep using Anki|AnkiConnect/)).toBeNull();
      expect(saveLanguageProfile.mock.calls[0]![0].mode).toBe("native");
      await user.click(cont());
      expect(await screen.findByText(/^From your Anki reviews/)).toBeVisible();
      await user.click(cont());
      expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    });

    it.each(["Yes", "No"])(
      "%s with words in Anki: they stay, and no step needs Anki",
      async (a) => {
        const { user, saveLanguageProfile } = setup({
          languageProfile: async () => ({ ...defaultProfile("nl"), mode: "connected" }),
        });
        localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "uses" }));
        await user.click(await screen.findByRole("button", { name: a }));
        expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
        expect(screen.queryByRole("button", { name: /20 words/ })).toBeNull();
        expect(saveLanguageProfile).not.toHaveBeenCalled();
        await user.click(screen.getByRole("button", { name: LEVELS.A2 }));
        expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
      },
    );
  });

  it("saving a step the flow no longer shows goes forward, not back to the server step", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    // Where an older build left a phone: Where new words go, after Continue without Anki.
    localStorage.setItem(
      "vuurtoren.onboarding",
      JSON.stringify({ step: "destinations", usesAnki: false, move: true }),
    );
    try {
      const { user } = setup();
      await user.click(await screen.findByRole("button", { name: "Save and continue" }));
      expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Connect your phone" })).toBeNull();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

  it("not on a phone: no server step", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
  });

  it("import from Anki: confirmed decks are moved into Vuurtoren", async () => {
    const moveFromAnki = vi.fn(async () => ({
      notes: 10,
      cards: 20,
      reviews: 300,
      vocabNotes: 10,
      media: 0,
      skippedMedia: 0,
      words: 10,
      other: 0,
      dueADay: 0,
    }));
    const ankiConversion = vi.fn(async () => ({
      words: 1240,
      levels: 1130,
      rarer: 110,
      stay: 180,
    }));
    const { user, saveLanguageProfile } = setup({ moveFromAnki, ankiConversion });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("radio", { name: /Move them into Vuurtoren/ })).toBeChecked();
    await user.click(cont());
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());
    await screen.findByRole("checkbox", { name: /Dutch::Core 2k/ });
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("heading", { name: "Importing your decks" })).toBeVisible();
    expect(saveLanguageProfile.mock.calls[0]![0].mode).toBe("connected");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/Imported 20 cards from 10 notes/)).toBeVisible();
    expect(moveFromAnki).toHaveBeenCalledTimes(1);
    await user.click(cont());
    // Then the Anki words become Vuurtoren words, and the reviews say what you know.
    expect(
      await screen.findByRole("heading", { name: "Make your Anki words Vuurtoren words?" }),
    ).toBeVisible();
    expect(screen.getByText(/1,240 of your notes are Dutch words/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Yes, convert them" }));
    expect(
      await screen.findByRole("heading", { name: /You know about|You start at A1/ }),
    ).toBeVisible();
    // Then the level, the minutes and the common words, as everyone with words in Vuurtoren.
    await user.click(cont());
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
  });

  it("a move names the file saved before words were joined", async () => {
    const moveFromAnki = vi.fn(async () => ({
      notes: 10,
      cards: 20,
      reviews: 300,
      vocabNotes: 10,
      media: 0,
      skippedMedia: 0,
      words: 10,
      other: 0,
      dueADay: 0,
      backup: "Vuurtoren-before-merge-2026-12-22.apkg",
    }));
    const ankiConversion = vi.fn(async () => ({
      words: 1240,
      levels: 1130,
      rarer: 110,
      stay: 180,
    }));
    const { user, saveLanguageProfile } = setup({ moveFromAnki, ankiConversion });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("radio", { name: /Move them into Vuurtoren/ })).toBeChecked();
    await user.click(cont());
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());
    await screen.findByRole("checkbox", { name: /Dutch::Core 2k/ });
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Save and continue" }));
    expect(await screen.findByRole("heading", { name: "Importing your decks" })).toBeVisible();
    expect(saveLanguageProfile.mock.calls[0]![0].mode).toBe("connected");
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText(/Imported 20 cards from 10 notes/)).toBeVisible();
    expect(moveFromAnki).toHaveBeenCalledTimes(1);
    expect(screen.getByText(/Imported 20 cards from 10 notes/)).toHaveTextContent(
      "Your reviews now happen in Vuurtoren. Your cards from before are saved in your Downloads folder as Vuurtoren-before-merge-2026-12-22.apkg.",
    );
  });

  it("move them into Vuurtoren with no Dutch decks ends in Vuurtoren's own cards", async () => {
    const moveFromAnki = vi.fn(async () => {
      throw new Error("nothing to move");
    });
    const { user, saveLanguageProfile } = setup({ suggestDecks: async () => [], moveFromAnki });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("radio", { name: /Move them into Vuurtoren/ })).toBeChecked();
    await user.click(cont());
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());
    expect(await screen.findByText(/No Dutch vocabulary decks found/)).toBeVisible();
    await user.click(cont());
    // The native path: the 500 words, no Anki deck or destination screens.
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Where new words go" })).toBeNull();
    expect(saveLanguageProfile).toHaveBeenCalledTimes(1);
    expect(saveLanguageProfile.mock.calls[0]![0]).toMatchObject({ mode: "native", sources: [] });
    expect(moveFromAnki).not.toHaveBeenCalled();
    await toWords(user);
  });

  it("no Continue on the decks step while the deck list failed to load", async () => {
    const { user, saveLanguageProfile } = setup({
      suggestDecks: async () => {
        throw new Error("Anki closed");
      },
    });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("radio", { name: /Move them into Vuurtoren/ })).toBeChecked();
    await user.click(cont());
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());
    expect(await screen.findByText(/Could not look at your decks/)).toBeVisible();
    expect(cont()).toBeDisabled();
    expect(saveLanguageProfile).not.toHaveBeenCalled();
  });

  it("keep using Anki with no Dutch decks stays in Anki mode", async () => {
    const { user, saveLanguageProfile } = setup({ suggestDecks: async () => [] });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    await user.click(await screen.findByRole("radio", { name: /Keep using Anki/ }));
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByText(/No Dutch vocabulary decks found/)).toBeVisible();
    await user.click(cont());
    expect(await screen.findByRole("heading", { name: "Where new words go" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Save and continue" }));
    await waitFor(() => expect(saveLanguageProfile).toHaveBeenCalled());
    expect(saveLanguageProfile.mock.calls[0]![0].mode).toBe("connected");
  });

  it("resumes at the saved step and can't be skipped", async () => {
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "anki" }));
    setup();
    expect(await screen.findByRole("heading", { name: "Connect Anki" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Skip setup for now" })).toBeNull();
  });

  it("brings the learner back to an unfinished onboarding, even with a profile saved", async () => {
    // The profile is saved after "Do you use Anki?"; leaving later must not land in the app.
    localStorage.setItem(
      "vuurtoren.onboarding",
      JSON.stringify({ step: "starter", usesAnki: false }),
    );
    const base = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: ["/words"] });
    render(<App services={base} history={history} />);
    await waitFor(() => expect(history.location.pathname).toBe("/welcome"));
  });

  it("is never shown in demo mode or once a profile exists", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const history = createMemoryHistory({ initialEntries: ["/words"] });
    render(
      <App services={{ ...base, languageProfile: async () => null }} history={history} demo />,
    );
    expect(await screen.findByRole("navigation", { name: "Main" })).toBeVisible();
    expect(history.location.pathname).toBe("/words");
  });
});

describe("the first visit, before its new order", () => {
  const real = currentDevice();
  afterEach(() => vi.mocked(currentDevice).mockImplementation(() => real));
  const atEnd = () =>
    localStorage.setItem(
      "vuurtoren.onboarding",
      JSON.stringify({ step: "first", usesAnki: false }),
    );

  it("one language: no question about it, also for a draft that stands there (V5)", async () => {
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "language" }));
    setup();
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Welcome to Vuurtoren" })).toBeNull();
  });

  it("the last step offers Add my own text where the app adds texts (V20, V21)", async () => {
    atEnd();
    const { user, history } = setup({ languageProfile: async () => defaultProfile("nl") });
    await user.click(await screen.findByRole("button", { name: "Add my own text" }));
    await waitFor(() => expect(history.location.pathname).toBe("/import"));
    // The visit is over, and its tour waits for the text.
    expect(localStorage.getItem("vuurtoren.onboarding")).toBeNull();
    expect(localStorage.getItem("vuurtoren.tour")).toBe("pending");
    expect(document.querySelector(".tour-card")).toBeNull();
  });

  it.each(["phone", "browser"])("not on a %s alone (V20)", async (where) => {
    atEnd();
    if (where === "phone") vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    else site.on = true;
    const base = createMockServices({ latencyMs: 0 });
    setup({ getSettings: async () => ({ ...(await base.getSettings()), nlpUrl: "/nlp" }) });
    expect(await screen.findByRole("button", { name: LAST })).toBeVisible();
    // Long enough for the settings and the sync to be read.
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(screen.queryByRole("button", { name: "Add my own text" })).toBeNull();
  });
});

/** The mock's day for words in Vuurtoren, which has a lesson. */
const aLesson: AppServices["today"] = async () => {
  const base = createMockServices({ latencyMs: 0 });
  await base.saveLanguageProfile(defaultProfile("nl"));
  return base.today();
};
/** A day without a word or a grammar lesson. */
const nothingToLearn: AppServices["today"] = async () => {
  const view = (await aLesson())!;
  const progress = { ...view.progress, total: 0, done: 0, finished: true };
  return { ...view, progress, counting: false, next: null };
};

/** The whole first visit of a person without Anki, on a computer. */
async function visit({
  level = "A1",
  common = "Yes",
  ...patch
}: { level?: keyof typeof LEVELS; common?: "Yes" | "Not now" } & Partial<AppServices> = {}) {
  const saveSettings = vi.fn(async () => {});
  const addStarterLevels = vi.fn(async () => ({ added: 4930, skipped: 0 }));
  const view = setup({ saveSettings, addStarterLevels, ...patch });
  await view.user.click(await screen.findByRole("button", { name: "No" }));
  await toWords(view.user, level);
  await view.user.click(screen.getByRole("button", { name: common }));
  await screen.findByRole("heading", { name: READY });
  return {
    ...view,
    saveSettings,
    addStarterLevels,
    savedProfile: () => view.saveLanguageProfile.mock.lastCall![0],
  };
}

describe("the first visit in its new order", () => {
  it.each([
    ["A1", 1],
    ["A2", 3],
    ["B1", 5],
  ] as const)("the level %s saves the start of the words", async (level, from) => {
    const s = await visit({ level });
    expect(s.savedProfile()).toMatchObject({ mode: "native", starterFrom: from });
    expect(localStorage.getItem("vuurtoren.startLevel")).toBe(level);
    expect(s.addStarterLevels).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ from }),
      expect.any(Function),
    );
  });

  it("Not now adds no common word, and Today leads with the story", async () => {
    const s = await visit({ common: "Not now", today: nothingToLearn });
    expect(s.addStarterLevels).not.toHaveBeenCalled();
    expect(screen.getByText("Today has your first story.")).toBeVisible();
  });

  it("20 minutes, once", async () => {
    const s = await visit();
    expect(s.saveSettings).toHaveBeenCalledExactlyOnceWith({ minutesPerDay: 20 });
  });

  it("the minutes follow the level, and Back keeps every answer", async () => {
    const saveSettings = vi.fn(async () => {});
    const { user } = setup({ saveSettings });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: LEVELS.A2 }));
    const slider = await screen.findByRole("slider");
    expect(slider).toHaveAttribute("aria-valuetext", "20 minutes");
    expect(screen.getByText(/you reach the A2 goals in about 9 to 21 months/)).toBeVisible();
    expect(
      screen.getByText("You can change this later in Settings → Cards and new words."),
    ).toBeVisible();
    // jsdom has no arrow keys for a range: what they do.
    fireEvent.change(slider, {
      target: { value: String(Number((slider as HTMLInputElement).value) + 1) },
    });
    expect(slider).toHaveAttribute("aria-valuetext", "30 minutes");
    expect(saveSettings).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("button", { name: LEVELS.A2 })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    await user.click(screen.getByRole("button", { name: LEVELS.A2 }));
    expect(await screen.findByRole("slider")).toHaveAttribute("aria-valuetext", "30 minutes");
    await user.click(cont());
    await screen.findByRole("heading", { name: "Start with the most common A2 words?" });
    expect(saveSettings).toHaveBeenCalledExactlyOnceWith({ minutesPerDay: 30 });
  });

  it("an answer that could not be saved keeps its step, and says so", async () => {
    let broken = true;
    const saveSettings = vi.fn(async () => {
      if (broken) throw new Error("The disk is full.");
    });
    const { user } = setup({ saveSettings });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: LEVELS.A1 }));
    await screen.findByRole("heading", { name: MINUTES });
    await user.click(cont());
    expect(await screen.findByRole("alert")).toHaveTextContent("The disk is full.");
    broken = false;
    await user.click(cont());
    expect(await screen.findByRole("heading", { name: WORDS_A1 })).toBeVisible();
  });

  it("reviews from Anki choose the answer that stands at the level", async () => {
    localStorage.setItem("vuurtoren.startLevel", "A2");
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "level", usesAnki: true }));
    setup();
    expect(await screen.findByRole("button", { name: LEVELS.A2 })).toHaveAttribute(
      "aria-pressed",
      "true",
    );
    expect(screen.getByRole("button", { name: LEVELS.A1 })).toHaveAttribute(
      "aria-pressed",
      "false",
    );
  });

  it("closed at the minutes: the same step again, with the answers", async () => {
    localStorage.setItem(
      "vuurtoren.onboarding",
      JSON.stringify({ step: "minutes", usesAnki: false, level: "B1", minutes: 45 }),
    );
    setup({ languageProfile: async () => defaultProfile("nl") });
    expect(await screen.findByRole("slider")).toHaveAttribute("aria-valuetext", "45 minutes");
    expect(screen.getByText(/the B1 goals in about 7 to 14 months/)).toBeVisible();
  });

  it.each([
    ["first", READY],
    ["ready", READY],
    ["starter", WORDS_A1],
    ["level", HOW_MUCH],
    ["something-new", READY],
  ])("a draft of 0.4.x at %s opens the next step that exists", async (step, title) => {
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step, usesAnki: false }));
    setup({ languageProfile: async () => defaultProfile("nl") });
    expect(await screen.findByRole("heading", { name: title })).toBeVisible();
  });

  it("Today never shows the level from before the answers", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const now = await base.route();
    const old = { ...now, state: { ...now.state, place: "B2" as const } };
    let read = 0;
    // Read once while no level was known, and never again in this test.
    const route = () => (read++ ? new Promise<never>(() => {}) : Promise.resolve(old));
    const { user } = setup({ route });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: LEVELS.A2 }));
    await user.click(cont());
    await user.click(await screen.findByRole("button", { name: "Not now" }));
    await user.click(await screen.findByRole("button", { name: LAST }));
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(read).toBeGreaterThan(1);
    expect(screen.queryByText("On your way to B2")).toBeNull();
  });

  it("Open Today leads to Today, and the tour waits for the first text", async () => {
    const s = await visit();
    expect(localStorage.getItem("vuurtoren.tour")).toBeNull();
    await s.user.click(screen.getByRole("button", { name: LAST }));
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(s.history.location.pathname).toBe("/");
    expect(document.querySelector(".tour-card")).toBeNull();
    expect(localStorage.getItem("vuurtoren.tour")).toBe("pending");
    expect(localStorage.getItem("vuurtoren.onboarding")).toBeNull();
    // Today takes the place of the first visit: Back does not open it again.
    expect(s.history.canGoBack()).toBe(false);
  });

  it("with the visit behind you its address opens Today, and the level stays", async () => {
    // Open Today left it.
    localStorage.setItem("vuurtoren.tour", "done");
    localStorage.setItem("vuurtoren.startLevel", "A2");
    const native = defaultProfile("nl", [], "native");
    const { history } = setup({ languageProfile: async () => native }, "/welcome");
    expect(await screen.findByRole("heading", { level: 1, name: "Today" })).toBeVisible();
    expect(history.location.pathname).toBe("/");
    expect(localStorage.getItem("vuurtoren.startLevel")).toBe("A2");
  });

  it("opens for someone whose decks are not chosen yet", async () => {
    localStorage.setItem("vuurtoren.tour", "done");
    const none = defaultProfile("nl", [], "connected");
    const { history } = setup({ languageProfile: async () => none }, "/welcome");
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    expect(history.location.pathname).toBe("/welcome");
  });
});

describe("a second device", () => {
  const OTHER = "I already use Vuurtoren on another device";
  /** Connected to a server with a pairing code, and the passphrase still to type. */
  async function paired(error: string | null = null, profile: LanguageProfile | null = null) {
    const base = createMockServices({ latencyMs: 0 });
    let state = {
      ...(await base.syncStatus()),
      paired: "https://sync.example.nl" as string | null,
    };
    let here: LanguageProfile | null = null;
    const saveLanguageProfile = vi.fn(async (p: LanguageProfile) => void (here = p));
    const setUpSync = vi.fn(async () => {
      if (!error) here = profile;
      state = {
        ...state,
        paired: null,
        place: { kind: "server", label: "sync.example.nl" },
        last: error ? null : { at: 1, sent: 0, received: 40 },
        error,
      };
      return { ...state, created: false, recoveryKey: null };
    });
    const saveSettings = vi.fn(async () => {});
    const addStarterLevels = vi.fn(async () => ({ added: 0, skipped: 0 }));
    const view = setup({
      languageProfile: async () => here,
      saveLanguageProfile,
      syncStatus: async () => state,
      setUpSync: setUpSync as never,
      saveSettings,
      addStarterLevels,
    });
    await view.user.click(await screen.findByRole("button", { name: OTHER }));
    return { ...view, saveLanguageProfile, setUpSync, saveSettings, addStarterLevels };
  }
  const joinIt = async (user: User) => {
    await user.type(await screen.findByLabelText("Passphrase or recovery key"), PASS);
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
  };

  it("joins, and gets none of the questions after it", async () => {
    const s = await paired(null, { ...defaultProfile("nl"), starterFrom: 3 });
    expect(await screen.findByRole("heading", { name: "Join your synced data" })).toBeVisible();
    await joinIt(s.user);
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(s.setUpSync.mock.calls[0]!.slice(1, 3)).toEqual(["join", PASS]);
    await s.user.click(screen.getByRole("button", { name: LAST }));
    await waitFor(() => expect(s.history.location.pathname).not.toBe("/welcome"));
    // Nothing of this device goes over the joined data.
    expect(s.saveLanguageProfile).not.toHaveBeenCalled();
    expect(s.saveSettings).not.toHaveBeenCalled();
    expect(s.addStarterLevels).not.toHaveBeenCalled();
  });

  it("Back leads to the first question, from the code and from the passphrase", async () => {
    const { user } = await paired();
    await screen.findByRole("heading", { name: "Join your synced data" });
    await user.click(screen.getAllByRole("button", { name: "Back" })[0]!);
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
    // And the questions are the usual ones after No.
    await user.click(screen.getByRole("button", { name: "No" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
  });

  it("not connected yet: the pairing code first, and Back", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: OTHER }));
    expect(
      await screen.findByRole("heading", { name: "Connect with a pairing code" }),
    ).toHaveFocus();
    expect(await screen.findByLabelText("Pairing code")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Do you use Anki?" })).toBeVisible();
  });

  it("the first sync did not finish: the app opens all the same", async () => {
    const s = await paired("The server is away.");
    await joinIt(s.user);
    await s.user.click(await screen.findByRole("button", { name: LAST }));
    await waitFor(() => expect(s.history.location.pathname).not.toBe("/welcome"));
  });
});

describe("a phone that joined in its first visit (S67)", () => {
  const real = currentDevice();
  afterEach(() => vi.mocked(currentDevice).mockImplementation(() => real));

  it("keeps the account's profile when it goes back to the Anki question, and adds no words", async () => {
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    const account: LanguageProfile = { ...defaultProfile("nl"), starterFrom: 3 };
    const base = createMockServices({ latencyMs: 0 });
    const saveLanguageProfile = vi.fn(async () => {});
    const addStarterLevels = vi.fn(async () => ({ added: 0, skipped: 5000 }));
    const { user } = setup(
      {
        languageProfile: async () => account,
        saveLanguageProfile,
        addStarterLevels,
        syncNow: () => base.syncStatus(),
        syncStatus: async () => ({
          ...(await base.syncStatus()),
          place: { kind: "server", label: "my computer" },
        }),
      },
      "/welcome",
    );
    await user.click(await screen.findByRole("button", { name: "No" }));
    // The other device has answered the rest.
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(addStarterLevels).not.toHaveBeenCalled();
    expect(saveLanguageProfile).not.toHaveBeenCalled();
  });
});

describe("a phone that joins in its first visit, with the real sync and profile code (S67)", () => {
  const real = currentDevice();
  afterEach(async () => {
    vi.mocked(currentDevice).mockImplementation(() => real);
    dictionary.installed = false;
    await closeDevices();
  });
  const SOURCE = defaultProfile("nl", [{ deck: "Dutch::Core 2k" }], "connected").sources[0]!;
  const LINK =
    "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK";

  /** A phone at the first question, beside a computer that syncs already (when there is one). */
  async function phoneBeside(computer?: Partial<LanguageProfile>, joined = false) {
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    const { device } = account();
    if (computer) {
      const other = await device();
      await other.save({ ...defaultProfile("nl"), ...computer });
      await other.start();
    }
    const phone = await device();
    const base = createMockServices({ latencyMs: 0 });
    const join = () => phone.sync.setUpSync(PLACE, "join", PASS, "Phone");
    // Joined in an earlier run of the app.
    if (joined) await join();
    const addStarterLevels = vi.fn(async () => base.addStarterLevels({ levels: [1] }));
    const view = setup({
      languageProfile: phone.profile,
      saveLanguageProfile: phone.save,
      syncStatus: async () => ({ ...(await phone.sync.syncStatus()), scan: true }),
      syncNow: () => phone.sync.syncNow(),
      pendingConnectLink: async () => (computer ? LINK : null),
      // What a scanned code of the computer does: the phone joins at once.
      connectServer: join,
      addStarterLevels,
    });
    return { ...view, profile: phone.profile, phone, addStarterLevels };
  }

  const heading = (name: string) => screen.findByRole("heading", { name });
  // A phone that joined only gets the dictionary: no title, a name for screen readers.
  const DICTIONARY = "Get this phone ready";
  type View = Awaited<ReturnType<typeof phoneBeside>>;
  async function connect({ user }: View) {
    await user.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByText(/Sync is on/);
    await user.click(cont());
  }
  async function openToday({ user, history }: View, step = DICTIONARY) {
    await heading(step);
    if (step === DICTIONARY) await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(await screen.findByRole("button", { name: LAST }));
    await waitFor(() => expect(history.location.pathname).not.toBe("/welcome"));
  }

  /** The whole first visit of a phone without Anki that joins the computer. */
  async function joinAsPhone({ computer }: { computer: Partial<LanguageProfile> }) {
    const view = await phoneBeside(computer);
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await connect(view);
    await openToday(view);
    return view;
  }

  /** The whole first visit of a phone that joins nothing. */
  async function finishAsPhone() {
    const view = await phoneBeside();
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await view.user.click(await screen.findByRole("button", { name: "Not now" }));
    await toWords(view.user);
    await view.user.click(screen.getByRole("button", { name: "Yes" }));
    await openToday(view, READY);
    return view;
  }

  it("a phone that joins a computer with words in Anki does not move them", async () => {
    const { profile } = await joinAsPhone({
      computer: { mode: "connected", sources: [SOURCE] },
    });
    expect(await profile()).toMatchObject({ mode: "connected", sources: [SOURCE] });
  });

  it("a phone on its own keeps its words in Vuurtoren", async () => {
    const { profile } = await finishAsPhone();
    expect((await profile())!.mode).toBe("native");
  });

  it("on a phone the dictionary downloads by itself, also after Not now and after joining", async () => {
    const alone = await phoneBeside();
    await alone.user.click(await screen.findByRole("button", { name: "No" }));
    await alone.user.click(await screen.findByRole("button", { name: "Not now" }));
    await heading(HOW_MUCH);
    expect(screen.getByTestId("dictionary-pack")).toHaveTextContent("problems only, by itself");
    cleanup();
    localStorage.clear();
    const joined = await phoneBeside({ mode: "native" });
    await joined.user.click(await screen.findByRole("button", { name: "No" }));
    await connect(joined);
    await heading(DICTIONARY);
    expect(screen.getByTestId("dictionary-pack")).toHaveTextContent("problems only, by itself");
  });

  it("the other device, with a computer's code: no question, and the computer's profile", async () => {
    const view = await phoneBeside({ mode: "connected", sources: [SOURCE], starterFrom: 3 });
    await view.user.click(await screen.findByRole("button", { name: /^I already use/ }));
    await view.user.click(await screen.findByRole("button", { name: "Connect" }));
    await openToday(view);
    expect(await view.profile()).toMatchObject({ mode: "connected", starterFrom: 3 });
  });

  it("the other device, and the first sync fails: the app opens, and the computer's profile wins later", async () => {
    const view = await phoneBeside({ mode: "connected", sources: [SOURCE], starterFrom: 3 });
    let away = true;
    view.phone.line.before = (method, path) => {
      if (away && method === "GET" && /devices\/a+\/(?!device)/.test(path))
        throw new TypeError("Failed to fetch");
    };
    await view.user.click(await screen.findByRole("button", { name: /^I already use/ }));
    await view.user.click(await screen.findByRole("button", { name: "Connect" }));
    await openToday(view);
    expect(await view.profile()).toMatchObject({ mode: "native" });
    away = false;
    await view.phone.sync.syncNow();
    expect(await view.profile()).toMatchObject({ mode: "connected", starterFrom: 3 });
  });

  // Anki brings the new words there (197): cards made here would be sent and never shown.
  it.each([
    ["", { mode: "connected" }],
    [", also with a profile from before the two modes", { mode: undefined }],
  ])("beside words in Anki the step adds no starter words and promises none%s", async (_, says) => {
    const view = await phoneBeside({ ...(says as Partial<LanguageProfile>), sources: [SOURCE] });
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await connect(view);
    expect(await heading(DICTIONARY)).toBeVisible();
    expect(screen.queryByRole("heading", { name: /most common/ })).toBeNull();
    expect(screen.getByTestId("dictionary-pack")).toBeInTheDocument();
    await openToday(view);
    expect(view.addStarterLevels).not.toHaveBeenCalled();
  });

  it("beside words in Vuurtoren it asks nothing the computer has answered", async () => {
    const view = await joinAsPhone({ computer: { mode: "native", starterFrom: 3 } });
    expect(view.addStarterLevels).not.toHaveBeenCalled();
    expect(await view.profile()).toMatchObject({ mode: "native", starterFrom: 3 });
  });

  // A file imported here would say that the words live in Vuurtoren, on every device.
  it("Yes to Anki beside a computer with words in Anki: no deck file to import", async () => {
    const view = await phoneBeside({ mode: "connected", sources: [SOURCE] });
    await view.user.click(await screen.findByRole("button", { name: "Yes" }));
    await connect(view);
    expect(await heading(DICTIONARY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Choose a file")).toBeNull();
    // Back passes it too. A joined phone has no Connect your phone step to go back to.
    await view.user.click(screen.getByRole("button", { name: "Back" }));
    expect(await heading("Do you use Anki?")).toBeVisible();
  });

  // Paired, and the account's profile is not here yet: the file waits for it.
  it("Yes to Anki with a first sync that failed: no deck file meanwhile", async () => {
    const view = await phoneBeside({ mode: "connected", sources: [SOURCE] });
    // The computer's events don't come down.
    view.phone.line.before = (method, path) => {
      if (method === "GET" && /devices\/a+\/(?!device)/.test(path)) {
        throw new TypeError("Failed to fetch");
      }
    };
    await view.user.click(await screen.findByRole("button", { name: "Yes" }));
    await view.user.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByText(/Sync is on/);
    expect((await view.phone.sync.syncStatus()).last).toBeNull();
    await view.user.click(cont());
    expect(await heading(DICTIONARY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Choose a file")).toBeNull();
  });

  it("left at the deck file after joining: coming back goes on past it", async () => {
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "apkg", usesAnki: true }));
    await phoneBeside({ mode: "connected", sources: [SOURCE] }, true);
    expect(await heading(DICTIONARY)).toBeInTheDocument();
    expect(screen.queryByLabelText("Choose a file")).toBeNull();
  });

  it("Yes to Anki beside a computer with words in Vuurtoren: the deck file is offered", async () => {
    const view = await phoneBeside({ mode: "native" });
    await view.user.click(await screen.findByRole("button", { name: "Yes" }));
    await connect(view);
    expect(await screen.findByLabelText("Choose a file")).toBeInTheDocument();
  });

  // Both parts of the dictionary step go away when done: it must never be left with only Next.
  const ASK = "Download recordings of the words?";
  /** At the step after the server one, the dictionary in and the recordings still to answer. */
  async function atRecordings(computer?: Partial<LanguageProfile>) {
    dictionary.installed = true;
    const view = await phoneBeside(computer);
    let installed = false;
    const audio = {
      status: async () => ({ installed, bytes: 1000, download: 1000, received: 0 }),
      install: async () => {
        installed = true;
        return "release" as const;
      },
      remove: async () => {},
    };
    vi.mocked(currentDevice).mockReturnValue({
      ...real,
      kind: "android",
      bridge: { audio } as unknown as NonNullable<typeof real.bridge>,
    });
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    if (computer) await connect(view);
    else {
      await view.user.click(await screen.findByRole("button", { name: "Not now" }));
      await toWords(view.user);
      await view.user.click(screen.getByRole("button", { name: "Not now" }));
    }
    await heading(computer ? DICTIONARY : READY);
    await screen.findByText(ASK);
    return view;
  }
  const inAnki: Partial<LanguageProfile> = { mode: "connected", sources: [SOURCE] };
  const notNow = () => screen.getByRole("button", { name: "Not now" });

  it("beside words in Anki, Not now at the recordings goes on to the next step", async () => {
    const view = await atRecordings(inAnki);
    await view.user.click(notNow());
    expect(await heading(READY)).toBeVisible();
    // Asked once.
    expect(screen.queryByText(ASK)).toBeNull();
    expect(view.addStarterLevels).not.toHaveBeenCalled();
  });

  it("Not now with a slow sync: the question stays until the next step, and runs once", async () => {
    const view = await atRecordings(inAnki);
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    const real = view.phone.sync.syncNow.bind(view.phone.sync);
    const syncNow = vi.spyOn(view.phone.sync, "syncNow").mockImplementation(async () => {
      await held;
      return real();
    });
    await view.user.click(notNow());
    expect(screen.getByText(ASK)).toBeVisible();
    await view.user.click(notNow());
    expect(syncNow).toHaveBeenCalledTimes(1);
    release();
    expect(await heading(READY)).toBeVisible();
  });

  it("beside words in Anki, the recordings downloaded: the step never shows only Next", async () => {
    const view = await atRecordings(inAnki);
    let empty = 0;
    const watch = new MutationObserver(() => {
      if (!document.getElementById("audio-pack-h")) empty++;
    });
    watch.observe(document.body, { childList: true, subtree: true, characterData: true });
    await view.user.click(screen.getByRole("button", { name: "Download" }));
    expect(await screen.findByText(/The recordings are on this phone/)).toBeVisible();
    watch.disconnect();
    expect(empty).toBe(0);
  });

  it("a phone on its own: Not now stays on the step", async () => {
    const view = await atRecordings();
    await view.user.click(notNow());
    expect(screen.queryByText(ASK)).toBeNull();
    expect(screen.getByRole("heading", { name: READY })).toBeVisible();
    expect(view.addStarterLevels).not.toHaveBeenCalled();
  });
});

describe("the steps of the first visit", () => {
  const moved = {
    notes: 10,
    cards: 20,
    reviews: 300,
    vocabNotes: 10,
    media: 0,
    skippedMedia: 0,
    words: 10,
    other: 0,
    dueADay: 0,
  };

  it("a move names the file as Settings does", async () => {
    const backup = "Vuurtoren-before-merge-2026-12-22.apkg";
    const moveFromAnki = vi.fn(async () => ({ ...moved, merged: 3, backup }));
    at({ step: "moving", usesAnki: true, sources: [{ deck: "Core", wordField: "Front" }] });
    const { user } = setup({ moveFromAnki });
    await user.click(await screen.findByRole("button", { name: "Import" }));
    expect(await screen.findByText(/Imported 20 cards/)).toHaveTextContent(mergedText(3, backup));
  });

  it("Anki not allowed yet: one sentence, and the way by hand after a try", async () => {
    at({ step: "anki", usesAnki: true });
    const notAllowed = { connected: false, state: "not-allowed" } as const;
    const { user } = setup({
      ankiStatus: async () => notAllowed,
      connectAnki: async () => ({ denied: false, status: notAllowed }),
    });
    const said = await screen.findByText("Anki is running, but this site is not allowed yet.");
    expect(said).toBeVisible();
    expect(screen.queryByText(/webCorsOriginList/)).toBeNull();
    await user.click(screen.getByRole("button", { name: "Allow Vuurtoren in Anki" }));
    expect(await screen.findByText(/webCorsOriginList/)).toBeVisible();
    expect(screen.getByText(/Press Allow Vuurtoren in Anki, or allow it by hand/)).toBeVisible();
  });

  it("the three questions lead back to You are ready", async () => {
    at({ step: "practise", usesAnki: false });
    const { user } = setup({ languageProfile: async () => defaultProfile("nl") });
    await screen.findByRole("heading", { name: "Try a lesson" });
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
  });

  const real = currentDevice();
  afterEach(() => vi.mocked(currentDevice).mockImplementation(() => real));
  const at = (draft: object) => localStorage.setItem("vuurtoren.onboarding", JSON.stringify(draft));

  it("example cards become words only on Yes", async () => {
    const convertAnkiWords = vi.fn(async () => ({ converted: 3 }));
    const ankiConversion = async () => ({ words: 3, levels: 3, rarer: 0, stay: 0 });
    at({
      step: "convert",
      usesAnki: true,
      converts: true,
      reviewsKnown: true,
      sources: [{ deck: "Dutch::Core 2k", wordField: "Front" }],
    });
    const { user } = setup({
      convertAnkiWords: convertAnkiWords as never,
      ankiConversion,
      words: (async (q: { keys?: string[] }) =>
        (q.keys ?? []).slice(0, 1200).map((key) => ({ key, state: "known" }))) as never,
      wordRungs: knownRungs(1200),
    });
    await user.click(await screen.findByRole("button", { name: "Keep my Anki cards" }));
    expect(
      await screen.findByRole("heading", { name: "You know about 1,200 words" }),
    ).toBeVisible();
    expect(convertAnkiWords).not.toHaveBeenCalled();
  });

  it("after the work the focus is on what came of it", async () => {
    let fails = true;
    const moveFromAnki = vi.fn(async () => {
      if (fails) throw new Error("Anki is away.");
      return moved;
    });
    at({ step: "moving", usesAnki: true, sources: [{ deck: "Core" }] });
    const { user } = setup({ moveFromAnki });
    await user.click(await screen.findByRole("button", { name: "Import" }));
    expect(await screen.findByText(/did not finish/)).toHaveFocus();
    fails = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText(/Imported 20 cards/)).toHaveFocus();
  });

  it("an answer that could not be saved, and words that could not be added, take the focus", async () => {
    const away = async () => Promise.reject(new Error("The disk is full."));
    const { user } = setup({ saveLanguageProfile: away });
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(await screen.findByText(/Could not save your choices/)).toHaveFocus();
    cleanup();
    at({ step: "starter", usesAnki: false, level: "A1" });
    const words = setup({ addStarterLevels: away });
    await words.user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByText(/Could not add the words/)).toHaveFocus();
  });

  it("a step that fails prints no raw message, address or error name", async () => {
    const raw = async () =>
      Promise.reject(
        new Error(
          "AnkiConnect version: cannot reach http://127.0.0.1:8765 (is Anki running with AnkiConnect?) TypeError: Failed to fetch",
        ),
      );
    const said = async (start: RegExp) => {
      const alert = (await screen.findByText(start)).closest("[role=alert]");
      expect(alert).toHaveTextContent("Anki is not reachable. Open Anki with the AnkiConnect");
      expect(alert).not.toHaveTextContent(/http|8765|TypeError|cannot reach/);
      cleanup();
    };
    const save = setup({ saveLanguageProfile: raw });
    await save.user.click(await screen.findByRole("button", { name: "No" }));
    await said(/Could not save your choices/);
    at({ step: "starter", usesAnki: false, level: "A1" });
    const words = setup({ addStarterLevels: raw });
    await words.user.click(await screen.findByRole("button", { name: "Yes" }));
    await said(/Could not add the words/);
    at({ step: "moving", usesAnki: true, sources: [{ deck: "Core" }] });
    const move = setup({ moveFromAnki: raw });
    await move.user.click(await screen.findByRole("button", { name: "Import" }));
    await said(/The import did not finish/);
  });

  const few: Partial<AppServices> = { words: async () => [], wordRungs: async () => [] };
  it.each(["Keep my Anki cards", "Yes, convert them"])(
    "too few reviews for a level: no page that says one, after %s",
    async (answer) => {
      at({
        step: "convert",
        usesAnki: true,
        converts: true,
        reviewsKnown: false,
        sources: [{ deck: "Core" }],
      });
      const { user } = setup({
        ...few,
        ankiConversion: async () => ({ words: 3, levels: 3, rarer: 0, stay: 0 }),
        convertAnkiWords: (async () => ({ converted: 3 })) as never,
      });
      await user.click(await screen.findByRole("button", { name: answer }));
      expect(
        await screen.findByRole("heading", { name: /How much Dutch|You start at A1/ }),
      ).toHaveTextContent(HOW_MUCH);
    },
  );

  it("after the move, Back to Where new words go and Save keeps the words in Vuurtoren", async () => {
    let saved: LanguageProfile = defaultProfile("nl", [{ deck: "Core" }], "connected");
    const moveFromAnki = vi.fn(async () => {
      saved = defaultProfile("nl");
      return moved;
    });
    const patch: Partial<AppServices> = {
      languageProfile: async () => saved,
      saveLanguageProfile: async (p) => void (saved = p),
      ankiConversion: async () => ({ words: 0, levels: 0, rarer: 0, stay: 0 }),
      moveFromAnki,
      ...few,
    };
    at({
      step: "moving",
      usesAnki: true,
      move: true,
      decksInit: true,
      sources: [{ deck: "Core" }],
    });
    const { user } = setup(patch);
    await user.click(await screen.findByRole("button", { name: "Import" }));
    await screen.findByText(/Imported 20 cards/);
    const backAndSave = async (by: User) => {
      await by.click(screen.getByRole("button", { name: "Back" }));
      await by.click(await screen.findByRole("button", { name: "Save and continue" }));
      await screen.findByRole("heading", { name: "Importing your decks" });
      expect(saved).toMatchObject({ mode: "native", sources: [] });
    };
    await backAndSave(user);
    // The same after the app was closed there: nothing is imported a second time.
    cleanup();
    const again = setup(patch);
    await screen.findByRole("heading", { name: "Importing your decks" });
    await backAndSave(again.user);
    await again.user.click(cont());
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(moveFromAnki).toHaveBeenCalledTimes(1);
  });

  it("words in Anki by the time of Yes: no common words, and the last page", async () => {
    const addStarterLevels = vi.fn(async () => ({ added: 4900, skipped: 0 }));
    at({ step: "starter", usesAnki: false, level: "A1" });
    const { user } = setup({
      addStarterLevels,
      languageProfile: async () => defaultProfile("nl", [{ deck: "Core" }], "connected"),
    });
    await user.click(await screen.findByRole("button", { name: "Yes" }));
    expect(await screen.findByRole("heading", { name: READY })).toBeVisible();
    expect(addStarterLevels).not.toHaveBeenCalled();
  });

  it.each([
    ["a lesson: words of 0.4.x, cards that moved in", aLesson, LESSON_TOO],
    ["nothing to learn yet", nothingToLearn, STORY_ONLY],
    ["words in Anki", async () => null, STORY_ONLY],
  ])("the last page says what Today has: %s", async (_, today, line) => {
    at({ step: "ready", usesAnki: false });
    setup({ languageProfile: async () => defaultProfile("nl"), today });
    expect(await screen.findByText(line)).toBeVisible();
  });

  it("the ticked words are saved as known, and the level follows", async () => {
    const savePlacement = vi.fn(async () => {});
    at({ step: "placement", usesAnki: true, move: false, sources: [] });
    const { user } = setup({ savePlacement, languageProfile: async () => defaultProfile("nl") });
    const boxes = await screen.findAllByRole("checkbox");
    await user.click(boxes[0]!);
    await user.click(screen.getByRole("button", { name: "Continue with 1 known" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
    expect(savePlacement).toHaveBeenCalledTimes(1);
  });

  it("a phone whose own new sync did not finish its first time is asked everything", async () => {
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    const base = createMockServices({ latencyMs: 0 });
    at({ step: "server", usesAnki: false });
    const { user } = setup({
      languageProfile: async () => defaultProfile("nl"),
      syncStatus: async () => ({
        ...(await base.syncStatus()),
        place: { kind: "server", label: "my computer" },
        began: true,
        error: "The server is away.",
      }),
    });
    await user.click(await screen.findByRole("button", { name: "Continue" }));
    expect(await screen.findByRole("heading", { name: HOW_MUCH })).toBeVisible();
  });
});
