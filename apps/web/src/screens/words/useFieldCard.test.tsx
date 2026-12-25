/** The picture of the 5,000 words and its card over a real database. */
import type { StarterWord } from "@app/anki";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { act, renderHook, waitFor } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createLiveServices } from "../../services/live.js";
import { loadStarterWords } from "../../services/starterWords.js";
import { cards, joinWords } from "../../services/todayTestKit.js";
import { Around } from "../wordcard/wordCardTestKit.js";
import { loadLevels, useWordField } from "./levelData.js";
import type { FieldWord } from "./levels.js";
import { useFieldCard } from "./useFieldCard.js";

beforeEach(() => {
  vi.stubGlobal("fetch", () => Promise.reject(new Error("offline")));
});
afterEach(() => vi.unstubAllGlobals());

const SLOW = { timeout: 20_000 };

async function open(...held: string[]) {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "one" });
  if (held.length) await repo.append(cards(held.map((key, i) => ({ key, id: 7000 + i }))));
  const services = createLiveServices(repo);
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Around services={services}>{children}</Around>
  );
  const show = (word: string) =>
    renderHook(
      () => {
        const field = useWordField().data;
        const at = starter.findIndex((w) => w.word === word);
        return { field, square: field?.[at], card: useFieldCard(field?.[at]) };
      },
      { wrapper },
    ).result;
  const starter: StarterWord[] = await loadStarterWords();
  return { repo, show, services };
}

/** The known and learning squares of each level are the numbers of Levels. */
async function expectPictureAsLevels(
  repo: Awaited<ReturnType<typeof createRepository>>,
  field: FieldWord[],
) {
  const { levels } = await loadLevels(createLiveServices(repo));
  for (const p of levels) {
    const squares = field.filter((w) => !w.again && Math.ceil(w.rank / 500) === p.level);
    expect([p.level, p.known + p.learning]).toEqual([
      p.level,
      squares.filter((w) => w.state === "known" || w.state === "learning").length,
    ]);
  }
  return levels;
}

it("a word without a card has the list's English and sentence, is added with them, and Undo takes it out", async () => {
  const { repo, show } = await open("broer");
  const at = show("kaas");
  await waitFor(() => expect(at.current.card.entry).not.toBeNull(), SLOW);
  const listed = (await loadStarterWords()).find((w) => w.word === "kaas")!;
  expect(at.current.square?.state).toBe("unknown");
  expect(at.current.card.entry).toMatchObject({
    key: "kaas",
    article: listed.article,
    sentence: listed.sentence,
    sentenceHighlight: listed.mark,
    sentenceTranslation: listed.translation,
  });
  expect(at.current.card.entry!.glosses[0]).toBe(listed.gloss);

  act(() => at.current.card.actions.onAddToAnki!());
  await waitFor(() => expect(at.current.square?.state).toBe("learning"), SLOW);
  expect(await repo.word("nl", "kaas")).toMatchObject({
    gloss: listed.gloss,
    sentence: listed.sentence,
    sentenceHighlight: listed.mark,
  });
  act(() => at.current.card.actions.onUndo!());
  await waitFor(() => expect(at.current.square?.state).toBe("unknown"), SLOW);
}, 60_000);

it("I know it changes the square, and Undo changes it back", async () => {
  const { show } = await open("broer");
  const at = show("kaas");
  await waitFor(() => expect(at.current.card.entry).not.toBeNull(), SLOW);
  act(() => at.current.card.actions.onMarkKnown!());
  await waitFor(() => expect(at.current.square?.state).toBe("known"), SLOW);
  act(() => at.current.card.actions.onUndo!());
  await waitFor(() => expect(at.current.square?.state).toBe("unknown"), SLOW);
}, 60_000);

it("a name that was merged into another word opens the word that stayed", async () => {
  const { repo, show } = await open("zijn huis", "huis");
  await joinWords(repo, "zijn huis", "huis");
  const at = show("huis");
  await waitFor(() => expect(at.current.card.entry?.key).toBe("zijn huis"), SLOW);
  expect(at.current.square?.key).toBe("zijn huis");
  expect(at.current.card.entry?.glosses[0]).toBe("english zijn huis");
}, 60_000);

it("a meaning merged into another word leaves its word the square and the level of its own", async () => {
  const { repo, show } = await open("geld", "bank", "bank~money");
  await joinWords(repo, "geld", "bank~money");
  const at = show("bank");
  await waitFor(() => expect(at.current.field).toBeDefined(), SLOW);
  expect(at.current.square).toMatchObject({ key: "bank", state: "learning" });
  expect(at.current.square).not.toHaveProperty("again");
  await expectPictureAsLevels(repo, at.current.field!);
}, 60_000);

it("a word whose other meaning went into an easier word is counted in its own level", async () => {
  const { repo, show } = await open("woning", "huis", "huis~home");
  await joinWords(repo, "woning", "huis~home");
  const at = show("huis");
  await waitFor(() => expect(at.current.field).toBeDefined(), SLOW);
  expect(at.current.square).toMatchObject({ key: "huis", state: "learning" });
  await expectPictureAsLevels(repo, at.current.field!);
}, 60_000);

it("the word stays marked in the list's sentence after Learn it, also a part of it", async () => {
  const { show } = await open("broer");
  const at = show("opvallen");
  await waitFor(() => expect(at.current.card.entry).not.toBeNull(), SLOW);
  const listed = (await loadStarterWords()).find((w) => w.word === "opvallen")!;
  act(() => at.current.card.actions.onAddToAnki!());
  await waitFor(() => expect(at.current.card.entry?.anki.noteIds).toHaveLength(1), SLOW);
  expect(at.current.card.entry).toMatchObject({
    sentence: listed.sentence,
    sentenceHighlight: listed.mark,
  });
}, 60_000);

it("a list word without an article takes none from the dictionary", async () => {
  const { show, services } = await open("broer");
  const inspect = services.inspectWord;
  services.inspectWord = async (key) => ({
    ...(await inspect(key)),
    article: "het",
    glosses: ["food"],
  });
  const at = show("eten");
  await waitFor(() => expect(at.current.card.entry).not.toBeNull(), SLOW);
  expect(at.current.card.listed).not.toHaveProperty("article");
  expect(at.current.card.entry).not.toHaveProperty("article");
}, 60_000);

it("a new card's sentence shows its quotation marks, with the word in its place", async () => {
  const { show } = await open("broer");
  const at = show("zeggen");
  await waitFor(() => expect(at.current.card.entry).not.toBeNull(), SLOW);
  const listed = (await loadStarterWords()).find((w) => w.word === "zeggen")!;
  expect(listed.sentence).toContain('"');
  act(() => at.current.card.actions.onAddToAnki!());
  await waitFor(() => expect(at.current.card.entry?.anki.noteIds).toHaveLength(1), SLOW);
  expect(at.current.card.entry).toMatchObject({
    sentence: listed.sentence,
    sentenceHighlight: listed.mark,
    sentenceTranslation: listed.translation,
  });
}, 60_000);
