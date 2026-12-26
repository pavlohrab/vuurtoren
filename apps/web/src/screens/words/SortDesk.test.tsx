/** Sort new words on a computer: the word on the sheet, the last answers under it, and the keys. */
import userEvent from "@testing-library/user-event";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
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
    expect(on.getByRole("button", { name: "Learn it" })).toBeInTheDocument();
    expect(on.getByRole("button", { name: "I know it" })).toBeInTheDocument();
    expect(on.getByRole("radiogroup", { name: "Which words" })).toBeInTheDocument();
    expect(on.getByRole("button", { name: "Find a word" })).toBeInTheDocument();
    expect(on.getByRole("link", { name: "Words" })).toBeInTheDocument();
    expect(sheet()).toHaveTextContent(/\d+ words to go/);
    expect(last()).toBeNull();
    expect(undo()).toBeDisabled();
  });

  it("has four sets, and the parts of the levels in the menu Levels", async () => {
    const { history } = await setup();
    const user = userEvent.setup();
    const sets = () => within(screen.getByRole("radiogroup", { name: "Which words" }));
    await waitFor(() => expect(sets().getAllByRole("radio")).toHaveLength(4));
    await user.click(within(sheet()).getByRole("button", { name: "Levels" }));
    const menu = within(await screen.findByRole("dialog", { name: "Levels" }));
    expect(menu.queryByRole("link", { name: /Check your level/ })).toBeNull();
    expect(menu.queryByRole("button", { name: "Other words" })).toBeNull();
    await user.click(await menu.findByRole("button", { name: /^A2 1,001 to 1,500/ }));
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Levels" })).toBeNull());
    expect(decodeURIComponent(history.location.search)).toContain("pile=level:3");
    expect(sets().queryByRole("radio", { checked: true })).toBeNull();
    expect(
      within(sheet()).getByRole("button", { name: /^Levels ?A2 1,001 to 1,500$/ }),
    ).toBeInTheDocument();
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

  it.each([1, 2, 3])("%i changes that fail leave the row as the word is stored", async (times) => {
    const { services } = await setup();
    const first = word();
    await key("ArrowRight");
    await key("ArrowRight");
    await wait(50);
    services.undoKnown = async () => {
      await new Promise((r) => setTimeout(r, 20));
      throw new Error("disk");
    };
    const change = screen.getByRole("button", { name: new RegExp(`^${first}: `) });
    for (let i = 0; i < times; i++) fireEvent.click(change);
    expect((await screen.findAllByText("Could not change the answer"))[0]).toBeInTheDocument();
    expect(screen.queryByText("Could not undo")).toBeNull();
    await wait(100);
    expect((await services.inspectWord(lemma(first))).state).toBe("known");
    expect(rows()[1]).toBe(`${first}: Known. Change`);
  });

  it("a change of a word that was changed elsewhere since takes it out of the list", async () => {
    const { services } = await setup();
    const first = word();
    await key("ArrowRight");
    await key("ArrowRight");
    await wait(50);
    services.undoKnown = async () => false;
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${first}: `) }));
    expect(
      await screen.findByText("Could not change the answer, because you changed this word later."),
    ).toBeInTheDocument();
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

  it("a word without a sentence shows the one of the list with its English, and is saved with it", async () => {
    const [w] = (await loadStarterWords()).filter((w) => w.sentence && w.translation && w.mark);
    const base = createMockServices({ latencyMs: 0, native: true });
    const plain = await base.inspectWord("boek");
    const addToAnki = vi.fn(base.addToAnki);
    await setup({
      addToAnki,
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
    await key("ArrowLeft");
    act(() => cleanup());
    await waitFor(() => expect(addToAnki).toHaveBeenCalled());
    expect(addToAnki.mock.calls[0]![0]).toMatchObject({
      sentence: w!.sentence,
      sentenceTranslation: w!.translation,
    });
    expect(addToAnki.mock.calls[0]![0].glosses[0]).toBe(w!.gloss);
  });

  it("in the set Learning a word is kept, and in the others it is learned", async () => {
    await setup();
    const on = within(sheet());
    const says = async (left: string, other: string) => {
      expect(on.getByRole("button", { name: left })).toHaveAttribute(
        "aria-keyshortcuts",
        "ArrowLeft",
      );
      expect(on.queryByRole("button", { name: other })).toBeNull();
      expect((await card()).getAttribute("aria-label")).toContain(`, left for ${left},`);
      expect(sheet().querySelector(".word-stack-stamp--learn")).toHaveTextContent(left);
      expect(on.getByText(/^Say which words/)).toHaveTextContent(`left for “${left}”.`);
    };
    await says("Learn it", "Keep learning");
    fireEvent.click(on.getByRole("radio", { name: "Learning" }));
    await waitFor(() => expect(on.getByRole("button", { name: "Keep learning" })).toBeVisible());
    await says("Keep learning", "Learn it");
  });

  it("a changed answer is said, and the next answer after it", async () => {
    await setup();
    const said = () =>
      [...sheet().querySelectorAll('.sws [role="status"]')].map((e) => e.textContent).join("");
    const first = word();
    await key("ArrowRight");
    const second = word();
    await key("ArrowRight");
    expect(said()).toBe(`Marked as known: ${lemma(second)}. ${lemma(word())}`);
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${first}: `) }));
    expect(said()).toBe(`Marked to learn: ${lemma(first)}`);
    await wait(50);
    expect(said()).toBe(`Marked to learn: ${lemma(first)}`);
    const third = word();
    await key("ArrowLeft");
    expect(said()).toBe(`Marked to learn: ${lemma(third)}. ${lemma(word())}`);
  });

  it("with Anki a saved answer stands, and can't be changed", async () => {
    await setup({}, false);
    await key("ArrowRight");
    await key("ArrowRight");
    expect(rows()).toHaveLength(1);
    expect(within(last()!).getAllByRole("listitem")).toHaveLength(2);
  });
});
