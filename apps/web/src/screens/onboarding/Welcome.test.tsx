import { createMemoryHistory } from "@tanstack/react-router";
import { act, configure, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { App } from "../../App.js";
import { currentDevice } from "../../platform/index.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { PASS, PLACE, account, closeDevices } from "../../services/twoDevices.test-util.js";

// The dictionary line is its own component; here only where it is shown matters.
// Once installed it shows nothing on these screens.
const dictionary = vi.hoisted(() => ({ installed: false }));
vi.mock("../settings/DictionaryPack.js", () => ({
  DictionaryPackKeeper: () => null,
  DictionaryPack: (p: { onlyProblems?: boolean }) =>
    p.onlyProblems && dictionary.installed ? null : (
      <p data-testid="dictionary-pack">{p.onlyProblems ? "problems only" : "always"}</p>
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

/** What ends the first visit. */
const LAST = "Start reading";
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
    expect(screen.getByText(/Keep it open to send it new words/)).toBeVisible();
    await user.click(cont());

    expect(await screen.findByRole("heading", { name: "Connect Anki" })).toBeVisible();
    expect(await screen.findByText(/Anki is connected/)).toBeVisible();
    await user.click(cont());

    expect(await screen.findByRole("heading", { name: "Decks Vuurtoren reads" })).toBeVisible();
    const core = await screen.findByRole("switch", { name: /Dutch::Core 2k/ });
    expect(core).toBeChecked();
    expect(screen.getByRole("switch", { name: /Opmaat::Thema 01/ })).not.toBeChecked();
    expect(screen.getByText("de fiets, gezellig, lopen")).toBeVisible();
    // Untick one suggestion
    await user.click(screen.getByRole("switch", { name: /A Frequency Dictionary/ }));
    await user.click(cont());

    expect(await screen.findByRole("heading", { name: "Where new words go" })).toBeVisible();
    expect(screen.getByLabelText("Default deck")).toHaveValue("Vuurtoren::Nederlands");
    // Course decks are a Settings choice: no question about them here.
    expect(screen.queryByText("Words from a course go to")).toBeNull();
    expect(screen.queryByRole("radio", { name: "One deck per course" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Save and continue" }));

    // Decks were chosen: no placement check.
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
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
    expect(screen.getByRole("button", { name: "Check again" })).toBeVisible();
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
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    // The words check already set the level: no second test offered.
    expect(screen.queryByRole("button", { name: "Check your level" })).toBeNull();
    expect(screen.getByRole("button", { name: "Try a lesson" })).toBeVisible();
  });

  it("says what the app is and what the 500 words do, and counts only the steps shown", async () => {
    const { user } = setup();
    const heading = await screen.findByRole("heading", { name: "Do you use Anki?" });
    expect(heading).toBeVisible();
    expect(
      screen.getByText("Vuurtoren helps you read Dutch and keep the words you meet."),
    ).toBeVisible();
    expect(screen.getByText("Step 1 of 2")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "No" }));
    expect(
      await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
    ).toBeVisible();
    expect(screen.getByText("They come to Words as cards, 10 new ones a day.")).toBeVisible();
    expect(screen.getByText("Step 2 of 2")).toBeVisible();
  });

  it("the step bar fills by scale, not width (I3)", async () => {
    setup();
    await screen.findByRole("heading", { name: "Do you use Anki?" });
    expect(screen.getByText("Step 1 of 2")).toBeVisible();
    const bar = document.querySelector<HTMLElement>(".ob-progress b")!;
    expect(bar.style.getPropertyValue("--p")).toBe("0.5");
    expect(bar.style.width).toBe("");
  });

  it("no Anki: three steps to a story at your level, no Anki and no deck questions", async () => {
    const ankiStatus = vi.fn(async () => ({ connected: true, state: "connected" as const }));
    const { user, saveLanguageProfile, history } = setup({ ankiStatus });
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(
      await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Where new words go" })).toBeNull();
    const p = saveLanguageProfile.mock.calls[0]![0];
    expect(p).toMatchObject({ mode: "native", sources: [] });
    expect(ankiStatus).not.toHaveBeenCalled();
    expect(screen.queryByText(/Anki/)).toBeNull();
    // The dictionary shows here only while it downloads or fails; the story screen has one thing.
    expect(screen.getByTestId("dictionary-pack")).toHaveTextContent("problems only");
    // Then the first story; a lesson and Check your level are optional from there.
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    expect(screen.queryByTestId("dictionary-pack")).toBeNull();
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
    // The lesson done: how it went, then back to the story; Check your level from there.
    expect(await screen.findByText(/^\d of 3 right$/)).toBeVisible();
    expect(screen.getByText("Three questions with your first words.")).toBeVisible();
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    const checkLevel = async () => {
      await user.click(screen.getByRole("button", { name: "Check your level" }));
      expect(await screen.findByRole("heading", { name: "Check your level" })).toBeVisible();
      for (let i = 0; i < 20; i++)
        await user.click(screen.getByRole("button", { name: i < 10 ? "I know it" : "Not yet" }));
      expect(
        await screen.findByRole("heading", { name: /^You know about [\d,]+ words$/ }),
      ).toBeVisible();
    };
    await checkLevel();
    // A tap by mistake can be fixed: the result has the back arrow, to the first story.
    expect(localStorage.getItem("vuurtoren.startLevel")).not.toBeNull();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    // The estimate is gone, so is the start level it wrote.
    expect(localStorage.getItem("vuurtoren.startLevel")).toBeNull();
    await checkLevel();
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
  });

  it("Start reading opens the first story of the level the check found", async () => {
    const cover = (level: "A1" | "A2" | "B1" | "B2", n: number) => ({
      slug: `${level.toLowerCase()}-${n}`,
      title: `${level} story ${n}`,
      level,
      words: 100,
      summary: "A story.",
      line: "Een zin.",
      kind: "original" as const,
      coverage: 0.5,
      newWords: 20,
      wordsLevel: null,
      grammarLevel: null,
      stretch: true,
      textId: null as string | null,
    });
    const covers = (["A1", "A2", "B1", "B2"] as const).flatMap((l) => [cover(l, 1), cover(l, 2)]);
    const openStory = vi.fn(async (slug: string) => {
      const c = covers.find((x) => x.slug === slug)!;
      c.textId = `text-${slug}`;
      return c.textId;
    });
    const { user, history } = setup({ storyShelf: async () => covers, openStory });
    await user.click(await screen.findByRole("button", { name: "No" }));
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Check your level" }));
    expect(await screen.findByRole("heading", { name: "Check your level" })).toBeVisible();
    for (let i = 0; i < 20; i++)
      await user.click(screen.getByRole("button", { name: "I know it" }));
    const around = await screen.findByText(/^That.s around (A1|A2|B1|B2)\./);
    const band = /around (A\d|B\d)/.exec(around.textContent ?? "")![1]!;
    expect(band).not.toBe("A1");
    await user.click(screen.getByRole("button", { name: "Start reading" }));
    await waitFor(() => expect(openStory).toHaveBeenCalledWith(`${band.toLowerCase()}-1`));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
    // Library still puts that level first as "Start here", though its first story is open now.
    act(() => history.push("/library"));
    expect(
      await screen.findByRole("heading", { name: new RegExp(`^${band} . Start here$`) }),
    ).toBeVisible();
  });

  it("the first story card is the story Start reading opens, with its level", async () => {
    const cover = (level: "A1" | "A2", n: number) => ({
      slug: `${level.toLowerCase()}-${n}`,
      title: `${level} story ${n}`,
      level,
      words: 100,
      summary: "A story.",
      line: "Een zin.",
      kind: "original" as const,
      coverage: 0.5,
      newWords: 20,
      wordsLevel: null,
      grammarLevel: null,
      stretch: true,
      textId: null as string | null,
    });
    const covers = [cover("A1", 1), cover("A2", 1), cover("A2", 2)];
    // The check found A2 and the learner went back to the story.
    localStorage.setItem("vuurtoren.startLevel", "A2");
    localStorage.setItem(
      "vuurtoren.onboarding",
      JSON.stringify({ step: "first", usesAnki: false }),
    );
    setup({ storyShelf: async () => covers });
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    expect(await screen.findByText("A2 story 1", { selector: "cite" })).toBeVisible();
    expect(screen.getByText(/^about A2 ·/)).toBeVisible();
  });

  it("the level from Anki reviews is the start level too", async () => {
    const words = vi.fn(async (q: { keys?: string[] }) =>
      (q.keys ?? []).map((key) => ({ key, state: "known" })),
    );
    // The saved wizard is at its last step, after the Anki import.
    localStorage.setItem("vuurtoren.onboarding", JSON.stringify({ step: "known", usesAnki: true }));
    setup({ words: words as never });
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

  it("no Anki: adds every level of the most common words, new words from the first 500", async () => {
    const addStarterLevels = vi.fn(async () => ({ added: 4930, skipped: 0 }));
    const { user } = setup({ addStarterLevels });
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(
      await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
    ).toBeVisible();
    // No level question and nothing to untick here: Check your level comes after Practice.
    expect(screen.queryByText("Where should new words start?")).toBeNull();
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.queryByRole("switch")).toBeNull();
    expect(screen.getByRole("button", { name: "Back" })).toBeVisible();
    expect(screen.queryByRole("button", { name: "Skip this" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Skip setup for now" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Next" }));
    await waitFor(() =>
      expect(addStarterLevels).toHaveBeenCalledWith(
        { levels: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10], from: 1 },
        expect.any(Function),
      ),
    );
    // Then the first story; from there Practice, which can be skipped, and Check your level.
    await user.click(await screen.findByRole("button", { name: "Try a lesson" }));
    await user.click(await screen.findByRole("button", { name: "Back to your story" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Check your level" }));
    expect(await screen.findByRole("heading", { name: "Check your level" })).toBeVisible();
    expect(screen.getByText("1 of 20")).toBeInTheDocument();
    // The level check can be skipped too: Vuurtoren starts at A1.
    await user.click(screen.getByRole("button", { name: "Back to your story" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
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
    await screen.findByRole("heading", { name: "You start with the 500 most common words" });
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByText("Adding words… 1,500 of 4,930")).toBeVisible();
    expect(screen.getByRole("button", { name: "Back" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Next" })).toBeDisabled();
    act(() => finish());
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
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
      await screen.findByRole("button", { name: "Scan the code" });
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
      expect(await screen.findByLabelText("Pairing code")).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Not now" }));
      expect(
        await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
      ).toBeVisible();
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(await screen.findByRole("heading", { name: "Connect your phone" })).toBeVisible();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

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
      expect(screen.queryByRole("heading", { name: "Connect Anki" })).toBeNull();
      await user.click(cont());
      expect(
        await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
      ).toBeVisible();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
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
      expect(
        await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
      ).toBeVisible();
      expect(screen.queryByRole("heading", { name: "Connect your phone" })).toBeNull();
    } finally {
      vi.mocked(currentDevice).mockImplementation(() => real);
    }
  });

  it("not on a phone: no server step", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("button", { name: "No" }));
    expect(
      await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
    ).toBeVisible();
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
    await screen.findByRole("switch", { name: /Dutch::Core 2k/ });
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
    expect(screen.getByRole("button", { name: "Start reading" })).toBeVisible();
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
    await screen.findByRole("switch", { name: /Dutch::Core 2k/ });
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
    expect(
      await screen.findByRole("heading", { name: "You start with the 500 most common words" }),
    ).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Where new words go" })).toBeNull();
    expect(saveLanguageProfile).toHaveBeenCalledTimes(1);
    expect(saveLanguageProfile.mock.calls[0]![0]).toMatchObject({ mode: "native", sources: [] });
    expect(moveFromAnki).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(await screen.findByRole("heading", { name: "Your first story is ready" })).toBeVisible();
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
    // The visit is over, and its tour does not start over Add text.
    expect(localStorage.getItem("vuurtoren.onboarding")).toBeNull();
    expect(localStorage.getItem("vuurtoren.tour")).toBeNull();
  });

  it.each(["phone", "browser"])("not on a %s alone (V20)", async (where) => {
    atEnd();
    if (where === "phone")
      vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    else site.on = true;
    const base = createMockServices({ latencyMs: 0 });
    setup({ getSettings: async () => ({ ...(await base.getSettings()), nlpUrl: "/nlp" }) });
    expect(await screen.findByRole("button", { name: LAST })).toBeVisible();
    // Long enough for the settings and the sync to be read.
    await act(() => new Promise((r) => setTimeout(r, 200)));
    expect(screen.queryByRole("button", { name: "Add my own text" })).toBeNull();
  });
});

describe("a phone that joined in its first visit (S67)", () => {
  const real = currentDevice();
  afterEach(() => vi.mocked(currentDevice).mockImplementation(() => real));

  it("keeps the account's profile when it goes back to the Anki question", async () => {
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    // Words in Vuurtoren: beside words in Anki no starter words are added at all.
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
    await user.click(await screen.findByRole("button", { name: "Next" }));
    // The first new level is part of the profile too.
    await waitFor(() =>
      expect(addStarterLevels).toHaveBeenCalledWith(
        expect.objectContaining({ from: 3 }),
        expect.any(Function),
      ),
    );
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
  const WORDS = "You start with the 500 most common words";
  // Beside words in Anki the step only gets the dictionary: no title, a name for screen readers.
  const DICTIONARY = "Dictionary on this phone";
  type View = Awaited<ReturnType<typeof phoneBeside>>;
  async function connect({ user }: View) {
    await user.click(await screen.findByRole("button", { name: "Connect" }));
    await screen.findByText(/Sync is on/);
    await user.click(cont());
  }
  async function startReading({ user, history }: View, step = WORDS) {
    await heading(step);
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(await screen.findByRole("button", { name: "Start reading" }));
    await waitFor(() => expect(history.location.pathname).not.toBe("/welcome"));
  }

  /** The whole first visit of a phone without Anki that joins the computer. */
  async function joinAsPhone({
    computer,
    step = WORDS,
  }: {
    computer: Partial<LanguageProfile>;
    step?: string;
  }) {
    const view = await phoneBeside(computer);
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await connect(view);
    await startReading(view, step);
    return view;
  }

  /** The whole first visit of a phone that joins nothing. */
  async function finishAsPhone() {
    const view = await phoneBeside();
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await view.user.click(await screen.findByRole("button", { name: "Not now" }));
    await startReading(view);
    return view;
  }

  it("a phone that joins a computer with words in Anki does not move them", async () => {
    const { profile } = await joinAsPhone({
      computer: { mode: "connected", sources: [SOURCE] },
      step: DICTIONARY,
    });
    expect(await profile()).toMatchObject({ mode: "connected", sources: [SOURCE] });
  });

  it("a phone on its own keeps its words in Vuurtoren", async () => {
    const { profile } = await finishAsPhone();
    expect((await profile())!.mode).toBe("native");
  });

  // Anki brings the new words there (197): cards made here would be sent and never shown.
  it.each([
    ["", { mode: "connected" }],
    [", also with a profile from before the two modes", { mode: undefined }],
  ])("beside words in Anki the step adds no starter words and promises none%s", async (_, says) => {
    const view = await phoneBeside({ ...(says as Partial<LanguageProfile>), sources: [SOURCE] });
    await view.user.click(await screen.findByRole("button", { name: "No" }));
    await connect(view);
    expect(await heading(DICTIONARY)).toHaveClass("k-sr");
    expect(screen.queryByRole("heading", { name: WORDS })).toBeNull();
    expect(screen.queryByText(/They come to Words as cards/)).toBeNull();
    expect(screen.getByTestId("dictionary-pack")).toBeInTheDocument();
    await startReading(view, DICTIONARY);
    expect(view.addStarterLevels).not.toHaveBeenCalled();
  });

  it("beside words in Vuurtoren the step adds the starter words", async () => {
    const view = await joinAsPhone({ computer: { mode: "native" } });
    expect(view.addStarterLevels).toHaveBeenCalledTimes(1);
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
    expect(await heading(WORDS)).toBeVisible();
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
    else await view.user.click(await screen.findByRole("button", { name: "Not now" }));
    await heading(computer ? DICTIONARY : WORDS);
    await screen.findByText(ASK);
    return view;
  }
  const inAnki: Partial<LanguageProfile> = { mode: "connected", sources: [SOURCE] };
  const notNow = () => screen.getByRole("button", { name: "Not now" });

  it("beside words in Anki, Not now at the recordings goes on to the next step", async () => {
    const view = await atRecordings(inAnki);
    await view.user.click(notNow());
    expect(await heading("Your first story is ready")).toBeVisible();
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
    expect(await heading("Your first story is ready")).toBeVisible();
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
    expect(screen.getByRole("heading", { name: WORDS })).toBeVisible();
    expect(view.addStarterLevels).not.toHaveBeenCalled();
  });
});
