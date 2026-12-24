/** The list of the words: of the old page before it goes, and of the new one at /words?next=1. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { writePracticeAgain } from "../../lastPractice.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { forgetVisits } from "../../shell/firstVisit.js";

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

interface Word {
  key: string;
  state?: "unknown" | "seen" | "learning" | "known" | "ignored";
  gloss?: string;
  article?: string;
  noteIds?: number[];
  sentence?: string;
}
/** Services with these words only: `rungs` are the words right often enough to count as known. */
function having(words: Word[], rungs: string[] = []): Partial<AppServices> {
  const all = words.map((w) => ({
    state: "learning" as const,
    pKnown: 0,
    source: "app" as const,
    decks: [],
    lookups: 0,
    noteIds: [1],
    ...w,
  }));
  return {
    words: (async (o: { keys?: string[]; state?: string; limit?: number; query?: string } = {}) =>
      all
        .filter((w) => !o.keys || o.keys.includes(w.key))
        .filter((w) => !o.state || w.state === o.state)
        .filter((w) => !o.query || w.key.includes(o.query))
        .slice(0, o.limit)) as AppServices["words"],
    wordsToDecide: (async () =>
      all.filter((w) => w.state === "unknown" && !w.noteIds.length)) as never,
    dueWords: async () => [],
    nextReviews: async () => ({}),
    starterLevels: async () => ({ held: [], available: [] }) as never,
    wordRungs: async () => rungs.map((key) => ({ key, rung: 3, credit: 3 })) as never,
  };
}
const many = (n: number): Word[] =>
  Array.from({ length: n }, (_, i) => ({ key: `woord${i}`, gloss: `word ${i}` }));

const list = () => screen.findByRole("list", { name: "All words" }, { timeout: 8000 });
const rowOf = (name: RegExp) => screen.findByRole("button", { name });
const content = () => document.getElementById("content")!;
/** The window of a phone; without it the tests have a computer's. */
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width: 699px"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
const scrollTo = (top: number) =>
  act(async () => {
    content().scrollTop = top;
    fireEvent.scroll(content());
  });

