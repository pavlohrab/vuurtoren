import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { later } from "../wordcard/wordCardTestKit.js";
import { loadStarterIndex } from "./levelData.js";

/** The `autoPlay` keys that the card's play button was drawn with. */
const autoPlayed = vi.hoisted(() => [] as string[]);
vi.mock("../../audio/useSay.js", async (importOriginal) => {
  const say = await importOriginal<typeof import("../../audio/useSay.js")>();
  return {
    ...say,
    PlayButton: (props: ComponentProps<typeof say.PlayButton>) => {
      if (props.autoPlay) autoPlayed.push(props.autoPlay);
      return say.PlayButton(props);
    },
  };
});

afterEach(() => {
  vi.restoreAllMocks();
});

const mock = (over: Partial<AppServices> = {}): AppServices => ({
  ...createMockServices({ latencyMs: 0, native: true }),
  ...over,
});
function open(url: string, services = mock()) {
  const history = createMemoryHistory({ initialEntries: [url] });
  const view = render(<App services={services} history={history} />);
  return { services, history, view, user: userEvent.setup() };
}
const row = (key: string) => ({
  key,
  state: "unknown" as const,
  pKnown: 0,
  source: "app" as const,
  decks: [],
  lookups: 0,
  noteIds: [],
  gloss: "",
});
const card = () => screen.findByRole("group", { name: /Swipe right/ });

