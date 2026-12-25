/** Sort new words on a computer: the word on the sheet, the last answers under it, and the keys. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { starterKey } from "@app/anki";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import { loadStarterWords } from "../../services/starterWords.js";
import type { AppServices } from "../../services/types.js";

beforeEach(() => {
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("min-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.animate = () =>
    ({ cancel() {}, finish() {}, onfinish: null, oncancel: null }) as unknown as Animation;
});
afterEach(() => {
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
});

const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
const sheet = () => document.querySelector<HTMLElement>(".k-psheet")!;
const card = () => screen.findByRole("group", { name: /Swipe right/ });
const word = () => sheet().querySelector(".word-stack-word")!.textContent!;
const lemma = (w: string) => w.replace(/^(de|het) /, "");
const key = async (k: string) => fireEvent.keyDown(await card(), { key: k });
const toGo = () => Number.parseInt(document.querySelector(".word-stack-count")!.textContent!, 10);
const last = () => screen.queryByRole("region", { name: "Your last answers" });
const rows = () =>
  within(last()!)
    .getAllByRole("button", { name: /\. Change$/ })
    .map((b) => b.getAttribute("aria-label"));
const undo = () => screen.queryByRole("button", { name: "Undo" });

async function setup(patch: Partial<AppServices> = {}, native = true) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0, native }), ...patch };
  const history = createMemoryHistory({ initialEntries: ["/words/sort?pile=reading"] });
  render(<App services={services} history={history} />);
  await card();
  await waitFor(() =>
    expect(sheet().querySelector(".word-stack-meaning")!.textContent).not.toBe(""),
  );
  return { services, history };
}

describe("Sort new words on a computer", () => {
  it("has the word, its answers, the sets, the count and the search on the sheet", async () => {
    await setup();
    const on = within(sheet());
    expect(on.getByRole("heading", { level: 1, name: "Sort new words" })).toBeInTheDocument();
    expect(on.getByRole("button", { name: "Keep learning" })).toBeInTheDocument();
    expect(on.getByRole("button", { name: "I know it" })).toBeInTheDocument();
    expect(on.getByRole("radiogroup", { name: "Which words" })).toBeInTheDocument();
    expect(on.getByRole("button", { name: "Find a word" })).toBeInTheDocument();
    expect(on.getByRole("link", { name: "Words" })).toBeInTheDocument();
    expect(sheet()).toHaveTextContent(/\d+ words to go/);
    expect(last()).toBeNull();
    expect(undo()).toBeDisabled();
  });

  it("each fast key counts for the word that was seen; Z takes them back", async () => {
    await setup();
    const total = toGo();
    const seen: string[] = [];
    for (const k of ["ArrowRight", "ArrowLeft", "ArrowRight"]) {
      seen.push(word());
      await key(k);
    }
    expect(rows()).toEqual([
      `${seen[2]}: Known. Change`,
      `${seen[1]}: New. Change`,
      `${seen[0]}: Known. Change`,
    ]);
    expect(toGo()).toBe(total - 3);
    for (let i = 2; i >= 0; i--) {
      fireEvent.keyDown(document.body, { key: "z" });
      await waitFor(() => expect(word()).toBe(seen[i]));
    }
    expect(toGo()).toBe(total);
    expect(last()).toBeNull();
  });

  it("an answer that waits is changed before it is saved", async () => {
    const { services } = await setup();
    const known = vi.spyOn(services, "markKnown");
    const first = word();
    await key("ArrowRight");
    fireEvent.click(screen.getByRole("button", { name: /\. Change$/ }));
    expect(rows()).toEqual([`${first}: New. Change`]);
    await key("ArrowRight");
    await wait(50);
    expect(known).not.toHaveBeenCalled();
    expect((await services.inspectWord(lemma(first))).state).not.toBe("known");
  });

  it("a saved answer is changed to the other one and back, and Undo takes it back", async () => {
    const { services } = await setup();
    const first = word();
    const state = async () => (await services.inspectWord(lemma(first))).state;
    const before = await state();
    const total = toGo();
    await key("ArrowRight");
    await key("ArrowLeft");
    await waitFor(async () => expect(await state()).toBe("known"));
    const change = () =>
      fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${first}: `) }));
    change();
    await waitFor(async () => expect(await state()).not.toBe("known"));
    expect(rows()[1]).toBe(`${first}: New. Change`);
    change();
    await waitFor(async () => expect(await state()).toBe("known"));
    expect(toGo()).toBe(total - 2);
    fireEvent.click(undo()!);
    fireEvent.click(undo()!);
    await waitFor(() => expect(word()).toBe(first));
    expect(await state()).toBe(before);
    expect(toGo()).toBe(total);
  });

  it("a change that can't be saved brings the word back", async () => {
    const { services } = await setup();
    const first = word();
    const total = toGo();
    await key("ArrowLeft");
    await key("ArrowLeft");
    await wait(50);
    services.markKnown = async () => {
      throw new Error("disk");
    };
    delete services.keepKnown;
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${first}: `) }));
    await waitFor(() => expect(word()).toBe(first));
    expect(await screen.findByText("Could not mark the word as known")).toBeInTheDocument();
    expect(toGo()).toBe(total - 1);
    expect(rows()).toHaveLength(1);
  });

  it("a save that fails brings the word back, and the next answer is for that word", async () => {
    const { services } = await setup();
    const mark = services.markKnown;
    delete services.keepKnown;
    services.markKnown = async () => {
      services.markKnown = mark;
      throw new Error("disk");
    };
    const first = word();
    await key("ArrowRight");
    await key("ArrowRight");
    await waitFor(() => expect(word()).toBe(first));
    expect(rows()).toHaveLength(1);
    await key("ArrowRight");
    expect(rows()[0]).toBe(`${first}: Known. Change`);
  });

  it("the last word by a button: the end is said, and the focus is on Undo", async () => {
    const base = createMockServices({ latencyMs: 0, native: true });
    await setup({ wordsToDecide: async (o) => (await base.wordsToDecide(o)).slice(0, 1) });
    expect(toGo()).toBe(1);
    await wait(120);
    const go = screen.getByRole("button", { name: "I know it" });
    go.focus();
    fireEvent.click(go);
    expect(await screen.findByText("No words here")).toBeInTheDocument();
    await waitFor(() => expect(undo()).toHaveFocus());
    fireEvent.click(undo()!);
    await waitFor(async () => expect(await card()).toHaveFocus());
  });

  it("a word without a sentence shows the one of the list with its English", async () => {
    const [w] = (await loadStarterWords()).filter((w) => w.sentence && w.translation && w.mark);
    const base = createMockServices({ latencyMs: 0, native: true });
    const plain = await base.inspectWord("boek");
    await setup({
      wordsToDecide: async () => [{ ...(await base.wordsToDecide())[0]!, key: starterKey(w!) }],
      inspectWord: async (key) => ({
        ...plain,
        key,
        lemma: w!.word,
        sentence: "",
        anki: { ...plain.anki, status: "absent", noteIds: [], cardIds: [] },
      }),
    });
    await waitFor(() => expect(sheet()).toHaveTextContent(w!.translation!));
    expect(sheet().querySelector(".word-stack-sentence")).toHaveTextContent(w!.sentence!);
  });

  it("with Anki a saved answer stands, and can't be changed", async () => {
    await setup({}, false);
    await key("ArrowRight");
    await key("ArrowRight");
    expect(rows()).toHaveLength(1);
    expect(within(last()!).getAllByRole("listitem")).toHaveLength(2);
  });
});
