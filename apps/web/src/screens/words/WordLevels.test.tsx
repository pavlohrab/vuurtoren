/** The levels, the texts and Check your level on the new page Words. */
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { WordLevels, WordTexts } from "./WordLevels.js";

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

const services = (patch: Partial<AppServices> = {}, native = true): AppServices => ({
  ...createMockServices({ latencyMs: 0, native }),
  ...patch,
});

function app(url: string, patch: Partial<AppServices> = {}, native = true) {
  const history = createMemoryHistory({ initialEntries: [url] });
  render(<App services={services(patch, native)} history={history} />);
  return { history, user: userEvent.setup() };
}

/** A column of the computer, which no page shows yet. */
function column(patch: Partial<AppServices> = {}) {
  const props = { params: {}, setSearch: () => {}, native: true };
  const root = createRootRoute({
    component: () => (
      <>
        <WordLevels {...props} as="column" />
        <WordTexts {...props} as="column" />
      </>
    ),
  });
  const router = createRouter({ routeTree: root, history: createMemoryHistory() });
  render(
    <ServicesProvider services={services(patch)}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router as never} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
}

/** The phone's page: a computer has no chip for the level and no row Check your level. */
const phone = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("max-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
const computer = () =>
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("min-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
    onchange: null,
  }));

/** With `anki`, every known word of the demo came from Anki. */
const sources = (anki = false, rarer: { key: string; zipf: number }[] = []) => ({
  wordSources: async () => ({
    fromAnki: anki ? (await services().wordRungs()).map((r) => r.key) : [],
    rarer,
  }),
});

const text = (n: number, newTypes: number) => ({
  id: `t${n}`,
  title: `Text ${n}`,
  lang: "nl",
  createdAt: n,
  newTypes,
});
const eight = async () =>
  [0, 3, 1, 2, 4, 5, 6, 7].map((n) => text(n, n)) as Awaited<ReturnType<AppServices["listTexts"]>>;

describe("the old page, before it goes", () => {
  it("W19: rarer words are counted per group", async () => {
    computer();
    app("/words/all?layout=list&group=level", sources(false, [{ key: "zeldzaam", zipf: 2 }]));
    const head = await screen.findByRole("heading", { name: "Rarer words" });
    expect(head.parentElement).toHaveTextContent(/rarer\s*1/);
  });

  it("W20: the legend stands there only with words from Anki", async () => {
    computer();
    app("/words/all?layout=list&group=level", sources(true));
    expect(await screen.findByText("from Anki")).toBeInTheDocument();
    expect(screen.getByText("learned in Vuurtoren")).toBeInTheDocument();
  });

  it("W23: at most six texts, none without new words", async () => {
    computer();
    app("/words/all?layout=list", { listTexts: eight });
    const head = await screen.findByRole("heading", { name: "From texts" });
    const rows = within(head.parentElement!).getAllByRole("button");
    expect(rows).toHaveLength(6);
    expect(rows.map((r) => r.textContent)).not.toContain("Text 00");
  });
});

const PAGE = "/words?next=1";
const fold = () => screen.findByRole("button", { name: /^Levels/ });
const band = (name: RegExp) => screen.findByRole("button", { name });
const FIRST = /^A1 1 to 500/;
/** The first number of "3 of 500". */
const knownOn = (b: HTMLElement) =>
  Number(/([\d,]+) of/.exec(b.textContent!)![1]!.replace(",", ""));
const rowsKnown = () =>
  within(screen.getByRole("list", { name: /All words|Known/ })).queryAllByText("Known");

