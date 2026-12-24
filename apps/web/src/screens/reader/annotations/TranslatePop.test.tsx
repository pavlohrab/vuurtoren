/**
 * Translate on a selection: the English of the selected sentences only, a tap on an English word
 * colors it and its Dutch words in the next free color, and the colors go when it closes. Nothing
 * is saved: no annotation, no lookup.
 */
import type { SentencePairs } from "@app/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { LONG_PRESS_MS } from "../../../platform/useLongPress.js";
import { ServicesProvider } from "../../../services/context.js";
import { englishTokens } from "../../../services/livePairs.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { fakeFlowLayout, LINE } from "../fakeFlowLayout.js";
import { FADE_PX } from "../ScrollFlow.js";
import { type PairMark, TranslatePop, targetPads } from "./TranslatePop.js";

const SLOW = { timeout: 4000 };

/** Sentence 3: "Ik bel mijn zus op." on tokens 10 to 14; sentence 4: "Ze woont." on 20 and 21. */
const PAIRS: Record<number, SentencePairs> = {
  3: {
    sent: 3,
    english: "I'm calling my sister.",
    englishTokens: englishTokens("I'm calling my sister."),
    pairs: [
      { nl: [10], en: [0], confidence: 0.9 },
      { nl: [11, 14], en: [1, 2], confidence: 0.9 },
      { nl: [12], en: [3], confidence: 0.9 },
      { nl: [13], en: [4], confidence: 0.9 },
    ],
    source: "offline",
  },
  4: {
    sent: 4,
    english: "She lives.",
    englishTokens: englishTokens("She lives."),
    pairs: [
      { nl: [20], en: [0], confidence: 0.9 },
      { nl: [21], en: [1], confidence: 0.9 },
    ],
    source: "offline",
  },
  5: {
    sent: 5,
    english: "Not asked for.",
    englishTokens: englishTokens("Not asked for."),
    pairs: [],
    source: "offline",
  },
};
const DUTCH: Record<number, string> = {
  3: "Ik bel mijn zus op.",
  4: "Ze woont.",
  5: "Niet.",
  6: "Hij kijkt.",
};

const none = (sent: number, retry = false): SentencePairs => ({
  sent,
  english: "",
  englishTokens: [],
  pairs: [],
  source: "offline",
  ...(retry ? { retry: true } : {}),
});

function services(over: Partial<AppServices> = {}) {
  const calls = { sentencePairs: [] as unknown[][], translations: [] as string[][] };
  const s = {
    sentencePairs: vi.fn(async (...args: [string, number[]]) => {
      calls.sentencePairs.push(args);
      return args[1].map((n) => PAIRS[n] ?? none(n));
    }),
    textSentenceTranslations: vi.fn(async (sentences: string[]) => {
      calls.translations.push(sentences);
      return {} as Record<string, string>;
    }),
    ...over,
  } as unknown as AppServices;
  return { s, calls };
}

