/** Sort new words on a computer with the real services on a real database. */
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { defaultProfile } from "@app/core";
import { type SqlDriver, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { App } from "../../App.js";
import { createLiveServices } from "../../services/live.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

/** The first start of each database: the later ones share its driver. */
const open: VuurtorenRepository[] = [];
beforeEach(() => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  vi.stubGlobal("matchMedia", (q: string) => ({
    matches: q.includes("min-width"),
    media: q,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  Element.prototype.animate = () =>
    ({ cancel() {}, finish() {}, onfinish: null, oncancel: null }) as unknown as Animation;
});
afterEach(async () => {
  cleanup();
  delete (Element.prototype as { animate?: unknown }).animate;
  vi.unstubAllGlobals();
  for (const repo of open.splice(0)) await repo.close();
});

function storageOf(items: Map<string, string>) {
  return {
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}
/** One start of the app on this data. */
async function start(driver: SqlDriver, items: Map<string, string>) {
  const repo = await createRepository(driver, { deviceId: "one" });
  if (!items.has("opened")) open.push(repo);
  items.set("opened", "1");
  const fetch = (async () =>
    new Response("", { status: 404 })) as unknown as typeof globalThis.fetch;
  const services = createLiveServices(repo, { platform: { fetch, storage: storageOf(items) } });
  await services.askAgain?.();
  await services.caughtUp?.();
  return { repo, services };
}

const WORDS = ["zijn", "huis", "fiets", "boom"];
const word = () => document.querySelector(".k-psheet .word-stack-word")!.textContent!;
const key = async (k: string) =>
  fireEvent.keyDown(await screen.findByRole("group", { name: /Swipe right/ }), { key: k });

/** The page on real data. The first I know it is saved once `go` is called. */
async function sort() {
  const driver = await createNodeDriver();
  const items = new Map<string, string>();
  const { repo, services: real } = await start(driver, items);
  await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl", [], "native") });
  let go!: () => void;
  const gate = new Promise<void>((r) => (go = r));
  let first = true;
  const base = createMockServices({ latencyMs: 0, native: true });
  const [one] = await base.wordsToDecide();
  const services: AppServices = {
    ...base,
    wordsToDecide: async () => WORDS.map((key) => ({ ...one!, key })),
    inspectWord: real.inspectWord,
    markKnown: real.markKnown,
    undoKnown: real.undoKnown!,
    addToAnki: real.addToAnki,
    learnNext: real.learnNext,
    undoLearnNext: real.undoLearnNext!,
    removeWord: real.removeWord!,
    keepKnown: (...asked) => {
      const mark = real.keepKnown!(...asked);
      if (!first) return mark;
      first = false;
      return async () => {
        await gate;
        return mark();
      };
    },
  };
  const history = createMemoryHistory({ initialEntries: ["/words/sort?pile=reading"] });
  render(<App services={services} history={history} />);
  await waitFor(() => expect(word()).toMatch(/zijn/));
  // Each word is read before its answer.
  const known = async (w: string) => {
    await waitFor(() => expect(word()).toContain(w));
    await act(() => new Promise((r) => setTimeout(r, 50)));
    await key("ArrowRight");
  };
  const change = (w: string) =>
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`${w}: .*Change$`) }));
  return { driver, items, real, go, known, change };
}
const asked = (items: Map<string, string>) => items.get("vuurtoren.asked");

it.each([
  [1, "not known"],
  [2, "known"],
])(
  "an answer changed %i times behind a slow save is the last one, also after the next start",
  async (times, wanted) => {
    const { driver, items, real, go, known, change } = await sort();
    await known("zijn");
    await known("huis");
    // Answered after it, so the answer for "huis" is on its way too, behind the slow one.
    await known("fiets");
    expect(asked(items)).toContain("huis");
    for (let i = 0; i < times; i++) change("huis");
    go();
    const ok = (state: string) => (wanted === "known") === (state === "known");
    await waitFor(async () => {
      expect((await real.inspectWord("zijn")).state).toBe("known");
      const huis = await real.inspectWord("huis");
      expect(huis.anki.status).not.toBe("absent");
      expect(ok(huis.state)).toBe(true);
    });
    await waitFor(() => expect(asked(items) ?? "").not.toContain("huis"));
    cleanup();
    await act(() => new Promise((r) => setTimeout(r, 100)));
    const next = await start(driver, items);
    expect(ok((await next.services.inspectWord("huis")).state)).toBe(true);
    expect(asked(items)).toBeUndefined();
  },
);