describe("Words: the levels", () => {
  // jsdom lays nothing out: the page is 800 px high and a row 60.
  beforeEach(() => {
    vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(800);
    vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(60);
    vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(400);
  });
  afterEach(() => vi.restoreAllMocks());

  it("the fold says how many are known", async () => {
    const { user } = app(PAGE);
    const button = await fold();
    await waitFor(() => expect(button).toHaveTextContent(/[\d,]+ known in 10 bands/));
    expect(button).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByRole("button", { name: FIRST })).toBeNull();
    button.focus();
    await user.keyboard("{Enter}");
    expect(button).toHaveAttribute("aria-expanded", "true");
    expect(await band(FIRST)).toHaveTextContent(/of 500/);
  });

  it("a second tap clears the band", async () => {
    phone();
    const { user, history } = app(PAGE);
    await user.click(await fold());
    const first = await band(FIRST);
    expect(first).toHaveAttribute("aria-pressed", "false");
    await user.click(first);
    await waitFor(() => expect(history.location.search).toMatch(/level=%221%22/));
    expect(first).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("Level: A1 1 to 500")).toBeVisible();
    await user.click(first);
    await waitFor(() => expect(history.location.search).not.toContain("level="));
    expect(first).toHaveAttribute("aria-pressed", "false");
  });

  it("a band's number is the number of its words that the list shows as Known", async () => {
    // Het: several meanings, one of them known. De: two cards. Een: known in Anki only, with no
    // word of its own in the list. Zijn: a rung on a meaning only.
    const rung = (key: string, rank: number) => ({ key, rank, credit: 1 as const, use: false });
    const word = (key: string, state: "learning" | "known", noteIds: number[] = []) => ({
      key,
      state,
      pKnown: 0.5,
      source: "app" as const,
      decks: [],
      lookups: 0,
      noteIds,
    });
    const all = [word("de", "known", [1, 2]), word("het", "learning"), word("het~it", "known")];
    app("/words?next=1&level=1", {
      words: async (o = {}) => all.filter((w) => !o.keys || o.keys.includes(w.key.split("~")[0]!)),
      wordRungs: async () => [rung("de", 1), rung("het~it", 3), rung("een", 2), rung("zijn~be", 4)],
      wordsToDecide: async () => [],
    });
    // A band from the address has the fold open.
    const first = await band(FIRST);
    await waitFor(() => expect(knownOn(first)).toBe(4));
    await waitFor(() => expect(rowsKnown()).toHaveLength(4));
  });

  it("no two labels are the same", async () => {
    const { user } = app(PAGE);
    await user.click(await fold());
    await band(FIRST);
    const labels = screen
      .getAllByRole("button", { name: /^(A1|A2|B1|B2) / })
      .map((b) => b.querySelector(".lv-name")!.textContent);
    expect(labels).toHaveLength(10);
    expect(new Set(labels).size).toBe(10);
  });

  it("rarer words and the legend from Anki stand under the bands", async () => {
    const { user } = app(PAGE, sources(true, [{ key: "zeldzaam", zipf: 2 }]));
    await user.click(await fold());
    expect(await screen.findByRole("heading", { name: "Rarer words" })).toBeVisible();
    expect(screen.getByText("from Anki")).toBeVisible();
    expect(screen.getByText("learned in Vuurtoren")).toBeVisible();
  });
});

describe("Words: Check your level and From texts", () => {
  it("Check your level opens the cards at the learner's level, also with Anki", async () => {
    phone();
    app(PAGE, {}, false);
    const row = await screen.findByRole("link", { name: /^Check your level/ });
    expect(row).toHaveTextContent("Mark the words you know already, many at once.");
    await waitFor(() => expect(row.getAttribute("href")).toMatch(/pile=level%3A\d+/));
    expect(row.getAttribute("href")).toContain("/words/sort?");
  });

  it("in a column the bands and the texts are open lists", async () => {
    column({ listTexts: eight });
    expect(await band(FIRST)).toBeVisible();
    expect(screen.queryByRole("button", { name: /^Levels/ })).toBeNull();
    expect(screen.getByRole("link", { name: "Check your level" })).toBeVisible();
    const head = screen.getByRole("heading", { name: "From texts" });
    const rows = within(head.closest("section")!).getAllByRole("button");
    expect(rows.map((r) => r.textContent)).toEqual([7, 6, 5, 4, 3, 2].map((n) => `Text ${n} ${n}`));
  });
});