function show(
  s: AppServices,
  props: Partial<Parameters<typeof TranslatePop>[0]> & { sents: number[] },
) {
  const marks: PairMark[][] = [];
  const view = render(
    <ServicesProvider services={s}>
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <TranslatePop
          textId="t1"
          sentenceText={(n) => DUTCH[n] ?? ""}
          onMarks={(m) => marks.push(m)}
          {...props}
        />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return { marks, last: () => marks[marks.length - 1] ?? [], ...view };
}

describe("targetPads", () => {
  const box = (left: number, right: number, top = 0) => ({ left, right, top });
  const edge = { left: -12, right: 400 };

  it("a short word between two long ones: half the shortfall on each side", () => {
    // «lives in Utrecht»: «in» is 13 px wide, 4 px spaces.
    expect(targetPads([box(0, 33), box(37, 50), box(54, 108)], edge)).toEqual([
      { l: 0, r: 0 },
      { l: 5.5, r: 5.5 },
      { l: 0, r: 0 },
    ]);
  });

  it("at a line's start the pad stops at the pane's inner edge, the rest goes right", () => {
    expect(targetPads([box(0, 8), box(12, 60)], edge)).toEqual([
      { l: 8, r: 8 },
      { l: 0, r: 0 },
    ]);
    expect(targetPads([box(-6, 2), box(6, 60)], edge)).toEqual([
      { l: 6, r: 10 },
      { l: 0, r: 0 },
    ]);
  });

  it("two short words that touch («I'm»): neither pad reaches the other's middle", () => {
    const [i, m] = targetPads([box(100, 104), box(104, 118), box(122, 170)], edge);
    // «I» may reach 6 px into «'m» (its middle is 7 px in); «'m» 1 px into «I».
    expect(i!.r).toBe(6);
    expect(m!.l).toBe(1);
    expect(m!.r).toBe(9);
  });

  it("words on another line are not neighbors", () => {
    expect(targetPads([box(300, 390), box(0, 8, 24)], edge)).toEqual([
      { l: 0, r: 0 },
      { l: 8, r: 8 },
    ]);
  });
});

describe("TranslatePop", () => {
  it("shows the English of the selected sentences, and nothing else", async () => {
    const { s, calls } = services();
    show(s, { sents: [3, 4] });
    expect(await screen.findByText("sister")).toBeTruthy();
    expect(screen.getByText("She")).toBeTruthy();
    expect(screen.queryByText(/Not asked for/)).toBeNull();
    expect(calls.sentencePairs).toEqual([["t1", [3, 4]]]);
    expect(
      screen.getByText("Tap an English word to color its Dutch word in the text."),
    ).toBeTruthy();
    expect(calls.translations).toEqual([]);
  });

  it("while the English is on its way, a screen reader hears Translating", async () => {
    const { s } = services({
      sentencePairs: () => new Promise<SentencePairs[]>(() => {}),
    } as Partial<AppServices>);
    const { container } = show(s, { sents: [3] });
    expect(screen.getByRole("status").textContent).toBe("Translating");
    // The pane is a polite live region: the English is read when it arrives.
    expect(container.querySelector(".tr-pane")?.getAttribute("aria-live")).toBe("polite");
  });

  it("a sentence without English falls back to textSentenceTranslations", async () => {
    const { s, calls } = services({
      sentencePairs: async (_t: string, sents: number[]) =>
        sents.map((n) => (n === 4 ? none(4) : PAIRS[n]!)),
      textSentenceTranslations: async (sentences: string[]) => {
        calls.translations.push(sentences);
        return { "Ze woont.": "She is living." };
      },
    } as Partial<AppServices>);
    show(s, { sents: [3, 4] });
    expect(await screen.findByText("She is living.")).toBeTruthy();
    expect(calls.translations).toEqual([["Ze woont."]]);
    // Without word pairs, the fallback's English cannot be tapped.
    expect(screen.queryByRole("button", { name: /She is living/ })).toBeNull();
    expect(screen.getByRole("button", { name: "sister" })).toBeTruthy();
  });

  it("no English anywhere: says so, never an empty line", async () => {
    const { s } = services({
      sentencePairs: async (_t: string, sents: number[]) => sents.map((n) => none(n)),
    } as Partial<AppServices>);
    const { container } = show(s, { sents: [3, 4] });
    // Said once for all of them.
    expect(await screen.findByText("No translation for these sentences.")).toBeTruthy();
    expect(screen.queryByText("No translation for this sentence.")).toBeNull();
    expect(
      screen.queryByText("Tap an English word to color its Dutch word in the text."),
    ).toBeNull();
    expect(screen.queryByText("Translating")).toBeNull();
    expect(container.querySelector(".k-sbs-wait")).toBeNull();
  });

  it("no language server: says the server can't be reached", async () => {
    const { s } = services({
      sentencePairs: async (_t: string, sents: number[]) => sents.map((n) => none(n, true)),
    } as Partial<AppServices>);
    show(s, { sents: [3] });
    expect(await screen.findByText("No translation for this sentence.")).toBeTruthy();
    expect(
      screen.getByText("Vuurtoren can't reach the server that prepares texts right now."),
    ).toBeTruthy();
  });

  it("a failed request says there is no translation", async () => {
    const { s } = services({
      sentencePairs: async () => {
        throw new Error("fetch failed");
      },
    } as Partial<AppServices>);
    show(s, { sents: [3, 4] });
    expect(await screen.findByText("No translation for these sentences.")).toBeTruthy();
  });

  it("a tap colors the English word and its Dutch words in the next free color", async () => {
    const { s } = services();
    const { last } = show(s, { sents: [3, 4] });
    await userEvent.click(await screen.findByRole("button", { name: "sister" }));
    expect(last()).toEqual([{ c: "yellow", tokens: [13] }]);
    const sister = screen.getByRole("button", { name: "sister" });
    expect(sister.dataset["c"]).toBe("yellow");
    expect(sister.getAttribute("aria-pressed")).toBe("true");
    // A pair with two English words and a split verb: both words, both Dutch parts.
    await userEvent.click(screen.getByRole("button", { name: "calling" }));
    expect(last()).toEqual([
      { c: "yellow", tokens: [13] },
      { c: "green", tokens: [11, 14] },
    ]);
    expect(screen.getByRole("button", { name: "'m" }).dataset["c"]).toBe("green");
    // A tap on a colored word takes its color off.
    await userEvent.click(screen.getByRole("button", { name: "sister" }));
    expect(last()).toEqual([{ c: "green", tokens: [11, 14] }]);
    expect(screen.getByRole("button", { name: "sister" }).dataset["c"]).toBeUndefined();
    // The freed color is the next one again.
    await userEvent.click(screen.getByRole("button", { name: "She" }));
    expect(last()).toEqual([
      { c: "green", tokens: [11, 14] },
      { c: "yellow", tokens: [20] },
    ]);
  });

  it("skips the color of a highlight under the Dutch words", async () => {
    const { s } = services();
    const { last } = show(s, {
      sents: [3],
      colorsUnder: (tokens) => (tokens.includes(13) ? ["yellow", "green"] : []),
    });
    await userEvent.click(await screen.findByRole("button", { name: "sister" }));
    expect(last()).toEqual([{ c: "blue", tokens: [13] }]);
  });

  it("closing clears the colors", async () => {
    const { s } = services();
    const { last, unmount } = show(s, { sents: [3] });
    await userEvent.click(await screen.findByRole("button", { name: "sister" }));
    expect(last()).toHaveLength(1);
    unmount();
    expect(last()).toEqual([]);
  });

  const lit = () => [...document.querySelectorAll(".tr-en [data-sel]")].map((e) => e.textContent);

  it("marks the English of the selected Dutch words, and only those", async () => {
    show(services().s, { sents: [3], lit: new Set([12, 13]) });
    await screen.findByRole("button", { name: "sister" });
    expect(lit()).toEqual(["my", " ", "sister"]);
  });

  it("a pair is marked when any of its Dutch words is selected", async () => {
    // "op" alone (14) marks the whole pair "'m calling"; nothing lies between "I" and "'m".
    show(services().s, { sents: [3], lit: new Set([14]) });
    await screen.findByRole("button", { name: "calling" });
    expect(lit()).toEqual(["'m", " ", "calling"]);
  });

  it("across sentences, each sentence marks its own words; punctuation between them stays unmarked", async () => {
    show(services().s, { sents: [3, 4], lit: new Set([13, 20]) });
    await screen.findByRole("button", { name: "She" });
    expect(lit()).toEqual(["sister", "She"]);
  });

  it("a whole sentence selected word by word marks every paired word and the spaces between", async () => {
    show(services().s, { sents: [3], lit: new Set([10, 11, 12, 13, 14]) });
    await screen.findByRole("button", { name: "sister" });
    expect(lit()).toEqual(["I", "'m", " ", "calling", " ", "my", " ", "sister"]);
  });

  it("without lit nothing is marked", async () => {
    show(services().s, { sents: [3, 4] });
    await screen.findByRole("button", { name: "sister" });
    expect(lit()).toEqual([]);
  });

  it("English without pairs, and the plain sentence translation, are never marked", async () => {
    // Sentence 5 has English and no pairs; sentence 6 falls back to the plain translation.
    const { s } = services({
      textSentenceTranslations: vi.fn(async () => ({ [DUTCH[6]!]: "Plain." })),
    });
    show(s, { sents: [5, 6], lit: new Set([30, 31, 40]) });
    await screen.findByText(/Plain\./);
    expect(lit()).toEqual([]);
  });

  it("a tapped word keeps its mark and takes its pair's color", async () => {
    show(services().s, { sents: [3], lit: new Set([13]) });
    await userEvent.click(await screen.findByRole("button", { name: "sister" }));
    const sister = screen.getByRole("button", { name: "sister" });
    expect(sister.dataset["c"]).toBe("yellow");
    expect(sister.hasAttribute("data-sel")).toBe(true);
  });

  it("the space inside a tapped pair takes the pair's color, and loses it on a second tap", async () => {
    show(services().s, { sents: [3], lit: new Set([12, 14]) });
    // Marked: "'m calling my". The space inside the pair, then the one before "my".
    const calling = await screen.findByRole("button", { name: "calling" });
    const gaps = () =>
      [...document.querySelectorAll<HTMLElement>(".tr-gap[data-sel]")].map((g) => g.dataset["c"]);
    expect(gaps()).toEqual([undefined, undefined]);
    await userEvent.click(calling);
    expect(calling.dataset["c"]).toBe("yellow");
    // The space between two pairs belongs to neither: it keeps the selection's mark.
    expect(gaps()).toEqual(["yellow", undefined]);
    await userEvent.click(screen.getByRole("button", { name: "my" }));
    expect(gaps()).toEqual(["yellow", undefined]);
    await userEvent.click(calling);
    expect(gaps()).toEqual([undefined, undefined]);
  });
});

/* ---------- In the reader ---------- */

const TEXT = "t-utrecht";

function ptr(type: string, x: number, y: number, id = 1) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, clientX: x, clientY: y });
  Object.defineProperty(e, "pointerId", { value: id });
  Object.defineProperty(e, "isPrimary", { value: true });
  Object.defineProperty(e, "pointerType", { value: "touch" });
  return e;
}
const fire = (el: EventTarget, e: Event) => act(() => void el.dispatchEvent(e));
const wait = (ms: number) => act(() => new Promise<void>((r) => window.setTimeout(r, ms)));
const word = (text: string) =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .k-tok[data-i]")].find(
    (e) => e.textContent === text && !e.closest(".book-leaves"),
  )!;
