/** The word card over the reader's page: what opens it, what closes it and what it leaves alone. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { LONG_PRESS_MS } from "../../platform/useLongPress.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";
import { fakePhoneSheet, flowWord } from "./fakeFlowLayout.js";

const pulse = vi.hoisted(() => vi.fn());
vi.mock("./savedPulse.js", () => ({ pulseSaved: pulse }));
const SLOW = { timeout: 5000 };
beforeAll(() => import("../ReaderPage.js"), 30_000);
beforeEach(() => {
  localStorage.clear();
  localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
});
afterEach(() => vi.unstubAllGlobals());

async function open(text = "t-utrecht", wrap?: (s: AppServices) => AppServices, native = false) {
  const base = createMockServices({ latencyMs: 0, native });
  const services = wrap ? wrap(base) : base;
  const inspect = vi.fn(services.inspect);
  const history = createMemoryHistory({ initialEntries: [`/read/${text}`] });
  render(<App services={{ ...services, inspect }} history={history} />);
  await waitFor(() => expect(document.querySelector(".scroll-flow .k-tok")).not.toBeNull(), SLOW);
  return { inspect };
}
const sheet = () => document.querySelector('.k-sheet[data-state="open"]');
const shows = () => document.querySelector(".k-wc-pane:not([inert]) h2")?.textContent;
const cardOf = (name: RegExp) => waitFor(() => expect(shows()).toMatch(name), SLOW);
const wait = (ms: number) => act(() => new Promise<void>((r) => setTimeout(r, ms)));
/** A finger down on the word and up again after `ms`, with the click a browser then sends. */
async function press(el: HTMLElement, ms: number) {
  const at = { bubbles: true, isPrimary: true, button: 0, pointerId: 1, pointerType: "touch" };
  const send = (name: string) => {
    const e = new MouseEvent(name, at);
    for (const [k, v] of Object.entries(at))
      if (!(k in e)) Object.defineProperty(e, k, { value: v });
    fireEvent(el, e);
  };
  send("pointerdown");
  await wait(ms);
  send("pointerup");
  fireEvent.click(el);
}

