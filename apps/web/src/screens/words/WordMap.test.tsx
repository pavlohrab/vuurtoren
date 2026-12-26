/** The picture of the 5,000 words on a computer: the squares, the card beside it and the keys. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";

beforeAll(async () => {
  await import("./WordMap.js");
});

let computer = true;
beforeEach(() => {
  computer = true;
  document.documentElement.style.fontSize = "14.5px";
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: computer === q.includes("min-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
  }));
  // jsdom lays nothing out: a page of 800 px high with 760 px for the picture, from its corner.
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(760);
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(1128);
  Element.prototype.scrollIntoView = () => {};
});
afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

function setup(url = "/words/map", patch: Partial<AppServices> = {}, before: string[] = []) {
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, native: true }),
    ...patch,
  };
  const history = createMemoryHistory({ initialEntries: [...before, url] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}
const SLOW = { timeout: 5_000 };
const picture = () =>
  screen.findByRole("listbox", { name: /^The [\d,]+ most common Dutch words, by level$/ }, SLOW);
const here = () => screen.getByRole("option").textContent!.replace(/\s+/g, " ").trim();
const card = () => screen.queryByRole("complementary", { name: "Card of the word" });
const back = () =>
  within(document.querySelector<HTMLElement>(".k-psheet")!).getByRole("link", { name: "Words" });
const button = (name: string | RegExp) =>
  waitFor(() => {
    const b = within(card()!).getByRole("button", { name });
    expect(b).toBeEnabled();
    return b;
  }, SLOW);
const later = () => act(() => new Promise((r) => setTimeout(r, 320)));

describe("the picture", () => {
  it("says how many words are known, and has the card of a word open", async () => {
    const { user } = setup();
    await picture();
    const title = await screen.findByRole("heading", { level: 1, name: /^[\d,]+ words known$/ });
    const [known] = title.textContent!.split(" ");
    // The first word that is still to learn.
    expect(here()).toMatch(/\. Not in your words, A1\.$/);
    expect(within(card()!).getByRole("heading", { level: 2 })).toBeVisible();
    for (const name of ["Known", "Learning", "Not yet"])
      expect(screen.getAllByText(name)[0]).toBeInTheDocument();
    // The number is the one of the filter Known in Words, with the words that have no square.
    await user.click(back());
    const views = await screen.findByRole("group", { name: "Show" }, SLOW);
    await waitFor(
      () =>
        expect(within(views).getByRole("button", { name: /^Known/ })).toHaveTextContent(
          `Known ${known}`,
        ),
      SLOW,
    );
  });

  it("a word that is learned has half a square, so the three differ without their colors", async () => {
    const drawn: { fill: string; y: number; height: number }[] = [];
    const g = {
      fillStyle: "",
      fillRect(_x: number, y: number, _w: number, height: number) {
        drawn.push({ fill: this.fillStyle, y, height });
      },
    };
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(g as never);
    const of = window.getComputedStyle.bind(window);
    vi.spyOn(window, "getComputedStyle").mockImplementation((el, pseudo) => {
      const style = of(el, pseudo);
      if (!(el instanceof HTMLCanvasElement)) return style;
      return { getPropertyValue: (name: string) => name } as CSSStyleDeclaration;
    });
    setup();
    await picture();
    // Each time the picture is drawn, its last words come last.
    const last = (color: number) => drawn.findLast((d) => d.fill === `--wmap-${color}`)!;
    const side = last(0).height;
    expect(last(2).height).toBe(side);
    expect(last(1).height).toBeGreaterThan(side * 0.4);
    expect(last(1).height).toBeLessThan(side * 0.7);
  });

  it("the label under the mouse says the state too", async () => {
    setup("/words/map?word=kaas");
    // jsdom's own pointer event has no place and no kind.
    fireEvent(
      await picture(),
      Object.assign(new MouseEvent("pointermove", { bubbles: true, clientX: 1, clientY: 1 }), {
        pointerType: "mouse",
      }),
    );
    const [first] = await loadStarterWords();
    const tip = document.querySelector(".wmap-tip")!;
    expect(tip).toHaveTextContent(first!.word);
    expect(tip).toHaveTextContent(/(Known|Learning|Met while reading|Ignored|Not in your words)$/);
  });

  it("a click opens the word of the square, and the address has it", async () => {
    const { history } = setup();
    fireEvent.click(await picture(), { clientX: 1, clientY: 1 });
    const [first] = await loadStarterWords();
    const name = [first!.article, first!.word].filter(Boolean).join(" ");
    expect(within(card()!).getByRole("heading", { level: 2, name })).toBeVisible();
    expect(card()).toHaveTextContent("A1, word 1 of 4,930");
    await waitFor(() => expect(history.location.href).toBe(`/words/map?word=${first!.word}`));
    expect(history.length).toBe(1);
    expect(screen.getByRole("link", { name: "Open its card in Words" })).toHaveAttribute(
      "href",
      `/words?word=${first!.word}`,
    );
  });

  it("says how many words have no square, and leads to them in Words", async () => {
    const { user, history } = setup();
    await picture();
    const line = await screen.findByText(/^\d+ of your words are not in this picture\./, {}, SLOW);
    const count = Number(/^\d+/.exec(line.textContent!)![0]);
    await user.click(within(line).getByRole("link", { name: "Open them in Words" }));
    await waitFor(() => expect(history.location.href).toBe("/words?level=other"));
    const list = await screen.findByRole("list", { name: "All words" }, SLOW);
    const [row] = within(list).getAllByRole("listitem");
    expect(Number(row!.getAttribute("aria-setsize"))).toBe(count);
  });

  it("the word in the address is the one on the card", async () => {
    setup("/words/map?word=kaas");
    await picture();
    expect(within(card()!).getByRole("heading", { level: 2, name: "de kaas" })).toBeVisible();
  });
});

describe("the card", () => {
  it("I know it changes the square after the levels are read again, and Undo brings it back", async () => {
    setup();
    await picture();
    const was = here();
    expect(was).toContain("Not in your words");
    fireEvent.click(await button("I know it"));
    await waitFor(() => expect(here()).toMatch(/\. Known, /), SLOW);
    await later();
    fireEvent.click(await button("Undo"));
    await waitFor(() => expect(here()).toBe(was), SLOW);
  });

  it("closes with Escape and opens again with Enter, and Back closes it too", async () => {
    const { history, user } = setup("/words/map?word=kaas");
    const pic = await picture();
    await user.click(within(card()!).getByRole("button", { name: "Close the card" }));
    expect(card()).toBeNull();
    expect(pic).toHaveFocus();
    await waitFor(() => expect(history.location.href).toBe("/words/map"));
    await user.keyboard("{Enter}");
    expect(within(card()!).getByRole("heading", { level: 2 })).toHaveFocus();
    await waitFor(() => expect(history.location.href).toBe("/words/map?word=kaas"));
    act(() => history.back());
    await waitFor(() => expect(card()).toBeNull());
    expect(history.location.href).toBe("/words/map");
    pic.focus();
    await user.keyboard("{Enter}{Escape}");
    await waitFor(() => expect(card()).toBeNull());
    expect(pic).toHaveFocus();
    await waitFor(() => expect(history.location.href).toBe("/words/map"));
  });
});

it("the keys go over the picture, and A and I press the card's buttons", async () => {
  const { user } = setup("/words/map?word=kaas");
  const pic = await picture();
  pic.focus();
  const list = await loadStarterWords();
  await user.keyboard("{Control>}{Home}{/Control}");
  expect(here()).toContain(list[0]!.word);
  expect(pic).toHaveAttribute("aria-activedescendant", screen.getByRole("option").id);
  await user.keyboard("{ArrowRight}");
  expect(here()).toContain(list[1]!.word);
  await user.keyboard("{PageDown}");
  expect(here()).toMatch(/, A2\.$/);
  await button("I know it");
  await user.keyboard("i");
  await waitFor(() => expect(here()).toMatch(/\. Known, A2/), SLOW);
});

describe("the ways in and out", () => {
  it("while the arrows walk the picture, the card's state is not said a second time", async () => {
    const { user } = setup();
    const pic = await picture();
    const state = () => within(card()!).getByRole("status");
    await button("I know it");
    act(() => pic.focus());
    expect(state()).toHaveAttribute("aria-live", "off");
    await user.keyboard("{ArrowRight}");
    expect(state()).toHaveAttribute("aria-live", "off");
    // An answer from the picture is said.
    await button("I know it");
    await user.keyboard("i");
    await waitFor(() => expect(state()).not.toHaveAttribute("aria-live"), SLOW);
    await user.keyboard("{ArrowRight}");
    expect(state()).toHaveAttribute("aria-live", "off");
    act(() => pic.blur());
    expect(state()).not.toHaveAttribute("aria-live");
  });

  it("leads back to Words", async () => {
    const { history, user } = setup();
    await picture();
    await user.click(back());
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
  });

  it("gives back the filter of Words, also after a card was closed and opened", async () => {
    const { history, user } = setup("/words?state=learning&group=none");
    await user.click(await screen.findByRole("link", { name: /^Words for .+ of/ }, SLOW));
    const pic = await picture();
    // The first card closes without a step, and the next one is a step of the history.
    await user.keyboard("{Escape}");
    await waitFor(() => expect(card()).toBeNull());
    pic.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.state.__TSR_index).toBe(2));
    await user.click(back());
    await waitFor(() => expect(history.location.pathname).toBe("/words"));
    expect(history.location.href).toBe("/words?state=learning&group=none");
    expect(history.location.state.__TSR_index).toBe(0);
  });

  it("a phone gets Words", async () => {
    computer = false;
    const { history } = setup();
    await waitFor(() => expect(history.location.pathname).toBe("/words"), SLOW);
  });
});

describe("the states", () => {
  it("says that it loads", async () => {
    setup("/words/map", { wordRungs: () => new Promise(() => {}) });
    expect(await screen.findByRole("status", { name: "Loading your words" }, SLOW)).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "The 5,000 words" })).toBeVisible();
  });

  it("says that it failed, and Try again reads it again", async () => {
    const good = createMockServices({ latencyMs: 0, native: true });
    let fail = true;
    const { user } = setup("/words/map", {
      wordRungs: () => (fail ? Promise.reject(new Error("no")) : good.wordRungs()),
    });
    expect(await screen.findByText("Your words could not be loaded.", {}, SLOW)).toBeVisible();
    expect(screen.queryByRole("listbox")).toBeNull();
    fail = false;
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await picture();
    expect(screen.queryByText("Your words could not be loaded.")).toBeNull();
  });

  it("with words in Anki it says where they are studied, and has no goal", async () => {
    setup("/words/map", createMockServices({ latencyMs: 0, native: false }));
    await picture();
    expect(
      await screen.findByText("You study your cards in Anki. Words you add go to your Anki deck."),
    ).toBeVisible();
    expect(screen.queryByText(/^You still have/)).toBeNull();
  });
});
