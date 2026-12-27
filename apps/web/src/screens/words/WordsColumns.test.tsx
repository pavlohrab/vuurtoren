/** Words on a computer: the columns, the card beside the list, and the keys. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { splitMeaningKey } from "@app/core";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";

// The page's code is loaded with the first visit: that is no part of what the tests wait for.
beforeAll(async () => {
  await import("./WordsPage.js");
});

/** What the columns have, in px. */
let width = 1128;
beforeEach(() => {
  width = 1128;
  // The size of the app's text.
  document.documentElement.style.fontSize = "14.5px";
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("min-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
  }));
  // jsdom lays nothing out: a window of 800 px and rows of 60.
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(1200);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.id === "content" ? 800 : 60;
  });
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (
    this: HTMLElement,
  ) {
    return this.classList.contains("wp-grid") ? width : 400;
  });
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});
const resize = (to: number) => {
  width = to;
  act(() => void window.dispatchEvent(new Event("resize")));
};

const PAGE = "/words?group=none";
function setup(url = PAGE, patch: Partial<AppServices> = {}) {
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, native: true }),
    ...patch,
  };
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const list = (name = "All words") => screen.findByRole("list", { name });
const rowOf = (l: HTMLElement, i: number) => within(l).getAllByRole("listitem")[i]!;
const opener = (l: HTMLElement, i: number) => within(rowOf(l, i)).getByRole("button");
const keyOf = (l: HTMLElement, i: number) => rowOf(l, i).dataset["key"]!;
const lemmaOf = (l: HTMLElement, i: number) => splitMeaningKey(keyOf(l, i)).lemma;
const chosen = () => document.querySelector<HTMLElement>(".wl-row[data-on]")?.dataset["key"];
const card = () => document.querySelector<HTMLElement>(".wp-card")!;
const button = (what: string) =>
  card().querySelector<HTMLButtonElement>(`button[data-act="${what}"]:not(:disabled)`);
const isOpen = () => within(card()).queryByRole("region") !== null;
/** A press on a row opens its card. */
const openCard = async (l: HTMLElement, i = 0) => {
  fireEvent.click(opener(l, i));
  await within(card()).findByRole("region");
};
const has = (what: string) => waitFor(() => expect(button(what)).not.toBeNull());