const indexOf = (el: HTMLElement) => Number(el.dataset["i"]);
const topOf = (i: number) => FADE_PX + i * LINE;
const boxes = () =>
  [...document.querySelectorAll<HTMLElement>(".reader-turn .hl-box")]
    .filter((b) => !b.closest(".book-leaves"))
    .map((b) => ({ top: parseFloat(b.style.top), c: b.dataset["c"] }));

async function holdOn(el: HTMLElement) {
  const y = topOf(indexOf(el)) + LINE / 2;
  fire(el, ptr("pointerdown", 100, y));
  await wait(LONG_PRESS_MS + 60);
  fire(el, ptr("pointerup", 100, y));
  fire(el, new MouseEvent("click", { bubbles: true, cancelable: true }));
}

describe("Translate in the reader", () => {
  let restore = () => {};
  beforeAll(() => import("../../ReaderPage.js"), 30_000);
  beforeEach(() => {
    localStorage.clear();
    localStorage.setItem("vuurtoren-reader-prefs", JSON.stringify({ pages: "scroll" }));
    restore = fakeFlowLayout();
  });
  afterEach(() => restore());

  it("colors the pair in the text, writes nothing, and the colors go with the bar", async () => {
    const base = createMockServices({ latencyMs: 0, demoLibrary: true });
    const calls: string[] = [];
    const watched = ["addAnnotation", "recordLookup", "setAnnotationColor", "addEvents"];
    const s = new Proxy(base, {
      get(target, key, receiver) {
        const v = Reflect.get(target, key, receiver) as unknown;
        if (typeof v !== "function" || !watched.includes(String(key))) return v;
        return (...args: unknown[]) => {
          calls.push(String(key));
          return (v as (...a: unknown[]) => unknown).apply(target, args);
        };
      },
    });
    render(
      <App services={s} history={createMemoryHistory({ initialEntries: [`/read/${TEXT}`] })} />,
    );
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    const zus = word("zus");
    await holdOn(zus);
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    const tr = within(bar).getByRole("button", { name: "Translate" });
    await userEvent.click(tr);
    expect(tr.getAttribute("aria-expanded")).toBe("true");
    // Translate names the pane it opens.
    const pane = document.getElementById(tr.getAttribute("aria-controls") ?? "");
    expect(pane?.classList.contains("tr-pane")).toBe(true);
    // The English of the held word's sentence only (the text's next sentence is not asked for).
    await waitFor(() =>
      expect(bar.querySelector(".tr-en")?.textContent).toBe("I'm calling my sister."),
    );
    await userEvent.click(within(bar).getByRole("button", { name: "sister" }));
    await waitFor(() => expect(boxes()).toEqual([{ top: topOf(indexOf(zus)), c: "yellow" }]));
    // The selection's tint and handles give way to the colors; the bar stays open over them.
    expect(document.querySelector(".sel-clip")?.classList.contains("sel-clip--quiet")).toBe(true);
    expect(screen.getByRole("dialog", { name: "Selection" })).toBeTruthy();
    // Translate's pane first, then the bar.
    const esc = () => fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    esc();
    expect(document.querySelector(".tr-pane")).toBeNull();
    expect(screen.getByRole("dialog", { name: "Selection" })).toBeTruthy();
    esc();
    await waitFor(() => expect(screen.queryByRole("dialog", { name: "Selection" })).toBeNull());
    await waitFor(() => expect(boxes()).toEqual([]));
    expect(calls).toEqual([]);
    expect(await base.annotations!(TEXT)).toEqual([]);
  });

  it("the English of the held word is marked when Translate opens", async () => {
    const s = createMockServices({ latencyMs: 0, demoLibrary: true });
    render(
      <App services={s} history={createMemoryHistory({ initialEntries: [`/read/${TEXT}`] })} />,
    );
    await screen.findAllByText("zus", { selector: "[data-tok]" }, SLOW);
    await holdOn(word("zus"));
    const bar = await screen.findByRole("dialog", { name: "Selection" });
    await userEvent.click(within(bar).getByRole("button", { name: "Translate" }));
    await waitFor(() =>
      expect(bar.querySelector(".tr-en")?.textContent).toBe("I'm calling my sister."),
    );
    expect([...bar.querySelectorAll(".tr-en [data-sel]")].map((e) => e.textContent)).toEqual([
      "sister",
    ]);
  });
});
