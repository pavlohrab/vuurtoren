/** The levels, the texts and Check your level on the new page Words. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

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
}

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