describe("the columns", () => {
  it("the card lies over the list where the page has the room, else it is a sheet", async () => {
    setup();
    const words = await list();
    await openCard(words);
    const grid = document.querySelector(".wp-grid")!;
    expect(grid).toHaveAttribute("data-cols", "2");
    expect(await screen.findByRole("button", { name: "Next word" })).toBeVisible();
    resize(759);
    expect(grid).toHaveAttribute("data-cols", "1");
    expect(screen.queryByRole("button", { name: "Next word" })).toBeNull();
    // The list is the same one all the way, so it keeps its place.
    expect(words.isConnected).toBe(true);
  });

  it("the goal, Review and Sort stand in the head, and nothing of it twice", async () => {
    setup();
    await list();
    const head = document.querySelector<HTMLElement>(".k-psheet")!;
    const goal = await within(head).findByRole("link", { name: /^Words for .+ of 1,600/ });
    expect(goal).toHaveAttribute("href", "/words/map");
    expect(await within(head).findByRole("link", { name: /^Review \d+ / })).toBeVisible();
    expect(
      await within(head).findByRole("link", { name: /^Sort new words .+to sort$/ }),
    ).toBeVisible();
    for (const name of [/^Words for/, /^Review /, /^Sort new words/])
      expect(screen.getAllByRole("link", { name })).toHaveLength(1);
  });

  it("a word without a card has the English, article and sentence of the starter list", async () => {
    const list = await loadStarterWords();
    const services = createMockServices({ latencyMs: 0, native: true });
    const had = new Set((await services.words({ limit: 100_000 })).map((w) => w.key));
    const w = list.findLast(
      (w) => w.article === "het" && w.sentence && w.translation && !had.has(w.word),
    )!;
    const inspect = services.inspectWord.bind(services);
    setup(`${PAGE}&word=${w.word}`, {
      inspectWord: async (key) => {
        const entry = { ...(await inspect(key)), glosses: ["of the dictionary"], sentence: "" };
        delete entry.article;
        return entry;
      },
    });
    const region = await waitFor(() => within(card()).getByRole("region"), { timeout: 5000 });
    await waitFor(() => expect(region).toHaveTextContent(w.translation!), { timeout: 5000 });
    expect(region).toHaveTextContent(w.gloss);
    expect(region).toHaveTextContent(`het ${w.word}`);
  });

  it("the head has nothing of either before the profile is read", async () => {
    setup(PAGE, { reviewOverview: () => new Promise(() => {}) });
    expect(await screen.findByRole("heading", { level: 1, name: "Words" })).toBeVisible();
    const head = document.querySelector<HTMLElement>(".k-psheet")!;
    expect(head).not.toHaveTextContent(/Anki|Review|Sort new words|Words for|saved word/);
    expect(document.querySelector(".wh")).not.toBeNull();
  });

  it("a service that fails leaves the rest of the head and the page", async () => {
    const fail = async (): Promise<never> => {
      throw new Error("no");
    };
    setup(PAGE, {
      wordsGoal: fail,
      savedWaiting: fail,
      reviewOverview: async () => ({ native: true, due: 2, fresh: 0 }),
    });
    const head = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(".k-psheet");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(await within(head).findByRole("link", { name: /^Review 2 / })).toBeVisible();
    expect(within(head).getByRole("link", { name: /^Sort new words/ })).toBeVisible();
    expect(await list()).toBeVisible();
    expect(screen.getByRole("button", { name: "Levels" })).toBeVisible();
  });

  it("with words in Anki the head has the line about it and the words you met, and no goal, Review or Sort", async () => {
    setup(PAGE, createMockServices({ latencyMs: 0 }));
    await list();
    const head = document.querySelector<HTMLElement>(".k-psheet")!;
    expect(head).toHaveTextContent("You study your cards in Anki.");
    await within(head).findByRole("link", { name: /^Words you met while reading/ });
    expect(within(head).getAllByRole("link")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /^Due/ })).toBeNull();
  });

  it("Levels opens the levels with Check your level, and a level closes it and filters", async () => {
    const { user, history } = setup();
    await list();
    await user.click(screen.getByRole("button", { name: "Levels" }));
    const pop = await screen.findByRole("dialog", { name: "Levels" });
    expect(within(pop).getByRole("link", { name: /^Check your level/ })).toBeVisible();
    expect(within(pop).getByRole("button", { name: "Other words" })).toBeVisible();
    await user.click((await within(pop).findAllByRole("button", { name: /^A1 / }))[0]!);
    await waitFor(() => expect(history.location.search).toMatch(/level=/));
    expect(screen.queryByRole("dialog", { name: "Levels" })).toBeNull();
    // What is shown, and the way back to all.
    expect(await screen.findByText(/^[\d,]+ words?, A1 1 to 500$/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Show all words" }));
    await waitFor(() => expect(history.location.search).not.toMatch(/level=/));
  });

  it("From texts has every text, also one without new words", async () => {
    const { user, services, history } = setup();
    await list();
    const texts = await services.listTexts();
    await user.click(await screen.findByRole("button", { name: "From texts" }));
    const pop = await screen.findByRole("dialog", { name: "From texts" });
    expect(within(pop).getAllByRole("button")).toHaveLength(texts.length);
    await user.click(within(pop).getAllByRole("button")[0]!);
    await waitFor(() => expect(history.location.search).toMatch(/source=text/));
  });

  it("a row has its word in the middle of its sentence", async () => {
    setup();
    await list();
    await waitFor(() => expect(document.querySelector(".wl-sent mark")).not.toBeNull());
    const halves = document.querySelector(".wl-sent")!.children;
    expect(halves).toHaveLength(2);
    expect(halves[1]!.firstElementChild!.tagName).toBe("MARK");
  });

  it("the views say how many words they hold, Ignored too", async () => {
    const { user } = setup();
    const words = await list();
    const views = screen.getByRole("group", { name: "Show" });
    const all = rowOf(words, 0).getAttribute("aria-setsize")!;
    await waitFor(() =>
      expect(within(views).getByRole("button", { name: /^All/ })).toHaveTextContent(`All ${all}`),
    );
    expect(within(views).getByRole("button", { name: /^Ignored/ })).toHaveTextContent(/\d$/);
    const known = within(views).getByRole("button", { name: /^Known/ });
    const said = known.textContent!.replace(/\D/g, "");
    await user.click(known);
    expect(rowOf(await list("Known"), 0)).toHaveAttribute("aria-setsize", said);
    expect(screen.getByRole("heading", { level: 2, name: "Known" })).toBeVisible();
  });

  it("a level and a text narrow the view that is on, and the first word is chosen", async () => {
    const { user, history } = setup(`${PAGE}&state=learning`);
    const l = await list("Learning");
    const all = Number(rowOf(l, 0).getAttribute("aria-setsize"));
    await user.click(opener(l, 1));
    await waitFor(() => expect(String(history.location.search)).toContain("word="));
    await user.click(screen.getByRole("button", { name: "Levels" }));
    await user.click((await screen.findAllByRole("button", { name: /^A1 / }))[0]!);
    await waitFor(() => expect(String(history.location.search)).toMatch(/level=/));
    expect(String(history.location.search)).toContain("state=learning");
    expect(String(history.location.search)).not.toContain("word=");
    const next = await list("Learning");
    await waitFor(() => expect(chosen()).toBe(keyOf(next, 0)));
    expect(Number(rowOf(next, 0).getAttribute("aria-setsize"))).toBeLessThan(all);
    expect(screen.getByText(/^[\d,]+ words?, A1 1 to 500, Learning$/)).toBeVisible();
    // A text comes on top of both.
    await user.click(screen.getByRole("button", { name: "From texts" }));
    const pop = await screen.findByRole("dialog", { name: "From texts" });
    await user.click(within(pop).getAllByRole("button")[0]!);
    await waitFor(() => expect(String(history.location.search)).toMatch(/source=text/));
    expect(String(history.location.search)).toMatch(/state=learning/);
    expect(String(history.location.search)).toMatch(/level=/);
  });

  it("one button takes the view, the level and the text away", async () => {
    const { user, history } = setup(`${PAGE}&state=learning&level=1`);
    await list("Learning");
    await user.click(await screen.findByRole("button", { name: "Show all words" }));
    await list();
    expect(String(history.location.search)).not.toMatch(/state=|level=|source=/);
  });

  it("a view starts from all its words, so its number is right", async () => {
    const { user, history } = setup(`${PAGE}&level=1`);
    await list();
    await user.click(screen.getByRole("button", { name: /^Learning/ }));
    await list("Learning");
    expect(String(history.location.search)).not.toMatch(/level=/);
  });

  it("says no number before the words are read, and none when they can't be", async () => {
    const real = createMockServices({ latencyMs: 0, native: true });
    let go = () => {};
    const wait = new Promise<void>((done) => (go = done));
    setup(`${PAGE}&level=1`, {
      words: async (o) => {
        await wait;
        return real.words(o);
      },
    });
    const bar = await waitFor(() => {
      const el = document.querySelector<HTMLElement>(".wb-line");
      expect(el).not.toBeNull();
      return el!;
    });
    await screen.findByRole("status", { name: "Loading your words" });
    expect(bar).toHaveTextContent(/^$/);
    act(() => go());
    expect(await within(bar).findByText(/^[\d,]+ words, A1 1 to 500$/)).toBeVisible();
  });

  it("says no number over an error", async () => {
    setup(`${PAGE}&level=1`, {
      words: async () => {
        throw new Error("no");
      },
    });
    expect(
      await screen.findByText("Your words could not be loaded.", {}, { timeout: 9000 }),
    ).toBeVisible();
    expect(document.querySelector(".wb-line")).toHaveTextContent(/^$/);
  }, 15_000);

  it("Show all words gives its focus to the view All", async () => {
    const { user } = setup(`${PAGE}&level=1`);
    await list();
    act(() => screen.getByRole("button", { name: "Show all words" }).focus());
    await user.keyboard("{Enter}");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Show all words" })).toBeNull(),
    );
    expect(screen.getByRole("button", { name: /^All/ })).toHaveFocus();
  });

  it("a screen reader gets the sentence of the row after its name", async () => {
    setup();
    const l = await list();
    await waitFor(() => expect(document.querySelector(".wl-sent mark")).not.toBeNull());
    const row = document.querySelector(".wl-sent mark")!.closest<HTMLElement>(".wl-row")!;
    const sentence = row.querySelector(".wl-sent")!;
    const open = within(row).getByRole("button");
    expect(sentence.id).not.toBe("");
    expect(open).toHaveAttribute("aria-describedby", sentence.id);
    // jsdom drops the space at the end of the first half.
    const said = new RegExp(
      sentence.textContent
        .split(/\s+/)
        .map((w) => w.replace(/[^\p{L}\p{N}]/gu, "\\$&"))
        .join("\\s*"),
    );
    expect(open).toHaveAccessibleDescription(said);
    expect(open).not.toHaveAccessibleName(said);
    expect(l).toContainElement(open);
  });

  it("the menu has Recall and Decks, and not what the row has", async () => {
    const { user } = setup();
    await list();
    expect(screen.queryByRole("button", { name: "Columns" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Menu of the word list" }));
    const menu = await screen.findByRole("menu");
    expect(within(menu).getByRole("menuitem", { name: "Select all" })).toBeVisible();
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Recall" })).toBeVisible();
    expect(within(menu).queryByRole("menuitemradio")).toBeNull();
    await user.click(within(menu).getByRole("menuitemcheckbox", { name: "Decks" }));
    expect(document.querySelector(".wl-decks")).not.toBeNull();
  });
});

describe("the card over the right side", () => {
  it("is not there until a row is pressed, and the first row is the chosen one", async () => {
    const { history } = setup();
    const l = await list();
    expect(chosen()).toBe(keyOf(l, 0));
    expect(card()).toBeEmptyDOMElement();
    await openCard(l, 2);
    expect(chosen()).toBe(keyOf(l, 2));
    await waitFor(() =>
      expect(decodeURIComponent(String(history.location.search))).toContain(`word=${keyOf(l, 2)}`),
    );
  });

  it("the cross closes it, the focus goes to its row, and the address has no word", async () => {
    const { user, history } = setup();
    const l = await list();
    await openCard(l, 1);
    await user.click(screen.getByRole("button", { name: "Next word" }));
    await waitFor(() => expect(history.location.search).toContain("word="));
    await user.click(screen.getByRole("button", { name: "Close the card" }));
    expect(isOpen()).toBe(false);
    expect(opener(l, 2)).toHaveFocus();
    expect(chosen()).toBe(keyOf(l, 2));
    await waitFor(() => expect(history.location.search).not.toContain("word="));
    // It does not come back when the pause of the address is over.
    await act(() => new Promise<void>((done) => setTimeout(done, 300)));
    expect(isOpen()).toBe(false);
    expect(history.location.search).not.toContain("word=");
  });

  it("A and I on the chosen row open its card first, and do nothing else", async () => {
    for (const key of ["a", "i"]) {
      const { user, services } = setup(`${PAGE}&state=decide`);
      const add = vi.spyOn(services, "addToAnki");
      const know = vi.spyOn(services, "markKnown");
      const l = await list("Met while reading");
      const first = keyOf(l, 0);
      act(() => opener(l, 0).focus());
      await user.keyboard(key);
      await within(card()).findByRole("region");
      await has(key === "a" ? "add" : "know");
      expect(chosen()).toBe(first);
      expect(opener(l, 0)).toHaveFocus();
      expect(add).not.toHaveBeenCalled();
      expect(know).not.toHaveBeenCalled();
      cleanup();
    }
  });

  it("the row of a word in the address comes into sight", async () => {
    const all = await createMockServices({ latencyMs: 0, native: true }).words({ limit: 400 });
    // jsdom lays nothing out: the page is 800 px high, and this row stands far under it.
    const far = all.at(-1)!.key;
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const row = this instanceof HTMLElement && this.dataset["key"] === far;
      const page = document.getElementById("content");
      const top = page?.contains(this) && this !== page ? (row ? 5000 : 0) - page.scrollTop : 0;
      return DOMRect.fromRect({ y: top, width: 400, height: row ? 60 : 800 });
    });
    setup(`${PAGE}&word=${encodeURIComponent(far)}`);
    await list();
    await waitFor(() => {
      const top = 5000 - document.getElementById("content")!.scrollTop;
      expect(top).toBeGreaterThanOrEqual(0);
      expect(top).toBeLessThanOrEqual(740);
    });
  });

  it("a word of the address that is not in the list has its card, and J goes to the list", async () => {
    const { user } = setup(`${PAGE}&state=known&word=vertrekken`);
    const l = await list("Known");
    expect(await within(card()).findByRole("heading", { name: /vertrekken/ })).toBeVisible();
    expect(chosen()).toBeUndefined();
    await user.click(screen.getByRole("button", { name: "Next word" }));
    expect(chosen()).toBe(keyOf(l, 0));
    await user.keyboard("{Escape}");
    expect(opener(l, 0)).toHaveFocus();
  });

  it("stays open over a border of the width and back", async () => {
    const { history } = setup();
    const l = await list();
    await openCard(l, 1);
    await waitFor(() => expect(history.location.search).toContain("word="));
    resize(700);
    expect(await screen.findByRole("dialog")).toBeInTheDocument();
    resize(1128);
    expect(await within(card()).findByRole("region")).toBeVisible();
    expect(chosen()).toBe(keyOf(l, 1));
  });

  it("has the word, its place and the two ways on", async () => {
    const { user, history } = setup();
    const l = await list();
    await openCard(l);
    const n = rowOf(l, 0).getAttribute("aria-setsize");
    expect(card()).toHaveTextContent(`All words, 1 of ${n}`);
    await user.click(screen.getByRole("button", { name: "Next word" }));
    expect(chosen()).toBe(keyOf(l, 1));
    expect(card()).toHaveTextContent(`All words, 2 of ${n}`);
    await user.click(screen.getByRole("button", { name: "Previous word" }));
    expect(chosen()).toBe(keyOf(l, 0));
    await waitFor(() =>
      expect(decodeURIComponent(String(history.location.search))).toContain(`word=${keyOf(l, 0)}`),
    );
  });

  it("the word in the address is the chosen one", async () => {
    const { services } = setup("/library");
    const key = (await services.words({ limit: 5 }))[3]!.key;
    document.body.innerHTML = "";
    setup(`${PAGE}&word=${key}`);
    await list();
    expect(chosen()).toBe(key);
    expect(await within(card()).findByRole("region")).toBeVisible();
  });

  it("the chosen word stays when its row is not drawn", async () => {
    setup();
    const l = await list();
    await openCard(l);
    const key = keyOf(l, 0);
    const content = document.getElementById("content")!;
    content.scrollTop = 40_000;
    fireEvent.scroll(content);
    expect(chosen()).toBe(key);
    expect(card()).toHaveTextContent("All words, 1 of");
  });

  it("a word that did not load has Try again in its column", async () => {
    const real = createMockServices({ latencyMs: 0, native: true });
    let down = true;
    const { user } = setup(PAGE, {
      inspectWord: async (k) => {
        if (down) throw new Error("no");
        return real.inspectWord(k);
      },
    });
    const l = await list();
    fireEvent.click(opener(l, 0));
    const again = await within(card()).findByRole(
      "button",
      { name: "Try again" },
      { timeout: 9000 },
    );
    expect(l).toBeVisible();
    down = false;
    await user.click(again);
    expect(await within(card()).findByRole("tab", { name: "Word" })).toBeVisible();
  }, 15_000);
});

