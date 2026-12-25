/** The word card over the live word service and a real database: no order of taps makes two cards. */
import { useQuery } from "@tanstack/react-query";
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { defaultProfile, type InspectorEntry } from "@app/core";
import { describe, expect, it } from "vitest";
import { useServices } from "../../services/context.js";
import { createLearnerCache } from "../../services/liveLearner.js";
import { createLiveWords, type LiveWordsDeps } from "../../services/liveWords.js";
import { createMockServices } from "../../services/mock.js";
import { cards as cardsOf, joinWords } from "../../services/todayTestKit.js";
import type { AppServices } from "../../services/types.js";
import { useWordActions } from "../useWordActions.js";
import { Around, button, foot, later, open, region, says, word } from "./wordCardTestKit.js";

/** Calls wait at the gate while it is shut. */
function gate() {
  let shut = false;
  const waiting: (() => void)[] = [];
  return {
    shut: () => void (shut = true),
    open: () => {
      shut = false;
      for (const go of waiting.splice(0)) go();
    },
    pass: async () => {
      if (shut) await new Promise<void>((go) => waiting.push(go));
    },
  };
}

async function real() {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "d" });
  const profile = defaultProfile("nl", [], "native");
  await repo.append({ type: "LanguageProfileSet", profile });
  const [save, server, dictionary] = [gate(), gate(), gate()];
  const none = () => Promise.reject(new Error("none"));
  const live = createLiveWords({
    repo,
    lang: async () => "nl",
    learner: createLearnerCache(repo, async () => "nl"),
    dictionary: {
      dictionaryFor: async (words: string[]) => {
        await dictionary.pass();
        return Object.fromEntries(
          words.map((w) => [w, [{ pos: "noun", article: null, glosses: [`${w}-en`] }]]),
        );
      },
      baseHere: async () => null,
    },
    texts: { view: async () => null },
    profile: async () => profile,
    todayWords: async () => [],
    anki: none,
    ankiSnapshot: none,
    nlp: async () => {
      await server.pass();
      return none();
    },
    synced: () => undefined,
  } as unknown as LiveWordsDeps).services;
  const services: AppServices = {
    ...createMockServices({ latencyMs: 0, native: true }),
    ...live,
    addToAnki: async (entry, opts) => {
      await save.pass();
      return live.addToAnki(entry, opts);
    },
  };
  const cards = async (key: string) => (await repo.word("nl", key))?.noteIds.length ?? 0;
  return { repo, services, live, cards, save, server, dictionary };
}

const LEARN = "Learn “gracht-en”";
const tick = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));
/** Press Learn when it is there. */
async function pressLearn() {
  await later();
  const learn = within(foot()).queryByRole("button", { name: LEARN });
  if (learn) fireEvent.click(learn);
  await tick(100);
}