describe("sorting new words", () => {
  it.each([
    [true, /Press the right arrow key for “I know it”, the left arrow key for “Learn it”/],
    [false, /Swipe right for “I know it”, left for “Learn it”/],
  ])("with a mouse %s it says how to answer", async (mouse, line) => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("hover: hover") && mouse,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    try {
      open("/words/sort");
      expect(await screen.findByText(line)).toBeVisible();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("on a phone the left answer is named by the set too", async () => {
    layout("phone");
    try {
      const { user } = open("/words/sort?pile=reading");
      const says = async (left: string, other: string) => {
        expect(await screen.findByRole("button", { name: left })).toBeVisible();
        expect(screen.queryByRole("button", { name: other })).toBeNull();
        expect(await card()).toHaveAccessibleName(new RegExp(`, left for ${left},`));
        expect(document.querySelector(".word-stack-stamp--learn")).toHaveTextContent(left);
        expect(screen.getByText(/^Say which words/)).toHaveTextContent(`left for “${left}”.`);
      };
      await says("Learn it", "Keep learning");
      await user.click(screen.getByRole("radio", { name: "Learning" }));
      await says("Keep learning", "Learn it");
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it("brings the chosen chip into view", async () => {
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const chip = this.getAttribute("role") === "radio";
      return { left: chip ? 500 : 0, right: chip ? 600 : 300, width: chip ? 100 : 300 } as DOMRect;
    });
    const { user } = open("/words/all?layout=cards&level=3");
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    const chips = screen.getByRole("radiogroup", { name: "Which words" });
    await waitFor(() => expect(chips.scrollLeft).toBeGreaterThan(0));
  });

  it("says that a word without a card is not in your words", async () => {
    const services = mock();
    const base = await services.inspectWord("boek");
    services.inspectWord = async (key) => ({
      ...base,
      key,
      anki: { ...base.anki, status: "absent", noteIds: [], cardIds: [] },
    });
    open("/words/all?layout=cards&level=3", services);
    expect(await screen.findByText(/^Not in your words/)).toBeInTheDocument();
  });

  it("asks the card's play button to play each new card by itself", async () => {
    autoPlayed.length = 0;
    open("/words/all?layout=cards&level=3");
    await card();
    await waitFor(() => expect(autoPlayed.at(-1)).toMatch(/^stack:./));
  });

  it("counts one word for the last card", async () => {
    open(
      "/words/all?layout=cards",
      mock({ wordsToDecide: async () => [row("fiets")], wordsGoal: async () => null }),
    );
    await card();
    await waitFor(() => expect(toGo()).toBe(1));
    expect(document.querySelector(".word-stack-count")).toHaveTextContent("1 word to go");
  });

  it("says No words here for an empty set", async () => {
    const { user } = open("/words/sort?pile=level:3", mock({ words: async () => [] }));
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    expect(await screen.findByText("No words here")).toBeInTheDocument();
  });

  it("says that the words could not be loaded", async () => {
    const services = mock();
    const words = services.words.bind(services);
    services.words = async (opts) => {
      if (opts?.state === "learning") throw new Error("disk");
      return words(opts);
    };
    const { user } = open("/words/sort?pile=level:3", services);
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("The words could not be loaded.");
  });
});

/** The number of "486 words to go". */
const toGo = () => {
  const line = document.querySelector(".word-stack-count");
  return Number(/([\d,]+) words? to go/.exec(line?.textContent ?? "")?.[1]?.replace(",", ""));
};

describe("Sort new words, the page", () => {
  it("Words' number is the number under the card", async () => {
    const { history, user } = open("/words");
    const link = await screen.findByRole("link", { name: /Sort new words.*to sort/ });
    const n = Number(/([\d,]+) new words? to sort/.exec(link.textContent!)![1]!.replace(",", ""));
    await user.click(link);
    await card();
    expect(history.location.pathname).toBe("/words/sort");
    expect(history.location.search).toContain("pile=");
    await waitFor(() => expect(toGo()).toBe(n));
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Sort new words");
    expect(screen.getAllByRole("radio")[0]).toBeChecked();
    expect(screen.getAllByRole("radio")[0]).toHaveTextContent(/^(A1|A2|B1|B2)$/);
  });

  it("Check your level opens a level, also when the link is taken before the levels are read", async () => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    // Words in Anki have no goal, so the cards open on the words met while reading by themselves.
    const services = { ...createMockServices({ latencyMs: 0 }) };
    const rungs = services.wordRungs.bind(services);
    let read = () => {};
    const held = new Promise<void>((done) => (read = done));
    services.wordRungs = async () => {
      await held;
      return rungs();
    };
    const { user } = open("/words", services);
    await user.click(await screen.findByRole("link", { name: /^Check your level/ }));
    await screen.findByRole("radiogroup", { name: "Which words" });
    await screen.findByRole("radio", { name: /^A1 1 to 500$/ });
    // The page says what was opened.
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Check your level");
    expect(screen.getByRole("radio", { name: "Met while reading" })).not.toBeChecked();
    read();
    await waitFor(() =>
      expect(screen.getByRole("radio", { checked: true })).toHaveTextContent(/ to /),
    );
    vi.unstubAllGlobals();
  });

  it("keeps the title Check your level on another set and with a word card", async () => {
    const { user, history } = open("/words/sort?pile=level:1&check=1");
    await user.click(await screen.findByRole("radio", { name: "Learning" }));
    await waitFor(() => expect(history.location.search).toContain("pile=learning"));
    expect(history.location.search).toContain("check=");
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("Check your level");
  });

  it("the count goes on past 200", async () => {
    const { user } = open("/words/sort?pile=stop:A2");
    await card();
    await waitFor(() => expect(toGo()).toBeGreaterThan(200));
    const n = toGo();
    (await card()).focus();
    await user.keyboard("{ArrowRight}");
    await waitFor(() => expect(toGo()).toBe(n - 1));
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toGo()).toBe(n));
  });

  it("the end keeps Undo", async () => {
    const key = [...(await loadStarterIndex()).rank.keys()][0]!;
    const { user } = open("/words/sort?pile=level:1", mock({ words: async () => [row(key)] }));
    (await card()).focus();
    await user.keyboard("{ArrowRight}");
    expect(await screen.findByText("All new words are sorted.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /I know it/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await card();
    expect(screen.queryByText("All new words are sorted.")).not.toBeInTheDocument();
  });

  it("leads the old address of the cards on", async () => {
    const { history } = open("/words/all?layout=cards&level=3");
    await card();
    expect(history.location.pathname).toBe("/words/sort");
    expect(decodeURIComponent(history.location.search)).toContain("pile=level:3");
    // On a computer the menu Levels says which level is chosen.
    expect(
      await screen.findByRole("button", { name: /^Levels.*1,001 to 1,500$/ }),
    ).toBeInTheDocument();
  });
});

describe.each(["phone", "computer"])("the word card of Sort new words, on a %s", (kind) => {
  beforeEach(() => {
    vi.stubGlobal("matchMedia", (q: string) => ({
      matches: (kind === "phone") === q.includes("max-width"),
      media: q,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const opened = () =>
    screen.findByRole(kind === "phone" ? "dialog" : "region", { name: /^((de|het) )?[a-z]+$/ });

  it("opens the word of the card, marks it known, takes it back and shuts", async () => {
    const { user, history } = open("/words/sort?pile=level:1");
    const top = await card();
    const name = top.querySelector("h2")!.textContent!;
    top.focus();
    await user.keyboard("{Enter}");
    const it = await opened();
    expect(within(it).getByRole("tab", { name: "Word", hidden: true })).toBeInTheDocument();
    expect(it).toHaveAccessibleName(name);
    expect(history.location.search).toContain("word=");
    const foot = () => document.querySelector<HTMLElement>(".k-card-foot")!;
    await user.click(await within(foot()).findByRole("button", { name: "I know it" }));
    await waitFor(() =>
      expect(within(foot()).getByRole("status")).toHaveTextContent(/^(✓ )?Known/),
    );
    // A press this soon after the last one would be a double tap.
    await later();
    await user.click(await within(foot()).findByRole("button", { name: "Undo" }));
    await within(foot()).findByRole("button", { name: "I know it" });
    await waitFor(async () => expect((await card()).querySelector("h2")).toHaveTextContent(name));
    await user.keyboard("{Escape}");
    await waitFor(() => expect(history.location.search).not.toContain("word="));
    expect(history.location.search).toContain("pile=");
  });

  it("opens the word of the address", async () => {
    open("/words/sort?pile=level:1&word=gracht");
    expect(await opened()).toHaveAccessibleName(/gracht/);
  });
});

describe("the number of words to go", () => {
  // jsdom has no Element.animate, which the thrown card plays: a stand-in that does nothing.
  beforeEach(() => {
    Element.prototype.animate = () =>
      ({ cancel() {}, finish() {}, onfinish: null, oncancel: null }) as unknown as Animation;
  });
  afterEach(() => {
    delete (Element.prototype as { animate?: unknown }).animate;
  });

  it("words left counts the whole level slice, not only the words the app has (Anki)", async () => {
    // Connected to Anki, the learner model holds a few of the slice's words, not all 500.
    const base = createMockServices({ latencyMs: 0, native: true });
    let cards = 0;
    const words: AppServices["words"] = async (opts = {}) => {
      const all = await base.words(opts);
      if (!opts.keys) return all;
      const live = all.filter((w) => w.state !== "known" && w.state !== "ignored").slice(0, 7);
      cards = live.filter((w) => ["unknown", "seen", "learning"].includes(w.state)).length;
      return [...all.filter((w) => w.state === "known"), ...live];
    };
    open("/words/sort?pile=level:1", mock({ words }));
    // The number is the cards that come.
    await screen.findByRole("group", { name: /Swipe right/ });
    expect(cards).toBeLessThanOrEqual(7);
    expect(document.querySelector(".word-stack-count")).toHaveTextContent(`${cards} words to go`);
  });

  it("stays down after I know it until the saved count comes back, never back up", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    let hold: Promise<void> | null = null;
    let release = () => {};
    const words: AppServices["words"] = async (opts = {}) => {
      if (opts.keys && hold) await hold;
      return base.words(opts);
    };
    const { user } = open("/words/sort?pile=level:1", { ...base, words });
    const count = () => document.querySelector(".word-stack-count")!.textContent!;
    await screen.findByRole("group", { name: /Swipe right/ });
    const start = Number.parseInt(count(), 10);
    const left = (n: number) => `${n} ${n === 1 ? "word" : "words"} to go`;
    await screen.findByRole("group", { name: /Swipe right/ });
    // The sort buttons take a press 100 ms after the card shows (the arming rule).
    await new Promise((r) => setTimeout(r, 120));
    await user.click(screen.getByRole("button", { name: /I know it/ }));
    expect(await screen.findByText(left(start - 1))).toBeInTheDocument();
    // The next answer saves the first; its count is not back from the store yet. The next card
    // takes a press 300 ms after the answer.
    hold = new Promise((done) => (release = done));
    await new Promise((r) => setTimeout(r, 320));
    await user.click(await screen.findByRole("button", { name: /Learn it/ }));
    await screen.findByText(/Marked to learn/);
    await new Promise((r) => setTimeout(r, 50));
    expect(screen.getByText(left(start - 2))).toBeInTheDocument();
    hold = null;
    release();
    await new Promise((r) => setTimeout(r, 200));
    expect(screen.getByText(left(start - 2))).toBeInTheDocument();
  });
});