describe("the keys", () => {
  it("J and K move the chosen row without a card too, and Enter opens it", async () => {
    const { user } = setup();
    const l = await list();
    act(() => opener(l, 0).focus());
    await user.keyboard("jj");
    expect(opener(l, 2)).toHaveFocus();
    expect(isOpen()).toBe(false);
    await user.keyboard("{Enter}");
    expect(await within(card()).findByRole("region")).toBeVisible();
    expect(opener(l, 2)).toHaveFocus();
    await user.keyboard("j");
    expect(chosen()).toBe(keyOf(l, 3));
    expect(isOpen()).toBe(true);
  });

  it("J and K move, and the list follows", async () => {
    const { user } = setup();
    const l = await list();
    act(() => opener(l, 0).focus());
    await user.keyboard("j");
    expect(chosen()).toBe(keyOf(l, 1));
    expect(opener(l, 1)).toHaveFocus();
    await user.keyboard("{ArrowDown}");
    expect(opener(l, 2)).toHaveFocus();
    await user.keyboard("k{ArrowUp}k");
    expect(chosen()).toBe(keyOf(l, 0));
    expect(opener(l, 0)).toHaveFocus();
  });

  it("J and K work in the card too, and the focus stays in it", async () => {
    const { user } = setup(`${PAGE}&state=learning`);
    const l = await list("Learning");
    await openCard(l);
    await has("know");
    const tab = within(card()).getByRole("tab", { name: "Word" });
    act(() => tab.focus());
    await user.keyboard("j");
    expect(chosen()).toBe(keyOf(l, 1));
    await has("know");
    expect(card().contains(document.activeElement)).toBe(true);
  });

  it("Tab goes from the chosen row to the card, and Escape closes it and goes back", async () => {
    const { user } = setup();
    const l = await list();
    await openCard(l);
    await screen.findByRole("button", { name: "Next word" });
    act(() => opener(l, 0).focus());
    await user.keyboard("j");
    await user.tab();
    expect(card().contains(document.activeElement)).toBe(true);
    await user.keyboard("j{Escape}");
    expect(opener(l, 2)).toHaveFocus();
    expect(isOpen()).toBe(false);
    await user.tab({ shift: true });
    expect(within(rowOf(l, 2)).getByRole("checkbox")).toHaveFocus();
    await user.tab({ shift: true });
    expect(l.contains(document.activeElement)).toBe(false);
  });

  it("keys do nothing in a field, in a menu, elsewhere, or with Ctrl, Alt or Meta", async () => {
    const { user, services } = setup(`${PAGE}&state=learning`);
    const known = vi.spyOn(services, "markKnown");
    const add = vi.spyOn(services, "addToAnki");
    const l = await list("Learning");
    await openCard(l);
    await has("know");
    const first = keyOf(l, 0);
    await user.type(screen.getByRole("searchbox"), "jai{Backspace}{Backspace}{Backspace}");
    act(() => screen.getByRole("button", { name: "Levels" }).focus());
    await user.keyboard("jai{ArrowDown}");
    await user.click(screen.getByRole("button", { name: "Menu of the word list" }));
    await user.keyboard("ji/{Escape}");
    act(() => opener(l, 0).focus());
    await user.keyboard("{Control>}j{/Control}{Alt>}i{/Alt}{Meta>}a{/Meta}");
    expect(chosen()).toBe(first);
    expect(known).not.toHaveBeenCalled();
    expect(add).not.toHaveBeenCalled();
  });

  it("/ goes to the search field, and is a letter in it", async () => {
    const { user } = setup();
    const l = await list();
    act(() => opener(l, 0).focus());
    await user.keyboard("/");
    const field = screen.getByRole("searchbox", { name: "Search all words or meanings" });
    expect(field).toHaveFocus();
    expect(field).toHaveValue("");
    await user.keyboard("/");
    expect(field).toHaveValue("/");
  });

  it("A does nothing on a word you are learning", async () => {
    const { user, services } = setup(`${PAGE}&state=learning`);
    const add = vi.spyOn(services, "addToAnki");
    const l = await list("Learning");
    await openCard(l);
    await has("know");
    expect(button("add")).toBeNull();
    act(() => opener(l, 0).focus());
    await user.keyboard("a");
    expect(add).not.toHaveBeenCalled();
    expect(chosen()).toBe(keyOf(l, 0));
  });
});