describe("the word card on a real database", () => {
  it.each([
    ["with another word open", true],
    ["with the word still open", false],
  ])(
    "a read from before the save that ends after it, %s",
    async (_how, away) => {
      const { services, cards, save, dictionary } = await real();
      const user = open(services);
      await user.click(word("fiets"));
      await button(/Learn/);
      await user.click(word("gracht"));
      const learn = await button(LEARN);
      save.shut();
      await user.click(learn);
      dictionary.shut();
      await user.click(word("other gracht"));
      await tick(100);
      if (away) await user.click(word("fiets"));
      save.open();
      await tick(150);
      dictionary.open();
      await tick(150);
      if (away) await user.click(word("other gracht"));
      await region("gracht");
      // Until its time is over, Undo has the place of Learn.
      await waitFor(
        () => expect(within(foot()).queryByRole("button", { name: "Undo" })).toBeNull(),
        { timeout: 7500 },
      );
      await pressLearn();
      expect(await cards("gracht")).toBe(1);
      await says("Learning, new card");
    },
    20_000,
  );

  it("Learn on a new card says that you learn it next, also when the card opens again", async () => {
    const { repo, services } = await real();
    // As the words of a level are: a new card with a place far back, and no word you added.
    const level = cardsOf([{ key: "gracht", id: 7, position: 900 }]);
    if (level.type !== "NativeNotesAdded") throw new Error("no cards");
    for (const note of level.notes) note.tags = ["vuurtoren::starter"];
    await repo.append(level);
    const user = open(services);
    await user.click(word("gracht"));
    await says(/^New card$/);
    expect(await button(/^Learn/)).toHaveClass("k-btn--primary");
    await user.click(await button(/^Learn/));
    await says(/^New card\. You learn it next\.$/);
    // There is nothing left to press for: Learn stays, and it is not the filled button.
    expect(await button(/^Learn/)).not.toHaveClass("k-btn--primary");
    await later();
    await user.click(word("fiets"));
    await region("fiets");
    await later();
    await user.click(word("gracht"));
    await region("gracht");
    await says(/^New card\. You learn it next\.$/);
  });

  it("a server that does not answer leaves Undo and the other words on", async () => {
    const { services, cards, server } = await real();
    const user = open(services);
    await user.click(word("fiets"));
    await button(/Learn/);
    await user.click(word("gracht"));
    const learn = await button(LEARN);
    server.shut();
    await user.click(learn);
    await says("Added, new card");
    await waitFor(async () => expect(await button("Undo")).toBeEnabled());
    expect(await cards("gracht")).toBe(1);

    await user.click(word("fiets"));
    await region("fiets");
    expect(await button("Learn “fiets-en”")).toBeEnabled();
    expect(await button("I know it")).toBeEnabled();

    await user.click(word("gracht"));
    await region("gracht");
    await later();
    await user.click(await button("Undo"));
    await waitFor(async () => expect(await cards("gracht")).toBe(0));
    // The card's own state is read again before it can be learned again.
    expect(await button(LEARN)).toBeDisabled();
    server.open();
    await waitFor(async () => expect(await button(LEARN)).toBeEnabled());
  });

  it("two words saved at once: Undo of the first leaves the second its own", async () => {
    const { services, live, cards } = await real();
    const user = open(services);
    const undo = gate();
    services.removeWord = async (id) => {
      await undo.pass();
      return live.removeWord!(id);
    };
    await user.click(word("gracht"));
    await user.click(await button(LEARN));
    await waitFor(async () => expect(await button("Undo")).toBeEnabled());
    await later();
    undo.shut();
    await user.click(await button("Undo"));
    await user.click(word("fiets"));
    await region("fiets");
    await later();
    await user.click(await button("Learn “fiets-en”"));
    await says("Added, new card");
    undo.open();
    await waitFor(async () => expect(await cards("gracht")).toBe(0));
    await later();
    await user.click(await button("Undo"));
    await waitFor(async () => expect(await cards("fiets")).toBe(0));
  });

  it("I know it on a card you have can be taken back after Undo's time", async () => {
    const { services, live } = await real();
    await live.addToAnki(await live.inspectWord("gracht"));
    const user = open(services);
    await user.click(word("gracht"));
    const know = await button("I know it");
    know.focus();
    await user.keyboard("{Enter}");
    await waitFor(async () => expect(await button("Undo")).toHaveFocus());
    const again = await within(foot()).findByRole(
      "button",
      { name: "Learn it again" },
      { timeout: 7500 },
    );
    await says("Known, marked by you");
    expect(again).toHaveFocus();
    await tick(520);
    await user.click(again);
    await says("Learning, new card");
    expect((await live.inspectWord("gracht")).anki.status).toBe("new");
  }, 20_000);

  it.each([
    ["gracht", "fiets"],
    ["fiets", "gracht"],
  ])("two names of one word: what %s does shows under %s", async (acts, other) => {
    const { repo, services, live } = await real();
    for (const key of [acts, other]) await live.addToAnki(await live.inspectWord(key));
    await joinWords(repo, "gracht", "fiets");
    expect((await repo.nativeWordsNow("nl")).size).toBe(1);
    const user = open(services);
    await user.click(word(other));
    await says("Learning, new card");
    await user.click(word(acts));
    await region(acts);
    await says("Learning, new card");
    await later();
    await user.click(await button("I know it"));
    await says("Known, marked just now");
    await user.click(word(other));
    await region(other);
    await says("Known, marked by you");
    await user.click(word(acts));
    await region(acts);
    await later();
    await user.click(await button("Undo"));
    await says("Learning, new card");
    await user.click(word(other));
    await region(other);
    await says("Learning, new card");
  });
});

/** A card of the reader or Words: it has no check of its own on an old copy. */
function OldCard({ of }: { of: string }) {
  const services = useServices();
  const { data } = useQuery({
    queryKey: ["inspect-word", of],
    queryFn: () => services.inspectWord(of.trim()),
  });
  const { onAddToAnki, busy } = useWordActions("reading").props(data ?? null);
  const can = (e: InspectorEntry | undefined) => e?.anki.status === "absent" && !busy;
  return can(data) ? (
    <button type="button" onClick={onAddToAnki}>
      Learn
    </button>
  ) : null;
}

it("the reader's card shows no copy of the word from before its save", async () => {
  const { services, cards, dictionary } = await real();
  // The space gives the same word a second copy, as in another sentence.
  const page = (of: string) => (
    <Around services={services}>
      <OldCard key={of} of={of} />
    </Around>
  );
  const { rerender } = render(page("gracht "));
  await screen.findByRole("button", { name: "Learn" });
  rerender(page("gracht"));
  await userEvent.click(await screen.findByRole("button", { name: "Learn" }));
  await waitFor(() => expect(screen.queryByRole("button", { name: "Learn" })).toBeNull());
  dictionary.shut();
  rerender(page("gracht "));
  await tick(50);
  expect(screen.queryByRole("button", { name: "Learn" })).toBeNull();
  dictionary.open();
  await tick(50);
  expect(await cards("gracht")).toBe(1);
});
