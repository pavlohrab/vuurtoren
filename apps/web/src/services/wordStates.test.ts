/**
 * A word's state as the word card and the text show it, over a real database: what the card's line
 * says, its buttons and the word's color agree at once and after the app starts again.
 */
import { addStarterWords } from "@app/anki";
import { defaultProfile } from "@app/core";
import { type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { wordCardState } from "@app/ui";
import { afterEach, expect, it, vi } from "vitest";
import { createLiveServices } from "./live.js";
import { starterList, storyText } from "./todayTestKit.js";

let repo: VuurtorenRepository | undefined;
afterEach(async () => {
  await repo?.close();
  repo = undefined;
  vi.unstubAllGlobals();
});

async function setup() {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
  const r = (repo = await createRepository(await createNodeDriver(), { deviceId: "d" }));
  await r.append({ type: "LanguageProfileSet", profile: defaultProfile("nl", [], "native") });
  await addStarterWords((e) => r.append(e), {
    lang: "nl",
    words: starterList(1, 3, { 1: "fiets" }),
    levels: [1],
    held: new Map(),
  });
  await r.appendAll(storyText("t", "De fiets staat bij de gracht."));
  let app = createLiveServices(r);
  const look = async (key: string) => {
    const view = (await app.getReading("t"))!;
    const at = view.tokens.find((t) => t.lemma === key)!.i;
    const entry = await app.inspect("t", at);
    const { line, acts } = wordCardState({
      entry,
      error: null,
      native: true,
      busy: false,
      canUndo: null,
    });
    const color = view.plans.flatMap((p) => p.tokens).find((t) => t.i === at)!.label;
    return { entry, says: [line, acts.map((a) => a.label).join(" | "), color].join(" / ") };
  };
  return { look, app: () => app, restart: () => (app = createLiveServices(r)) };
}

const LEARN = "Learn “english 1” | I know it";
const MARKED = "Known, marked by you / Learn it again / known";
const IGNORED = "Ignored / Stop ignoring / ignored";
const NOT_YET = "Not in your words / Add to my words | I know it / gloss";
const ADDED = "New card. You learn it next. / Learn gracht | I know it / learning";
/** Learn put the card in front, and its line says so. */
const inFront = (says: string) => says.replace("New card /", "New card. You learn it next. /");

it.each([
  ["a starter word", "fiets", `New card / ${LEARN} / gloss`, null],
  ["a word with no card", "gracht", NOT_YET, ADDED],
])("%s says the same after each action and after a restart", async (_n, key, first, added) => {
  const { look, app, restart } = await setup();
  const entry = async () => (await look(key)).entry;
  const says = async (after: string, what: string) => {
    expect((await look(key)).says, after).toBe(what);
    restart();
    expect((await look(key)).says, `${after}, restarted`).toBe(what);
  };
  await says("at first", first);
  const { undo } = await app().markKnown(await entry());
  await says("I know it", MARKED);
  await app().undoKnown!(undo!);
  await says("Undo", first);
  if (added) {
    const { noteId } = await app().addToAnki(await entry());
    await says("Add", added);
    await app().removeWord!(noteId);
    await says("Undo of Add", first);
    await app().addToAnki(await entry());
  }
  const held = added ?? first;
  await app().learnNext(await entry());
  await says("Learn", inFront(held));
  await app().markKnown(await entry());
  await app().relearnWord!(await entry());
  await says("Learn it again", inFront(held));
  await app().setWordState(key, "ignored");
  await says("Ignore", IGNORED);
  await app().resetWordState(key);
  await says("Stop ignoring", inFront(held));
});