describe("after an answer", () => {
  const DECIDE = `${PAGE}&state=decide`;
  it("the next word opens after I know it, and Undo brings the word back, chosen", async () => {
    const { user, services } = setup(DECIDE);
    const known = vi.spyOn(services, "markKnown");
    const undo = vi.spyOn(services, "undoKnown" as never);
    const l = await list("Met while reading");
    const [first, second] = [keyOf(l, 0), keyOf(l, 1)];
    await openCard(l);
    await has("know");
    const word = keyOf(l, 1).split("~")[0]!;
    expect(card()).toHaveTextContent(`Then ${word} opens.`);
    act(() => opener(l, 0).focus());
    await user.keyboard("i");
    await waitFor(() => expect(chosen()).toBe(second));
    expect(known).toHaveBeenCalledTimes(1);
    expect(known.mock.calls[0]![0].key).toBe(first);
    await user.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(undo).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(chosen()).toBe(first));
  });

  it("a page chosen right after I know it opens, also when it loads slowly", async () => {
    const { user, history } = setup(DECIDE);
    const l = await list("Met while reading");
    const second = keyOf(l, 1);
    await openCard(l);
    await has("know");
    act(() => opener(l, 0).focus());
    await user.keyboard("i");
    await waitFor(() => expect(chosen()).toBe(second));
    // The page chosen is still loading, and Words stands there until it comes.
    act(() => history.push("/library"));
    expect(chosen()).toBe(second);
    await new Promise((r) => setTimeout(r, 300));
    expect(history.location.pathname).toBe("/library");
  });

  it("A adds the word that the card shows, once, and the next one opens", async () => {
    const { user, services } = setup(DECIDE);
    let save = () => {};
    const real = services.addToAnki.bind(services);
    const add = vi.spyOn(services, "addToAnki").mockImplementation(async (...a) => {
      await new Promise<void>((r) => (save = r));
      return real(...a);
    });
    const l = await list("Met while reading");
    const [first, second] = [keyOf(l, 0), keyOf(l, 1)];
    await openCard(l);
    await has("add");
    act(() => opener(l, 0).focus());
    await user.keyboard("aai");
    expect(add).toHaveBeenCalledTimes(1);
    expect(add.mock.calls[0]![0].key).toBe(first);
    expect(chosen()).toBe(first);
    act(() => save());
    await waitFor(() => expect(chosen()).toBe(second));
  });

  it("after a press on the card's button the keys go on from the next word", async () => {
    const { user } = setup(DECIDE);
    const l = await list("Met while reading");
    const third = keyOf(l, 2);
    await openCard(l);
    await has("add");
    await user.click(button("add")!);
    await waitFor(() => expect(card().querySelector("h2")).toHaveFocus());
    await user.keyboard("j");
    expect(chosen()).toBe(third);
  });

  it("a chosen word that is added on its card is not among the chosen anymore", async () => {
    const { user } = setup(DECIDE);
    const l = await list("Met while reading");
    for (const at of [0, 1]) await user.click(within(rowOf(l, at)).getByRole("checkbox"));
    const bar = document.querySelector(".k-selectbar")!;
    expect(bar).toHaveTextContent("2 words to add");
    await openCard(l);
    await has("add");
    await user.click(button("add")!);
    await waitFor(() => expect(bar).toHaveTextContent("1 word to add"));
  });

  it("a slow save does not move a card that is on another word by then", async () => {
    const { user, services } = setup(DECIDE);
    let save = () => {};
    const real = services.markKnown.bind(services);
    vi.spyOn(services, "markKnown").mockImplementation(async (...a) => {
      await new Promise<void>((r) => (save = r));
      return real(...a);
    });
    const l = await list("Met while reading");
    const third = keyOf(l, 2);
    const first = lemmaOf(l, 0);
    await openCard(l);
    await has("know");
    act(() => opener(l, 0).focus());
    await user.keyboard("ijj");
    expect(chosen()).toBe(third);
    act(() => save());
    await screen.findByText(`Marked as known: ${first}`);
    expect(chosen()).toBe(third);
  });

  it("a save that failed keeps the word, and says so", async () => {
    const { user } = setup(DECIDE, {
      markKnown: async () => {
        throw new Error("no");
      },
    });
    const l = await list("Met while reading");
    const first = keyOf(l, 0);
    const word = lemmaOf(l, 0);
    await openCard(l);
    await has("know");
    act(() => opener(l, 0).focus());
    await user.keyboard("i");
    expect(
      await screen.findByText(`Could not mark the word as known: ${word}`),
    ).toBeInTheDocument();
    expect(chosen()).toBe(first);
    await has("know");
  });
});

