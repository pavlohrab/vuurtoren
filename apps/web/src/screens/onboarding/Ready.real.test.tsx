/** "You are ready" and Today on the real services: the page never says what Today does not have. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, configure, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { type LanguageProfile, defaultProfile } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { App } from "../../App.js";
import { createLiveServices } from "../../services/live.js";
import { dueCards, saved } from "../../services/todayTestKit.js";
import { ONBOARDING_DRAFT, type Draft } from "./unfinished.js";

configure({ asyncUtilTimeout: 20_000 });
vi.setConfig({ testTimeout: 60_000 });
beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  localStorage.clear();
});

const LESSON = "Today has your first lesson and your first story.";
const STORY = "Today has your first story.";
const NATIVE: LanguageProfile = { ...defaultProfile("nl", [], "native"), starterFrom: 1 };
/** The first visit at one of its steps, with a profile, over a database of its own. */
async function visit(
  profile: LanguageProfile,
  draft: Partial<Draft>,
  seed?: (repo: VuurtorenRepository) => Promise<unknown>,
) {
  const repo = await createRepository(await createNodeDriver());
  await repo.append({ type: "LanguageProfileSet", profile });
  await seed?.(repo);
  localStorage.setItem(ONBOARDING_DRAFT, JSON.stringify({ level: "A1", minutes: 20, ...draft }));
  const services = createLiveServices(repo, {
    platform: {
      storage: localStorage,
      fetch: (async () => new Response("", { status: 404 })) as unknown as typeof fetch,
    },
  });
  render(
    <App services={services} history={createMemoryHistory({ initialEntries: ["/welcome"] })} />,
  );
  return { services, user: userEvent.setup() };
}
type Visit = Awaited<ReturnType<typeof visit>>;

/** What the page says at last, which is what Today then has. */
async function says({ user, services }: Visit, sentence: string) {
  expect(await screen.findByRole("heading", { name: "You are ready" })).toBeVisible();
  expect(await screen.findByText(sentence)).toBeVisible();
  await user.click(screen.getByRole("button", { name: "Open Today" }));
  await waitFor(() => expect(screen.getByRole("heading", { name: "Today" })).toBeVisible());
  // The first story stands there in each case.
  await waitFor(() => expect(document.querySelector(".td-reading .cr-t")).toBeVisible());
  const view = await services.today({ noVoice: true });
  expect(!!view && (view.next !== null || view.counting)).toBe(sentence === LESSON);
  if (sentence === LESSON)
    expect(await screen.findByRole("link", { name: "Start lesson" })).toBeVisible();
  else expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
  return view;
}

const NEW = { step: "starter", usesAnki: false } as const;

it("a new person with the most common words", async () => {
  const v = await visit(NATIVE, NEW);
  await v.user.click(await screen.findByRole("button", { name: "Yes" }));
  await says(v, LESSON);
});

it("a new person who takes no common words", async () => {
  const v = await visit(NATIVE, NEW);
  await v.user.click(await screen.findByRole("button", { name: "Not now" }));
  await screen.findByRole("heading", { name: "You are ready" });
  await says(v, STORY);
});

const MOVED = { step: "ready", usesAnki: true, moved: true } as const;

it("cards moved in from Anki", async () => {
  const v = await visit(NATIVE, MOVED, (repo) =>
    repo.append(dueCards(12, 100, Date.now() - 86_400_000)),
  );
  await says(v, LESSON);
});

it("cards that no lesson can ask: the line waits until that is known", async () => {
  const lines = new Set<string>();
  const watch = new MutationObserver(() => {
    for (const p of document.querySelectorAll("main p"))
      if (p.textContent.startsWith("Today has")) lines.add(p.textContent);
  });
  watch.observe(document.body, { childList: true, subtree: true, characterData: true });
  // No nouns: the list knows their article, so a lesson can ask it.
  const added = saved(["lopen", "mooi", "vaak"]);
  if (added.type !== "NativeNotesAdded") throw new Error("no cards");
  // New cards that say no English: only the server could tell it, and there is none.
  const notes = added.notes.map((n) => {
    const note = { ...n, fields: [n.fields[0]!, "", "", "", ""] };
    delete note.gloss;
    return note;
  });
  const v = await visit(NATIVE, MOVED, (repo) => repo.append({ ...added, notes }));
  await says(v, STORY);
  watch.disconnect();
  expect([...lines]).toEqual([STORY]);
});

it("words that stay in Anki", async () => {
  const v = await visit(defaultProfile("nl", [], "connected"), {
    step: "ready",
    usesAnki: true,
    move: false,
  });
  expect(await says(v, STORY)).toBeNull();
});