describe("the list of the new page", () => {
  const PAGE = "/words?next=1";
  /** jsdom lays nothing out: the page is 800 px high and a row 60. */
  const laidOut = {
    clientHeight: () => 800,
    clientWidth: () => 400,
    offsetHeight: () => 60,
    offsetWidth: () => 400,
  };
  const real = new Map<string, [object, PropertyDescriptor]>();
  beforeEach(() => {
    forgetVisits();
    for (const [name, get] of Object.entries(laidOut)) {
      const on = name.startsWith("client") ? Element.prototype : HTMLElement.prototype;
      real.set(name, [on, Object.getOwnPropertyDescriptor(on, name)!]);
      Object.defineProperty(on, name, { configurable: true, get });
    }
  });
  afterEach(() => {
    for (const [name, [on, was]] of real) Object.defineProperty(on, name, was);
    localStorage.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it("12,000 words draw under 60 rows, and each says its place", async () => {
    setup(PAGE, having(many(12_000)));
    const rows = within(await list()).getAllByRole("listitem");
    expect(rows.length).toBeGreaterThan(10);
    expect(rows.length).toBeLessThan(60);
    expect(rows[0]).toHaveAttribute("aria-setsize", "12000");
    expect(rows[0]).toHaveAttribute("aria-posinset", "1");
    await scrollTo(300_000);
    const later = within(await list()).getAllByRole("listitem");
    expect(later.length).toBeLessThan(60);
    expect(Number(later[0]!.getAttribute("aria-posinset"))).toBeGreaterThan(4_900);
  });

  it("I1: after a sync while away, Back has the rows at once and at their place", async () => {
    // The list moves with the page's scroll, as in a browser.
    const rect = Element.prototype.getBoundingClientRect;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.matches(".wl-rows") ? new DOMRect(0, -content().scrollTop) : rect.call(this);
    });
    let slow: Promise<void> | null = null;
    const ok = having(many(12_000));
    const { history } = setup(PAGE, {
      ...ok,
      autoSync: async () => true,
      words: (async (o: { limit?: number }) => {
        if (o.limit! > 1) await slow;
        return ok.words!(o as never);
      }) as AppServices["words"],
    });
    await rowOf(/^woord0 /);
    await scrollTo(300_000);
    const first = () =>
      Number(
        document
          .querySelector<HTMLElement>(".wl-rows [role=listitem]")
          ?.getAttribute("aria-posinset"),
      );
    const was = first();
    expect(was).toBeGreaterThan(4_900);
    await act(async () => history.push("/library"));
    await waitFor(() => expect(document.querySelector(".wl")).toBeNull());
    let come = () => {};
    slow = new Promise((r) => (come = r));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((r) => setTimeout(r, 50));
    });
    content().scrollTop = 0;
    await act(async () => history.back());
    // The read of the words has not come back yet.
    await waitFor(() => expect(document.querySelector(".wl-rows")).not.toBeNull());
    await waitFor(() => expect(content().scrollTop).toBe(300_000));
    fireEvent.scroll(content());
    await waitFor(() => expect(first()).toBe(was));
    await act(async () => come());
  });

  it("the row with the focus stays when the page scrolls", async () => {
    setup(PAGE, having(many(12_000)));
    const third = await rowOf(/^woord2 /);
    act(() => third.focus());
    await scrollTo(300_000);
    expect(third).toBeInTheDocument();
    expect(third).toHaveFocus();
    expect(screen.queryByRole("button", { name: /^woord1 / })).toBeNull();
  });

  it("a meaning stands under its word, and a word without one says so", async () => {
    phone();
    setup(
      PAGE,
      having([
        { key: "gracht", article: "de", gloss: "the canal" },
        { key: "ding", state: "unknown" },
      ]),
    );
    const row = await rowOf(/^de gracht the canal Learning$/);
    expect(within(row).getByText("de gracht")).toHaveAttribute("lang", "nl");
    expect(await rowOf(/^ding No meaning yet New$/)).toBeVisible();
    expect(document.querySelector(".wl")).not.toHaveTextContent("·");
  });

  it("W44: a word you are learning says when it comes back, in every view", async () => {
    phone();
    const soon = Date.now() + 3 * 86_400_000;
    setup(PAGE, {
      ...having([{ key: "gracht" }, { key: "huis", state: "known" }], ["huis"]),
      nextReviews: async () => ({ gracht: soon, huis: soon }),
    });
    expect(await rowOf(/^gracht No meaning yet Next review in 3 days Learning$/)).toBeVisible();
    expect(await rowOf(/^huis No meaning yet Known$/)).toBeVisible();
  });

  it("S61: a word known by its rung says Known and still when it comes back", async () => {
    phone();
    const soon = Date.now() + 3 * 86_400_000;
    setup(PAGE, {
      ...having([{ key: "gracht" }], ["gracht"]),
      nextReviews: async () => ({ gracht: soon }),
    });
    expect(await rowOf(/^gracht No meaning yet Next review in 3 days Known$/)).toBeVisible();
  });

  it("the list, the levels and a word's card read the rungs once", async () => {
    phone();
    const patch = having([{ key: "gracht" }], ["gracht"]);
    const wordRungs = vi.fn(patch.wordRungs!);
    const { user } = setup(PAGE, { ...patch, wordRungs });
    await user.click(await rowOf(/^gracht No meaning yet Known$/));
    await waitFor(() => expect(document.querySelector(".k-sheet .k-wc")).not.toBeNull());
    await act(() => new Promise((r) => setTimeout(r, 100)));
    expect(wordRungs).toHaveBeenCalledTimes(1);
  });

  it("Due says how late a word is", async () => {
    phone();
    setup(`${PAGE}&state=due`, {
      ...having([{ key: "gracht", gloss: "the canal" }]),
      dueWords: (async () => [
        {
          key: "gracht",
          state: "learning",
          decks: [],
          noteIds: [1],
          due: Date.now() - 2.5 * 86_400_000,
        },
      ]) as never,
    });
    expect(await rowOf(/^gracht No meaning yet Due 2 days ago Learning$/)).toBeVisible();
  });

  it("Known goes by the rung a word counts at, as Check your level does", async () => {
    const words = having(
      [{ key: "huis" }, { key: "fiets" }, { key: "brug", state: "known" }],
      ["huis", "brug"],
    );
    const { unmount } = setup(`${PAGE}&state=known`, words);
    expect(await rowOf(/^huis .*Known$/)).toBeVisible();
    expect(await rowOf(/^brug .*Known$/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^fiets / })).toBeNull();
    unmount();
    setup(`${PAGE}&state=learning`, words);
    expect(await rowOf(/^fiets .*Learning$/)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^huis / })).toBeNull();
  });

  it("add for a met meaning adds that meaning, with its sentence", async () => {
    const sentence = "Ze zit op de bank in het park.";
    const base = createMockServices({ latencyMs: 0, native: true });
    const boek = await base.inspectWord("boek");
    const add = vi.fn(base.addToAnki);
    const { user } = setup(`${PAGE}&state=decide`, {
      ...having([
        { key: "bank", state: "unknown", noteIds: [], gloss: "money bank" },
        { key: "bank~bench", state: "unknown", noteIds: [], gloss: "bench, sofa", sentence },
      ]),
      inspectWord: async (key) => ({
        ...boek,
        key,
        lemma: "bank",
        state: "unknown",
        anki: { ...boek.anki, status: "absent", noteIds: [], cardIds: [] },
        glosses: ["money bank", "bench, sofa"],
        sentence: "",
        sentenceHighlight: [0, 0],
      }),
      addToAnki: add,
    });
    await user.click(await rowOf(/^bank bench, sofa /));
    await user.click(await screen.findByRole("button", { name: /^(Add|Learn)\b/ }));
    await waitFor(() => expect(add).toHaveBeenCalledTimes(1));
    expect(add.mock.calls[0]![0]).toMatchObject({ key: "bank~bench", sentence });
  });

  it.each([
    ["decide", "You have no words met while reading."],
    ["new", "You have no new words."],
    ["learning", "You are not learning any words now."],
    ["known", "You have no known words."],
    ["ignored", "You have no ignored words."],
    ["due", "Nothing due"],
  ])("the empty view %s has its line and its button", async (state, line) => {
    const word: Word = { key: "gracht", state: state === "known" ? "learning" : "known" };
    const { history, user } = setup(
      `${PAGE}&state=${state}`,
      having([word], word.state === "known" ? ["gracht"] : []),
    );
    expect(await screen.findByText(line)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show all words" }));
    expect(await rowOf(/^gracht /)).toBeVisible();
    expect(history.location.search).not.toMatch(/state=/);
  });

  it("a search without a match says so, with Clear the search", async () => {
    const { history, user } = setup(`${PAGE}&q=fietsenmaker`, having(many(3)));
    const line = await screen.findByText(/^No word matches/);
    expect(line).toHaveTextContent("No word matches “fietsenmaker”.");
    expect(within(line).getByText("fietsenmaker")).toHaveAttribute("lang", "nl");
    await user.click(screen.getByRole("button", { name: "Clear the search" }));
    expect(await rowOf(/^woord0 /)).toBeVisible();
    expect(history.location.search).not.toMatch(/q=/);
  });

  it("the last practice session without a mistake keeps its sentence", async () => {
    writePracticeAgain([]);
    setup(`${PAGE}&source=practice-again`, having(many(3)));
    expect(
      await screen.findByText(
        "Nothing to look at again: every answer in your last session was right.",
      ),
    ).toBeVisible();
  });

  it("a list that did not load has Try again", async () => {
    let down = true;
    const ok = having(many(3));
    const { user } = setup(PAGE, {
      ...ok,
      words: async (o) => {
        if (down && !o?.keys && o?.limit !== 1) throw new Error("no");
        return ok.words!(o);
      },
    });
    const again = await screen.findByRole("button", { name: "Try again" }, { timeout: 8000 });
    down = false;
    await user.click(again);
    expect(await rowOf(/^woord0 /)).toBeVisible();
  });

  it("a filter does not fade the rows in again", async () => {
    const { history } = setup(PAGE, having(many(20)));
    await rowOf(/^woord0 /);
    expect(document.querySelectorAll("[data-first]")).toHaveLength(1);
    await act(async () => history.push("/words?next=1&state=learning"));
    await rowOf(/^woord0 /);
    expect(document.querySelector("[data-first]")).toBeNull();
  });

  it("grouped by level, the heads stand between the words and are not counted", async () => {
    setup(`${PAGE}&group=level`, having([{ key: "gracht" }, { key: "hond" }]));
    const head = await screen.findByRole("heading", { level: 3, name: /^A1 501 to 1,000/ });
    expect(head).toHaveTextContent("0 of 500 known");
    expect(screen.getByRole("heading", { level: 3, name: "Other words" })).toBeVisible();
    const row = (await rowOf(/^gracht /)).closest("[role=listitem]");
    expect(row).toHaveAttribute("aria-setsize", "2");
    expect(row).toHaveAttribute("aria-posinset", "2");
  });

  it("a computer has the level and a box on each row", async () => {
    const { user } = setup(PAGE, having([{ key: "hond", gloss: "the dog" }, { key: "gracht" }]));
    expect(await rowOf(/^hond the dog A1 Learning$/)).toBeVisible();
    const box = screen.getByRole("checkbox", { name: "Select hond" });
    await user.click(box);
    expect(box).toBeChecked();
    await user.click(box);
    expect(box).not.toBeChecked();
  });

  it("a row that leaves after an action fades once, and the rest close up", async () => {
    const faded: Element[] = [];
    Element.prototype.animate = vi.fn(function (this: Element, frames: unknown) {
      if (JSON.stringify(frames).includes('"opacity":0')) faded.push(this);
      return { finished: Promise.resolve(), cancel: () => {} };
    }) as never;
    try {
      const base = createMockServices({ latencyMs: 0, native: true });
      const boek = await base.inspectWord("boek");
      const words: Word[] = [
        { key: "gracht", state: "unknown", gloss: "the canal" },
        { key: "huis", state: "unknown", gloss: "the house" },
      ];
      const { user } = setup(`${PAGE}&state=new`, {
        ...having(words),
        words: (async (o: never) => having(words).words!(o)) as AppServices["words"],
        inspectWord: async (key) => ({
          ...boek,
          key,
          lemma: key,
          state: "unknown",
          anki: { ...boek.anki, status: "absent", noteIds: [], cardIds: [] },
        }),
        markKnown: (async () => {
          words[0] = { ...words[0]!, state: "ignored" };
          return {};
        }) as never,
      });
      await user.click(await rowOf(/^gracht /));
      // The buttons are off until the word is read.
      const know = () => screen.getByRole("button", { name: "I know it" });
      await waitFor(() => expect(know()).toBeEnabled());
      await user.click(know());
      await waitFor(() => expect(screen.queryByRole("button", { name: /^gracht / })).toBeNull());
      expect(await rowOf(/^huis /)).toBeVisible();
      const rows = faded.filter((el) => el.matches("[role=listitem]"));
      expect(rows.map((el) => el.getAttribute("data-key"))).toEqual(["gracht"]);
    } finally {
      delete (Element.prototype as Partial<Element>).animate;
    }
  });

  /** Words whose card can be acted on, and a read of them that can be made to wait. */
  async function live(words: Word[], rungs: string[] = []) {
    const base = createMockServices({ latencyMs: 0, native: true });
    const boek = await base.inspectWord("boek");
    const read = { wait: null as Promise<void> | null };
    const set = (key: string, state: Word["state"], known: boolean) => {
      const at = words.findIndex((w) => w.key === key);
      words[at] = { ...words[at]!, state: state! };
      rungs = known ? [...rungs, key] : rungs.filter((k) => k !== key);
    };
    const patch: Partial<AppServices> = {
      ...having([]),
      autoSync: async () => true,
      words: (async (o: { limit?: number }) => {
        // What the database held when the read began.
        const got = await having([...words]).words!(o as never);
        if (o.limit! > 1) await read.wait;
        return got;
      }) as AppServices["words"],
      wordRungs: async () => {
        const got = await having([], [...rungs]).wordRungs!();
        await read.wait;
        return got;
      },
      creditRung: (async (key: string) => (rungs.includes(key) ? 1 : 0)) as never,
      inspectWord: async (key) => {
        const w = words.find((x) => x.key === key)!;
        const status = w.state === "known" ? "review" : w.noteIds?.length === 0 ? "absent" : "new";
        return {
          ...boek,
          key,
          lemma: key,
          state: w.state!,
          glosses: ["meaning"],
          anki: {
            ...boek.anki,
            status,
            noteIds: w.noteIds ?? [1],
            cardIds: [],
            knownByYou: w.state === "known",
          },
        };
      },
      markKnown: async (e) => {
        set(e.key, "known", true);
        return { undo: { cards: [] } } as never;
      },
      undoKnown: async () => set("gracht", "unknown", false),
      addToAnki: async (e) => {
        set(e.key, "learning", false);
        return { deck: "Words", noteId: 5 };
      },
      relearnWord: async (e) => set(e.key, "learning", false),
      resetWordState: async (key) => set(key, "learning", false),
    };
    return { patch, read };
  }
  const press = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
    // The buttons are off until the word is read, and for 0.3 s after a press.
    const button = () => screen.getByRole("button", { name });
    await waitFor(() => expect(button()).toBeEnabled());
    await new Promise((r) => setTimeout(r, 320));
    await user.click(button());
  };
  const NEW: Word[] = ["brug", "gracht", "huis"].map((key) => ({
    key,
    state: "unknown",
  }));

  describe.each([
    ["a phone", phone],
    ["a computer", () => {}],
  ])("I4: the focus when the row has left, on %s", (_name, frame) => {
    it.each([
      ["gracht", "keyboard", /^huis /],
      ["gracht", "mouse", /^huis /],
      // It was the last row.
      ["huis", "keyboard", /^gracht /],
    ])("%s, by %s", async (key, by, next) => {
      frame();
      const { patch } = await live([...NEW]);
      const { user } = setup(`${PAGE}&state=new`, patch);
      const row = await rowOf(new RegExp(`^${key} `));
      if (by === "mouse") await user.click(row);
      else {
        act(() => row.focus());
        await user.keyboard("{Enter}");
      }
      await press(user, /^I know it$/);
      await waitFor(() => expect(row).not.toBeInTheDocument());
      if (by === "mouse") await user.click(screen.getAllByRole("button", { name: /^Close/ })[0]!);
      else await user.keyboard("{Escape}");
      await waitFor(() => expect(screen.getByRole("button", { name: next })).toHaveFocus());
    });

    it("the only row: to the button of the empty list", async () => {
      frame();
      const { patch } = await live([NEW[0]!]);
      const { user } = setup(`${PAGE}&state=new`, patch);
      await user.click(await rowOf(/^brug /));
      await press(user, /^I know it$/);
      await screen.findByText("You have no new words.");
      await user.keyboard("{Escape}");
      await waitFor(() =>
        expect(screen.getByRole("button", { name: "Show all words" })).toHaveFocus(),
      );
    });
  });

  it("I5: the row says the new state before the words are read again, and Undo takes it back", async () => {
    const { patch, read } = await live([...NEW]);
    const { user } = setup(PAGE, patch);
    await user.click(await rowOf(/^gracht .*New$/));
    let come = () => {};
    read.wait = new Promise((r) => (come = r));
    await press(user, /^I know it$/);
    expect(await rowOf(/^gracht .*Known$/)).toBeVisible();
    await press(user, /^Undo$/);
    expect(await rowOf(/^gracht .*New$/)).toBeVisible();
    // The read after it confirms the state.
    read.wait = null;
    await act(async () => come());
    expect(await rowOf(/^gracht .*New$/)).toBeVisible();
  });

  it.each([
    ["Learn", { state: "unknown" as const, noteIds: [] }, /^Learn /, /Learning$/],
    ["Learn it again", { state: "known" as const }, /^Learn it again$/, /Learning$/],
    ["Stop ignoring", { state: "ignored" as const }, /^Stop ignoring$/, /Learning$/],
  ])("I5: %s shows in the row before the words are read again", async (_n, word, button, then) => {
    const known = word.state === "known" ? ["gracht"] : [];
    const { patch, read } = await live([{ key: "gracht", ...word }], known);
    const { user } = setup(PAGE, patch);
    await user.click(await rowOf(/^gracht /));
    read.wait = new Promise(() => {});
    await press(user, button);
    await waitFor(() =>
      expect(document.querySelector('[data-key="gracht"] .wl-open')!.textContent).toMatch(then),
    );
  });

  it("I5: a read that began before the save does not bring the old state back", async () => {
    const { patch, read } = await live([...NEW]);
    const { user } = setup(PAGE, patch);
    await user.click(await rowOf(/^gracht .*New$/));
    let come = () => {};
    read.wait = new Promise((r) => (come = r));
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((r) => setTimeout(r, 50));
    });
    await press(user, /^I know it$/);
    expect(await rowOf(/^gracht .*Known$/)).toBeVisible();
    // The old read comes back, and the new one has not.
    read.wait = new Promise(() => {});
    await act(async () => {
      come();
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(await rowOf(/^gracht .*Known$/)).toBeVisible();
  });

  it("I5: a save that fails leaves the true state", async () => {
    const { patch } = await live([...NEW]);
    patch.markKnown = async () => Promise.reject(new Error("no"));
    const { user } = setup(PAGE, patch);
    await user.click(await rowOf(/^gracht .*New$/));
    await press(user, /^I know it$/);
    expect(await screen.findByText("Could not mark the word as known")).toBeVisible();
    expect(await rowOf(/^gracht .*New$/)).toBeVisible();
  });

  it("I5: Undo shows at once, and when it fails the row says Known again", async () => {
    const { patch } = await live([...NEW]);
    let fail = () => {};
    patch.undoKnown = () => new Promise((_, no) => (fail = () => no(new Error("no"))));
    const { user } = setup(PAGE, patch);
    await user.click(await rowOf(/^gracht .*New$/));
    await press(user, /^I know it$/);
    expect(await rowOf(/^gracht .*Known$/)).toBeVisible();
    await press(user, /^Undo$/);
    expect(await rowOf(/^gracht .*New$/)).toBeVisible();
    await act(async () => fail());
    expect(await screen.findByText("Could not undo")).toBeVisible();
    expect(await rowOf(/^gracht .*Known$/)).toBeVisible();
  });

  it("a reread that fails keeps the list and says so", async () => {
    let down = false;
    const ok = having(many(3));
    const { user } = setup(PAGE, {
      ...ok,
      autoSync: async () => true,
      words: async (o) => {
        if (down && o?.limit !== 1) throw new Error("no");
        return ok.words!(o);
      },
    });
    await rowOf(/^woord0 /);
    down = true;
    await act(async () => void window.dispatchEvent(new Event("focus")));
    expect(await screen.findByText("Your words could not be loaded.")).toBeVisible();
    expect(await rowOf(/^woord0 /)).toBeVisible();
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(screen.queryByText("Your words could not be loaded.")).toBeNull());
    expect(await rowOf(/^woord0 /)).toBeVisible();
  });

  it("when the rungs cannot be read the list says so, and shows no stored state", async () => {
    let down = true;
    const ok = having([{ key: "gracht", state: "known" }]);
    const { user } = setup(PAGE, {
      ...ok,
      wordRungs: async () => {
        if (down) throw new Error("no");
        return ok.wordRungs!();
      },
    });
    expect(await screen.findByText("Your words could not be loaded.")).toBeVisible();
    expect(screen.queryByRole("button", { name: /^gracht / })).toBeNull();
    down = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    // It has a known card and no right answers yet.
    expect(await rowOf(/^gracht .*Learning$/)).toBeVisible();
  });

  it("nothing moves under a finger that is pressing", async () => {
    const words: Word[] = many(3);
    /** How many reads of the words came back without "woord0". */
    let without = 0;
    setup(PAGE, {
      ...having(words),
      // Every return to the window brings changes in.
      autoSync: async () => true,
      words: (async (o: { limit?: number }) => {
        const got = await having(words).words!(o as never);
        // The list reads them all; the page's "has any word" reads one.
        if (o.limit! > 1 && !got.some((w) => w.key === "woord0")) without++;
        return got;
      }) as AppServices["words"],
    });
    const first = await rowOf(/^woord0 /);
    fireEvent.pointerDown(first);
    words.shift();
    await act(async () => {
      window.dispatchEvent(new Event("focus"));
      await new Promise((r) => setTimeout(r, 50));
    });
    // The new data is here, and the row still stands under the finger.
    expect(without).toBeGreaterThan(0);
    expect(first).toBeInTheDocument();
    const reads = without;
    fireEvent.pointerUp(window);
    await waitFor(() => expect(first).not.toBeInTheDocument());
    // It left with the data that came during the press.
    expect(without).toBe(reads);
  });
});