describe("choosing several", () => {
  it("Escape closes the card first, and then the choice", async () => {
    const { user } = setup();
    const l = await list();
    await user.click(within(rowOf(l, 1)).getByRole("checkbox"));
    await openCard(l);
    act(() => opener(l, 0).focus());
    await user.keyboard("{Escape}");
    expect(isOpen()).toBe(false);
    expect(screen.getByRole("region", { name: "Selection" })).toBeVisible();
    await user.keyboard("{Escape}");
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
  });

  it("I know them stands beside Add, with one Undo for all", async () => {
    const { user, services } = setup(`${PAGE}&state=decide`);
    vi.spyOn(services, "markKnown").mockResolvedValue({ undo: { cards: [] } });
    services.undoKnown = vi.fn(async () => {});
    const l = await list("Met while reading");
    await user.click(within(rowOf(l, 0)).getByRole("checkbox"));
    await user.click(within(rowOf(l, 1)).getByRole("checkbox"));
    const bar = screen.getByRole("region", { name: "Selection" });
    expect(within(bar).getByRole("button", { name: "Add to my words" })).toBeVisible();
    await user.click(within(bar).getByRole("button", { name: "I know them" }));
    expect(await screen.findByText("2 words known")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Undo" }));
    await waitFor(() => expect(services.undoKnown).toHaveBeenCalledTimes(2));
    expect(await screen.findByText("Not marked as known anymore")).toBeInTheDocument();
  });

  it("I know them shows in the rows and the counts", async () => {
    const { user } = setup(`${PAGE}&state=learning`);
    const l = await list("Learning");
    const views = screen.getByRole("group", { name: "Show" });
    const learning = () => within(views).getByRole("button", { name: /^Learning/ }).textContent;
    await waitFor(() => expect(learning()).toMatch(/\d$/));
    const before = Number(learning()!.replace(/\D/g, ""));
    const keys = [keyOf(l, 0), keyOf(l, 1)];
    await user.click(within(rowOf(l, 0)).getByRole("checkbox"));
    await user.click(within(rowOf(l, 1)).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "I know them" }));
    await waitFor(() => expect(learning()).toBe(`Learning ${before - 2}`));
    for (const key of keys) expect(document.querySelector(`.wl-row[data-key="${key}"]`)).toBeNull();
  });

  it("a word chosen after Cancel stays chosen when the save ends", async () => {
    const real = createMockServices({ latencyMs: 0, native: true });
    let end = () => {};
    const { user } = setup(`${PAGE}&state=learning`, {
      markKnown: async (...a) => {
        await new Promise<void>((r) => (end = r));
        return real.markKnown(...a);
      },
    });
    const l = await list("Learning");
    await user.click(within(rowOf(l, 0)).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "I know them" }));
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    await user.click(within(rowOf(l, 2)).getByRole("checkbox"));
    act(() => end());
    expect(await screen.findByText("Marked as known")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Selection" })).toHaveTextContent("1 word");
  });

  it("after the last word of a view the focus is on the empty list's button", async () => {
    const { user } = setup(`${PAGE}&state=learning&q=duren`);
    const l = await list("Learning");
    await openCard(l);
    await has("know");
    act(() => opener(l, 0).focus());
    await user.keyboard("i");
    await waitFor(() => expect(document.querySelector(".wl-none button")).toHaveFocus());
  });

  it("an empty list has nothing to select or practice", async () => {
    const { user } = setup(`${PAGE}&q=zzzz`);
    await screen.findByText(/^No word matches/);
    await user.click(screen.getByRole("button", { name: "Menu of the word list" }));
    for (const name of ["Select all", "Practice these words"])
      expect(await screen.findByRole("menuitem", { name })).toHaveAttribute(
        "aria-disabled",
        "true",
      );
  });

  it("a held I marks nothing", async () => {
    const { services } = setup(`${PAGE}&state=learning`);
    const mark = vi.spyOn(services, "markKnown");
    const l = await list("Learning");
    await openCard(l);
    await has("know");
    act(() => opener(l, 0).focus());
    fireEvent.keyDown(opener(l, 0), { key: "i", repeat: true });
    await act(() => new Promise<void>((r) => setTimeout(r, 50)));
    expect(mark).not.toHaveBeenCalled();
    fireEvent.keyDown(opener(l, 0), { key: "i" });
    await waitFor(() => expect(mark).toHaveBeenCalledOnce());
  });

  it("a view clears the text that was chosen", async () => {
    const { user, history } = setup(PAGE);
    await list();
    await user.click(await screen.findByRole("button", { name: "From texts" }));
    const pop = await screen.findByRole("dialog", { name: "From texts" });
    await user.click(within(pop).getAllByRole("button")[0]!);
    await waitFor(() => expect(history.location.search).toMatch(/source=/));
    await user.click(screen.getByRole("button", { name: /^Known \d/ }));
    await waitFor(() => expect(history.location.search).toMatch(/state=known/));
    expect(history.location.search).not.toMatch(/source=/);
  });

  it("Due has no heads of levels, also when the words are grouped", async () => {
    setup("/words?state=due&group=level");
    await list("Due");
    expect(document.querySelector(".wl-row")).not.toBeNull();
    expect(document.querySelector(".wl-head")).toBeNull();
  });

  it("another view clears the choice on a computer", async () => {
    const { user } = setup(PAGE);
    const l = await list();
    await user.click(within(rowOf(l, 0)).getByRole("checkbox"));
    expect(screen.getByRole("region", { name: "Selection" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: /^Known \d/ }));
    await list("Known");
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
    await user.click(screen.getByRole("button", { name: /^All \d/ }));
    await list();
    expect(screen.queryByRole("region", { name: "Selection" })).toBeNull();
  });

  it("the words that failed stay chosen", async () => {
    const real = createMockServices({ latencyMs: 0, native: true });
    let n = 0;
    const { user } = setup(`${PAGE}&state=decide`, {
      markKnown: async (...a) => {
        if (n++) throw new Error("no");
        return real.markKnown(...a);
      },
    });
    const l = await list("Met while reading");
    await user.click(within(rowOf(l, 0)).getByRole("checkbox"));
    await user.click(within(rowOf(l, 1)).getByRole("checkbox"));
    await user.click(screen.getByRole("button", { name: "I know them" }));
    expect(await screen.findByText("Could not change the words")).toBeInTheDocument();
    expect(screen.getByRole("region", { name: "Selection" })).toHaveTextContent("1 word");
  });
});
