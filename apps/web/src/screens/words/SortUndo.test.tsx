/** Undo through the answers of a visit to Sort new words, on the page. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { type ComponentProps, StrictMode } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

/** Every words-left count the page shows, in order. */
const left = vi.hoisted(() => [] as number[]);
vi.mock("@app/ui", async (importOriginal) => {
  const ui = await importOriginal<typeof import("@app/ui")>();
  return {
    ...ui,
    Count: (props: ComponentProps<typeof ui.Count>) => {
      if (props.suffix?.includes(" to go") && left.at(-1) !== props.value) left.push(props.value);
      return ui.Count(props);
    },
  };
});
beforeEach(() => void (left.length = 0));

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
/** A call that ends when the test says so. */
function gate() {
  let open!: () => void;
  const opened = new Promise<void>((r) => (open = r));
  return { open, opened };
}

const PILE = "/words/sort?pile=reading";
async function setup({ native = true, url = PILE } = {}) {
  const services: AppServices = createMockServices({ latencyMs: 0, native });
  /** What was written, in order. */
  const log: string[] = [];
  const logged = <K extends "markKnown" | "learnNext" | "addToAnki">(name: K) => {
    const run = services[name] as (...args: unknown[]) => Promise<unknown>;
    (services as unknown as Record<string, unknown>)[name] = async (...args: unknown[]) => {
      const out = await run(...args);
      log.push(`${name} ${(args[0] as { key: string }).key}`);
      return out;
    };
  };
  logged("markKnown");
  logged("learnNext");
  logged("addToAnki");
  const undoKnown = vi.spyOn(services, "undoKnown");
  const removeWord = vi.spyOn(services, "removeWord");
  const history = createMemoryHistory({ initialEntries: [url] });
  const view = render(
    <StrictMode>
      <App services={services} history={history} />
    </StrictMode>,
  );
  await waitFor(async () =>
    expect((await card()).querySelector(".word-stack-meaning")?.textContent).not.toBe(""),
  );
  const states = async (keys: string[]) =>
    Promise.all(
      keys.map(async (k) => {
        const { state, anki } = await services.inspectWord(k);
        return { state, anki };
      }),
    );
  return { services, log, undoKnown, removeWord, history, view, states };
}
const card = () => screen.findByRole("group", { name: /Swipe right/ });
const word = () =>
  document
    .querySelector(".word-stack-card:not(.word-stack-card--under) h2")!
    .textContent!.replace(/^(de|het) /, "");
const key = async (k: "ArrowRight" | "ArrowLeft") => fireEvent.keyDown(await card(), { key: k });
const undoButton = () => screen.getByRole("button", { name: "Undo", hidden: true });
const undo = () => fireEvent.click(undoButton());

/** Answers `n` cards by turns, as fast as they come; the words, in order. */
async function give(n: number) {
  const words: string[] = [];
  for (let i = 0; i < n; i++) {
    words.push(word());
    await key(i % 2 ? "ArrowLeft" : "ArrowRight");
  }
  return words;
}