describe("the word card over the text", () => {
  it("a hold at the peek selects and counts no lookup, and the card closes", async () => {
    fakePhoneSheet();
    const { inspect } = await open();
    await userEvent.click(flowWord("trein"));
    await cardOf(/trein/);
    expect(sheet()).not.toBeNull();
    expect(inspect).toHaveBeenCalledTimes(1);
    const back = vi.spyOn(flowWord("trein"), "focus");
    await press(flowWord("neemt"), LONG_PRESS_MS + 50);
    expect(await screen.findByRole("dialog", { name: "Selection" }, SLOW)).toBeInTheDocument();
    expect(inspect).toHaveBeenCalledTimes(1);
    expect(sheet()).toBeNull();
    expect(document.querySelector('[data-selected="true"]')).toBeNull();
    // Once: the closing sheet. The page does not send the focus to the word after it.
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("a hold that ends early, or moves, leaves the card", async () => {
    fakePhoneSheet();
    const { inspect } = await open();
    await userEvent.click(flowWord("trein"));
    await cardOf(/trein/);
    const el = flowWord("neemt");
    fireEvent.pointerDown(el, { isPrimary: true, button: 0, clientX: 0, clientY: 0 });
    fireEvent.pointerMove(el, { clientX: 0, clientY: 12 });
    await wait(LONG_PRESS_MS + 50);
    expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull();
    expect(sheet()).not.toBeNull();
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("a tap on plain text closes the card and reaches nothing under it", async () => {
    fakePhoneSheet();
    const { inspect } = await open();
    await userEvent.click(flowWord("trein"));
    await cardOf(/trein/);
    const seen = vi.fn();
    const lift = document.querySelector(".scroll-lift")!;
    lift.addEventListener("click", seen);
    fireEvent.click(lift);
    await waitFor(() => expect(sheet()).toBeNull());
    expect(seen).not.toHaveBeenCalled();
    expect(flowWord("trein")).toHaveFocus();
    expect(inspect).toHaveBeenCalledTimes(1);
  });

  it("a second word at the peek loads with one lookup, and a late answer for the first is dropped", async () => {
    fakePhoneSheet();
    let late: () => void = () => {};
    const { inspect } = await open("t-utrecht", (s) => ({
      ...s,
      inspect: async (id, i) => {
        if (i === Number(flowWord("trein").dataset["i"]))
          await new Promise<void>((r) => (late = r));
        return s.inspect(id, i);
      },
    }));
    await userEvent.click(flowWord("neemt"));
    await cardOf(/nemen/);
    await screen.findByRole("button", { name: "I know it" }, SLOW);
    await userEvent.click(flowWord("trein"));
    // While the next word loads, nothing of the one before stands on the card.
    expect(shows() ?? "").not.toMatch(/nemen/);
    expect(screen.queryByRole("button", { name: "I know it" })).toBeNull();
    await userEvent.click(flowWord("grachten"));
    await cardOf(/gracht/);
    await screen.findByRole("button", { name: "I know it" }, SLOW);
    await act(async () => late());
    await wait(50);
    expect(shows()).toMatch(/gracht/);
    expect(inspect).toHaveBeenCalledTimes(3);
  });

  it("the line under the word says the form and that it is a verb", async () => {
    await open();
    await userEvent.click(flowWord("neemt"));
    await cardOf(/nemen/);
    await waitFor(() =>
      expect(document.querySelector(".wc-form")).toHaveTextContent(
        "neemt … mee (present, ze), verb",
      ),
    );
  });

  it("Show in the text closes the card on a computer too, and shows the chip", async () => {
    await open("t-regen");
    await userEvent.click(flowWord("bel"));
    await cardOf(/opbellen/);
    await userEvent.click(
      (await screen.findAllByRole("button", { name: /^Show in the text: / }, SLOW))[0]!,
    );
    await waitFor(() =>
      expect(document.querySelector(".inspector-panel")).toHaveAttribute("inert"),
    );
    expect(screen.getByRole("group", { name: "Show grammar" })).toBeInTheDocument();
  });

  it("I know it changes the word on the page at once, and the card says it with no toast", async () => {
    pulse.mockClear();
    await open("t-utrecht", undefined, true);
    await userEvent.click(flowWord("grachten"));
    await cardOf(/gracht/);
    expect(flowWord("grachten")).not.toHaveAttribute("data-label", "known");
    await userEvent.click(await screen.findByRole("button", { name: "I know it" }, SLOW));
    await waitFor(() => expect(flowWord("grachten")).toHaveAttribute("data-label", "known"));
    expect(await screen.findByText(/, marked just now$/)).toBeInTheDocument();
    expect(screen.queryByText(/^Marked as known/)).toBeNull();
    expect(screen.getByRole("button", { name: "Undo" })).toBeInTheDocument();
    expect(pulse).not.toHaveBeenCalled();
  });

  it.each([false, true])(
    "Learn pulses the saved word, and no other that was tapped while it saved (%s)",
    async (away) => {
      pulse.mockClear();
      let land: () => void = () => {};
      await open(
        "t-utrecht",
        (s) => ({
          ...s,
          addToAnki: async (...a) => {
            await new Promise<void>((r) => (land = r));
            return s.addToAnki(...a);
          },
        }),
        true,
      );
      await userEvent.click(flowWord("grachten"));
      await cardOf(/gracht/);
      await userEvent.click(await screen.findByRole("button", { name: /^(Add to|Learn)/ }, SLOW));
      if (away) {
        await userEvent.click(flowWord("trein"));
        await cardOf(/trein/);
        await screen.findByRole("button", { name: "I know it" }, SLOW);
      }
      await act(async () => land());
      await wait(100);
      if (away) expect(pulse).not.toHaveBeenCalled();
      else expect(pulse).toHaveBeenCalledWith(flowWord("grachten"));
    },
  );

  it.each([
    [/^(Add to|Learn)/, /^Could not add .*: gracht$/],
    [/^I know it$/, /^Could not mark the word as known: gracht$/],
  ])("a save that fails (%s) says so, and the word and its buttons stay", async (name, title) => {
    pulse.mockClear();
    const fail = () => Promise.reject(new Error("no connection"));
    await open("t-utrecht", (s) => ({ ...s, addToAnki: fail, markKnown: fail }), true);
    await userEvent.click(flowWord("grachten"));
    await cardOf(/gracht/);
    const before = flowWord("grachten").getAttribute("data-label");
    await userEvent.click(await screen.findByRole("button", { name }, SLOW));
    expect(await screen.findByText(title, {}, SLOW)).toBeInTheDocument();
    expect(screen.getByRole("button", { name })).toBeEnabled();
    expect(flowWord("grachten").getAttribute("data-label")).toBe(before);
    expect(pulse).not.toHaveBeenCalled();
  });

  describe("the word's state on the card and in the text", () => {
    type Label = ReturnType<typeof flowWord>["dataset"][string];
    const label = (): Label => flowWord("grachten").dataset["label"];
    /** The text as the service plans it: the word has the label that `now` says, when it says one. */
    const planned = (s: AppServices, now: () => "gloss" | null): AppServices => ({
      ...s,
      getReading: async (id) => {
        const v = await s.getReading(id);
        const to = now();
        return v && to
          ? {
              ...v,
              plans: v.plans.map((p) => ({
                ...p,
                tokens: p.tokens.map((t) => (t.key === "gracht" ? { ...t, label: to } : t)),
              })),
            }
          : v;
      },
    });
    const press = async (name: RegExp) => {
      // A press right after another counts as its double tap.
      await wait(550);
      await userEvent.click(await screen.findByRole("button", { name }, SLOW));
    };

    it("a word you marked says so while the app does not know yet where the cards are", async () => {
      await open(
        "t-utrecht",
        (s) => ({
          ...s,
          reviewOverview: () => new Promise(() => {}),
          inspect: async (id, i) => {
            const e = await s.inspect(id, i);
            const anki = {
              ...e.anki,
              status: "review" as const,
              detail: "In review · due in 28 days",
            };
            return { ...e, state: "known", anki: { ...anki, knownByYou: true } };
          },
        }),
        true,
      );
      await userEvent.click(flowWord("grachten"));
      await cardOf(/gracht/);
      expect(await screen.findByRole("button", { name: "Learn it again" }, SLOW)).toBeEnabled();
      expect(screen.getByText(/, marked by you/)).toBeInTheDocument();
    });

    it("Learn it again gives the word the color of the text planned after it", async () => {
      let again = false;
      await open(
        "t-utrecht",
        (s) => ({
          ...planned(s, () => (again ? "gloss" : null)),
          relearnWord: async (e) => {
            await s.relearnWord!(e);
            again = true;
          },
          inspect: async (id, i) => {
            const e = await s.inspect(id, i);
            return e.state === "known" ? { ...e, anki: { ...e.anki, knownByYou: true } } : e;
          },
          markKnown: async (e, o) => {
            await s.markKnown(e, o);
            return {};
          },
        }),
        true,
      );
      await userEvent.click(flowWord("grachten"));
      await cardOf(/gracht/);
      await press(/^I know it$/);
      await waitFor(() => expect(label()).toBe("known"));
      await press(/^Learn it again$/);
      await screen.findByRole("button", { name: "I know it" }, SLOW);
      await waitFor(() => expect(label()).toBe("gloss"));
      await wait(100);
      expect(label()).toBe("gloss");
    });

    it.each([/^Undo$/, /^Learn it again$/])(
      "%s that is not saved leaves the word known, on the card and in the text",
      async (name) => {
        const fail = () => Promise.reject(new Error("no space left"));
        await open(
          "t-utrecht",
          (s) => ({
            ...s,
            undoKnown: fail,
            relearnWord: fail,
            // Without its undo the card goes to Learn it again at once.
            markKnown: async (e, o) => {
              const r = await s.markKnown(e, o);
              return name.test("Undo") ? r : {};
            },
          }),
          true,
        );
        await userEvent.click(flowWord("grachten"));
        await cardOf(/gracht/);
        await press(/^I know it$/);
        await waitFor(() => expect(label()).toBe("known"));
        await press(name);
        expect(
          await screen.findByText(/^Could not (undo|change the word): gracht$/, {}, SLOW),
        ).toBeVisible();
        expect(screen.getByRole("button", { name })).toBeEnabled();
        expect(label()).toBe("known");
      },
    );

    it("Undo gives the word its color back when the text can't be planned again", async () => {
      let broken = false;
      await open(
        "t-utrecht",
        (s) => ({
          ...s,
          undoKnown: async (u) => {
            await s.undoKnown!(u);
            broken = true;
          },
          getReading: (id) => (broken ? Promise.reject(new Error("busy")) : s.getReading(id)),
        }),
        true,
      );
      const before = label();
      await userEvent.click(flowWord("grachten"));
      await cardOf(/gracht/);
      await press(/^I know it$/);
      await waitFor(() => expect(label()).toBe("known"));
      await press(/^Undo$/);
      await screen.findByRole("button", { name: "I know it" }, SLOW);
      await waitFor(() => expect(label()).toBe(before));
      await wait(100);
      expect(label()).toBe(before);
    });
  });

  it("Ctrl and a click on a word of Side by side opens the Sentence tab; its English colors the pair", async () => {
    await open("t-regen");
    await userEvent.click(await screen.findByRole("tab", { name: "Side by side" }, SLOW));
    const side = (lang: string, text: string) =>
      [...document.querySelectorAll<HTMLElement>(`[data-side="${lang}"]`)].find(
        (el) => el.textContent === text,
      )!;
    await waitFor(() => expect(side("en", "stayed")).toBeTruthy(), SLOW);
    await userEvent.click(side("nl", "binnen"));
    const tab = (name: string) => screen.findByRole("tab", { name }, SLOW);
    expect(await tab("Word")).toHaveAttribute("aria-selected", "true");
    fireEvent.click(side("nl", "bleven"), { ctrlKey: true });
    await waitFor(async () =>
      expect(await tab("Sentence")).toHaveAttribute("aria-selected", "true"),
    );
    fireEvent.click(side("en", "stayed"));
    expect(side("nl", "bleven")).toHaveAttribute("data-pc", "1");
    expect(await tab("Sentence")).toHaveAttribute("aria-selected", "true");
  });
});

describe("the words tapped, for the end of the text", () => {
  const kept = () => {
    const all = JSON.parse(localStorage.getItem("vuurtoren-tapped-words") ?? "{}") as Record<
      string,
      [number, string[]][]
    >;
    return (all["t-utrecht"] ?? []).flatMap(([, words]) => words).sort();
  };
  const press = async (name: string) =>
    userEvent.click(await screen.findByRole("button", { name }, SLOW));
  const tap = async (word: string, lemma: RegExp) => {
    await userEvent.click(flowWord(word));
    await cardOf(lemma);
  };

  it("a text read again after Finish starts with an empty list", async () => {
    await open();
    await tap("trein", /trein/);
    await tap("grachten", /gracht/);
    expect(kept()).toEqual(["gracht", "trein"]);
    await press("Finish");
    await press("Read it again");
    await waitFor(() => expect(document.querySelector(".scroll-flow .k-tok")).not.toBeNull(), SLOW);
    expect(screen.queryByRole("region", { name: "Practice the words you tapped" })).toBeNull();
    await tap("neemt", /nemen/);
    expect(kept()).toEqual(["meenemen"]);
  });

  it("a word marked known is not offered at the end, and Undo offers it again", async () => {
    await open("t-utrecht", undefined, true);
    await tap("trein", /trein/);
    await tap("grachten", /gracht/);
    const offered = () => document.querySelector(".page-end-chips")?.textContent ?? "";
    expect(offered()).toContain("gracht");
    await press("I know it");
    await waitFor(() => expect(kept()).toEqual(["trein"]), SLOW);
    expect(offered()).not.toContain("gracht");
    // The card takes no second tap right after the first one.
    await wait(600);
    await press("Undo");
    await waitFor(() => expect(kept()).toEqual(["gracht", "trein"]), SLOW);
    expect(offered()).toContain("gracht");
  });

  it("a tap keeps what another tab kept, and does not bring back what it took out", async () => {
    await open();
    await tap("trein", /trein/);
    // Another tab on the same text: "trein" is gone there and it has a word of its own.
    localStorage.setItem("vuurtoren-tapped-words", '{"t-utrecht":[[1,["brug"]]]}');
    await tap("grachten", /gracht/);
    expect(kept()).toEqual(["brug", "gracht"]);
  });
});

/** The text's grammar of one topic, chosen in the reader's menu. */
async function chooseTopic(name: RegExp) {
  await userEvent.click(screen.getByRole("button", { name: "More reading options" }));
  await userEvent.click(await screen.findByRole("menuitem", { name: /^Show grammar/ }, SLOW));
  // Listed twice: among the suggested ones and among all.
  const [option] = await screen.findAllByRole("option", { name }, SLOW);
  await userEvent.click(option!);
}
const rule = () => document.querySelector(".wc-rule");
const marked = () =>
  [...document.querySelectorAll(".k-wc-dutch mark[data-grammar]")].map((m) => m.textContent);
const RULE = "staat … op is one verb, opstaan. In a main clause, op goes to the end.";
const times = (text: string, part: string) => text.split(part).length - 1;

describe("the rule of the chosen topic on the card", () => {
  it("on a phone stands under the sentence, said once, with the verb's parts marked", async () => {
    fakePhoneSheet();
    await open();
    await chooseTopic(/^Separable verbs/);
    await userEvent.click(flowWord("staat"));
    await waitFor(() => expect(rule()).not.toBeNull(), SLOW);
    const topic = rule()!.querySelector("a")!;
    expect(topic).toHaveTextContent("Separable verbs");
    expect(topic).toHaveAttribute("href", "/grammar/separable-verbs");
    expect(rule()!.querySelector("p")!.textContent).toBe(RULE);
    expect(marked()).toEqual(["staat", "op"]);
    await waitFor(() => expect(document.querySelector(".word-grammar")).not.toBeNull(), SLOW);
    expect(times(sheet()!.textContent!, "is one verb")).toBe(1);
  });

  it("leaves the card as it was without a topic and for a word outside it", async () => {
    fakePhoneSheet();
    await open();
    await userEvent.click(flowWord("staat"));
    await cardOf(/opstaan/);
    expect(rule()).toBeNull();
    expect(marked()).toEqual([]);
    expect(sheet()!.textContent).toContain("staat … op is one verb");
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    await chooseTopic(/^Separable verbs/);
    await userEvent.click(flowWord("trein"));
    await cardOf(/trein/);
    expect(rule()).toBeNull();
    expect(marked()).toEqual([]);
  });

  it("on a computer is the first line of Grammar, without Show in the text", async () => {
    await open();
    await chooseTopic(/^Separable verbs/);
    await userEvent.click(flowWord("staat"));
    await waitFor(() => expect(document.querySelector(".word-grammar")).not.toBeNull(), SLOW);
    const lines = [...document.querySelectorAll(".word-grammar-line")];
    expect(lines[0]!.querySelector("p")!.textContent).toBe(RULE);
    expect(screen.queryByRole("button", { name: "Show in the text: Separable verbs" })).toBeNull();
    expect(lines[1]!.textContent).toContain("The present tense");
    expect(lines.at(-1)!.textContent).toContain("Inversion");
    expect(rule()).toBeNull();
    expect(marked()).toEqual(["staat", "op"]);
    expect(times(document.querySelector(".k-wc")!.textContent!, "is one verb")).toBe(1);
  });

  it("a topic that shares its detector stands first under its own name, and the fact is said once", async () => {
    await open();
    await chooseTopic(/^The verb bracket/);
    await userEvent.click(flowWord("staat"));
    await waitFor(() => expect(document.querySelector(".word-grammar")).not.toBeNull(), SLOW);
    const [first] = document.querySelectorAll(".word-grammar-line");
    expect(first!.querySelector("p")!.textContent).toBe(RULE);
    expect(first!.querySelector('a[href="/grammar/verb-bracket"]')).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Show in the text: (The verb b|Separable)/ }),
    ).toBeNull();
    expect(times(document.querySelector(".k-wc")!.textContent!, "is one verb")).toBe(1);
  });

  it("on a phone such a topic has its own row, and the fact is said once", async () => {
    fakePhoneSheet();
    await open();
    await chooseTopic(/^The verb bracket/);
    await userEvent.click(flowWord("staat"));
    await waitFor(() => expect(rule()).not.toBeNull(), SLOW);
    expect(rule()!.querySelector("a")).toHaveAttribute("href", "/grammar/verb-bracket");
    expect(rule()!.querySelector("p")!.textContent).toBe(RULE);
    await waitFor(() => expect(document.querySelector(".word-grammar")).not.toBeNull(), SLOW);
    expect(times(sheet()!.textContent!, "is one verb")).toBe(1);
  });

  /** The names under "More about this word", each with where it leads and its summary. */
  const about = () =>
    [...document.querySelectorAll(".word-grammar-more dl > div")].map((d) => [
      d.querySelector("dt a")?.getAttribute("href"),
      d.querySelector("dd")!.textContent !== "",
    ]);

  it.each(["computer", "phone"])(
    "on a %s the topic whose line was taken over stays under More about this word",
    async (on) => {
      if (on === "phone") fakePhoneSheet();
      await open();
      await chooseTopic(/^The verb bracket/);
      await userEvent.click(flowWord("staat"));
      await waitFor(() => expect(about().length).toBeGreaterThan(0), SLOW);
      expect(about()).toContainEqual(["/grammar/verb-bracket", true]);
      expect(about()).toContainEqual(["/grammar/separable-verbs", true]);
    },
  );

  it("a topic with the same words as the chosen one has no Show in the text", async () => {
    await open();
    await chooseTopic(/^Linking adverbs/);
    await userEvent.click(flowWord("staat"));
    await waitFor(() => expect(document.querySelector(".word-grammar")).not.toBeNull(), SLOW);
    const [first] = document.querySelectorAll(".word-grammar-line");
    expect(first!.querySelector("p")!.textContent).toMatch(/^Inversion: /);
    expect(first!.querySelector('a[href="/grammar/conjunctional-adverbs"]')).not.toBeNull();
    expect(
      screen.queryByRole("button", { name: /^Show in the text: (Linking|Inversion|Main)/ }),
    ).toBeNull();
    expect(times(document.querySelector(".word-grammar")!.textContent!, "Inversion: ")).toBe(1);
  });
});