describe("Undo through every answer", () => {
  it("ten quick answers and ten times Undo: each word is back, and the count goes up by one for each Undo", async () => {
    const { states, services } = await setup();
    const all = (await services.wordsToDecide()).map((w) => w.key);
    const n = Math.min(10, all.length - 1);
    expect(n).toBeGreaterThan(4);
    const before = await states(all);
    const total = left.at(-1)!;
    const words = await give(n);
    expect(new Set(words).size).toBe(n);
    for (let i = n - 1; i >= 0; i--) {
      undo();
      await waitFor(() => expect(word()).toBe(words[i]));
    }
    expect(undoButton()).toBeDisabled();
    await act(() => wait(50));
    expect(await states(all)).toEqual(before);
    // Never another number between them.
    const down = Array.from({ length: n + 1 }, (_, i) => total - i);
    expect(left).toEqual([...down, ...down.slice(0, -1).reverse()]);
  });

  it("Undo while the save runs waits for it", async () => {
    const { services, log, undoKnown } = await setup();
    const { open, opened } = gate();
    const mark = services.markKnown;
    services.markKnown = async (...a) => {
      await opened;
      return mark(...a);
    };
    const words = [word()];
    await key("ArrowRight");
    words.push(word());
    await key("ArrowRight");
    // The second is dropped, the first is still being saved.
    undo();
    expect(word()).toBe(words[1]);
    undo();
    await act(() => wait(20));
    expect(word()).toBe(words[1]);
    expect(undoKnown).not.toHaveBeenCalled();
    // An answer now would go to another card than the one that comes back.
    await key("ArrowRight");
    expect(word()).toBe(words[1]);
    open();
    await waitFor(() => expect(word()).toBe(words[0]));
    expect(log).toEqual([`markKnown ${words[0]}`]);
    expect(undoKnown).toHaveBeenCalledTimes(1);
    expect(await card()).not.toHaveAttribute("data-enter");
    // The same card takes an answer again.
    await key("ArrowRight");
    expect(word()).toBe(words[1]);
  });

  it("answers that stand are stored once and in order; those taken back are not", async () => {
    const { log, view, states } = await setup();
    const words = await give(4);
    undo();
    undo();
    await waitFor(() => expect(word()).toBe(words[2]));
    await key("ArrowRight");
    view.unmount();
    await waitFor(() => expect(log.at(-1)).toBe(`markKnown ${words[2]}`));
    const [a, b, c, d] = await states(words);
    expect([a!.state, b!.anki.status, c!.state, d!.anki.status]).toEqual([
      "known",
      "new",
      "known",
      "absent",
    ]);
    expect(log.filter((l) => l === `markKnown ${words[0]}`)).toHaveLength(1);
  });

  it("a save that fails in the middle brings its card back; the others stand and Undo goes on", async () => {
    const { services, states } = await setup();
    const mark = services.markKnown;
    let bad = "";
    const { open, opened } = gate();
    services.markKnown = async (e, o) => {
      if (e.key === bad) {
        await opened;
        throw new Error("disk full");
      }
      return mark(e, o);
    };
    const total = left.at(-1)!;
    const words: string[] = [];
    for (let i = 0; i < 4; i++) {
      words.push(word());
      if (i === 1) bad = word();
      await key("ArrowRight");
    }
    open();
    expect(await screen.findByText("Could not mark the word as known")).toBeVisible();
    await waitFor(() => expect(word()).toBe(bad));
    expect(left.at(-1)).toBe(total - 3);
    for (let i = 0; i < 3; i++) undo();
    await waitFor(() => expect(left.at(-1)).toBe(total));
    expect((await states(words)).map((s) => s.state)).not.toContain("known");
    expect(undoButton()).toBeDisabled();
  });

  it("an Undo that fails says so and can be pressed again", async () => {
    const { undoKnown } = await setup();
    const [first] = await give(1);
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    const second = word();
    await key("ArrowLeft");
    undo();
    undoKnown.mockRejectedValueOnce(new Error("disk full"));
    undo();
    expect(await screen.findByText("Could not undo")).toBeVisible();
    expect(word()).toBe(second);
    expect(undoButton()).toBeEnabled();
    undo();
    await waitFor(() => expect(word()).toBe(first));
  });

  it("a word changed since stays away, and the count with it", async () => {
    const { undoKnown } = await setup();
    const total = left.at(-1)!;
    const words = await give(3);
    undo();
    undoKnown.mockResolvedValueOnce(false);
    undo();
    undo();
    await waitFor(() => expect(undoKnown).toHaveBeenCalled());
    await waitFor(() => expect(undoButton()).toBeDisabled());
    await act(() => wait(30));
    // The page says so, and does not ask for another try.
    expect(screen.getByText("Could not undo")).toBeVisible();
    expect(screen.queryByText(/Try again/)).toBeNull();
    // The second came back, the first did not.
    expect(word()).toBe(words[1]);
    expect(left.at(-1)).toBe(total - 1);
  });

  it("leaving after Undo saves nothing", async () => {
    const { log, view, states } = await setup();
    const words = await give(3);
    for (let i = 0; i < 3; i++) undo();
    view.unmount();
    await wait(50);
    expect((await states(words)).map((s) => s.anki.status)).toEqual(["absent", "absent", "absent"]);
    expect(log.filter((l) => l.endsWith(` ${words[2]}`))).toEqual([]);
  });

  it("the app hidden saves the answer once, and Undo still takes it back", async () => {
    const { log, states } = await setup();
    const [first] = await give(1);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    hidden.mockRestore();
    await waitFor(() => expect(log).toEqual([`markKnown ${first}`]));
    await act(() => wait(20));
    expect(undoButton()).toBeEnabled();
    undo();
    await waitFor(() => expect(word()).toBe(first));
    expect((await states([first!]))[0]!.anki.status).toBe("absent");
  });

  it("in another set, Undo goes back to the set of the answer", async () => {
    const { history } = await setup();
    const [first] = await give(1);
    fireEvent.click(screen.getByRole("radio", { name: "Learning" }));
    await waitFor(() => expect(history.location.search).toContain("learning"));
    undo();
    await waitFor(() => expect(word()).toBe(first));
    expect(screen.getByRole("radio", { name: "Met while reading" })).toBeChecked();
    expect(history.location.search).toContain("reading");
  });

  it("after Undo the word's entry is the one from before its answer, at once", async () => {
    const { services } = await setup();
    // Its details stay open, so the word is read again once its answer is saved.
    fireEvent.keyDown(await card(), { key: "Enter" });
    await act(() => wait(20));
    const [first] = await give(1);
    const hidden = vi.spyOn(document, "visibilityState", "get").mockReturnValue("hidden");
    act(() => void document.dispatchEvent(new Event("visibilitychange")));
    hidden.mockRestore();
    await waitFor(async () => expect((await services.inspectWord(first!)).state).toBe("known"));
    await act(() => wait(20));
    // Reading it again takes long: until then the next answer goes by what is shown.
    const { opened } = gate();
    const read = services.inspectWord;
    services.inspectWord = async (k) => {
      await opened;
      return read(k);
    };
    const saved: string[] = [];
    services.markKnown = async (e) => {
      saved.push(`${e.key} ${e.anki.status}`);
      return {};
    };
    undo();
    await waitFor(() => expect(word()).toBe(first));
    // On Sort's card: the word's own card, still open, says it too.
    expect(within(await card()).getByText("Not in your words")).toBeVisible();
    await key("ArrowRight");
    await key("ArrowRight");
    await waitFor(() => expect(saved).toEqual([`${first} absent`]));
  });

  it("after the last Undo the focus is on the card, and after another one on the button", async () => {
    await setup();
    await give(2);
    undoButton().focus();
    undo();
    await act(() => wait(20));
    expect(undoButton()).toHaveFocus();
    undo();
    await waitFor(() => expect(undoButton()).toBeDisabled());
    await waitFor(async () => expect(await card()).toHaveFocus());
  });

  it("the last word answered by key: the focus is on Undo", async () => {
    await setup();
    const n = left.at(-1)!;
    (await card()).focus();
    await give(n);
    await waitFor(() => expect(undoButton()).toHaveFocus());
  });

  it("the buttons name their keys", async () => {
    await setup();
    const keys = (name: string) =>
      screen.getByRole("button", { name }).getAttribute("aria-keyshortcuts");
    expect([keys("Learn it"), keys("I know it")]).toEqual(["ArrowLeft", "ArrowRight"]);
  });

  it.each(["level:0", "level:99"])("an address with %s opens the learner's level", async (pile) => {
    await setup({ url: `/words/sort?pile=${pile}` });
    expect(screen.queryByText("All new words are sorted.")).toBeNull();
    expect(screen.getByRole("radio", { checked: true })).toHaveTextContent(/^(A1|A2|B1|B2)$/);
  });

  it("no set stands as chosen while the learner's level is not known yet", async () => {
    const services = createMockServices({ latencyMs: 0, native: true });
    const { open, opened } = gate();
    const goal = services.wordsGoal;
    services.wordsGoal = async () => {
      await opened;
      return goal();
    };
    const history = createMemoryHistory({ initialEntries: ["/words/sort"] });
    render(<App services={services} history={history} />);
    await screen.findByRole("radio", { name: "Met while reading" });
    expect(screen.queryByRole("radio", { checked: true })).toBeNull();
    open();
    expect(await screen.findByRole("radio", { checked: true })).toBeVisible();
  });

  it("with Anki only the unsaved answer", async () => {
    const { log } = await setup({ native: false });
    const words = await give(2);
    await waitFor(() => expect(log).toEqual([`markKnown ${words[0]}`]));
    expect(undoButton()).toBeEnabled();
    undo();
    expect(word()).toBe(words[1]);
    expect(undoButton()).toBeDisabled();
  });
});

it("tells a screen reader the next word after an answer, and the word that Undo brought back", async () => {
  await setup();
  const said = () => screen.getByRole("status");
  const nl = () => [...said().querySelectorAll('[lang="nl"]')].map((e) => e.textContent);
  const first = word();
  await key("ArrowRight");
  await waitFor(() => expect(word()).not.toBe(first));
  const second = word();
  expect(said()).toHaveTextContent(`Marked as known: ${first}. ${second}`);
  expect(nl()).toEqual([first, second]);
  await key("ArrowLeft");
  await waitFor(() => expect(word()).not.toBe(second));
  const third = word();
  expect(said()).toHaveTextContent(`Kept for learning: ${second}. ${third}`);
  // One answer that waits, then one that is saved already.
  for (const back of [second, first]) {
    undo();
    await waitFor(() => expect(word()).toBe(back));
    await waitFor(() => expect(said().textContent).toBe(back));
    expect(nl()).toEqual([back]);
  }
});
