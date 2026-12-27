/** What was written makes the numbers old that go by it (learnerData.ts). */
import { QueryClient, QueryObserver } from "@tanstack/react-query";
import { afterEach, describe, expect, it, vi } from "vitest";
import { learnerChanged, watchLearner } from "./learnerData.js";
import { isSaving } from "./screens/answerSaves.js";
import type { AppServices } from "./services/types.js";
import { closeAll, saved, tappedFour, todaySetup } from "./services/todayTestKit.js";

afterEach(closeAll);

const SLIPS = ["slips", "practice", true];

/** The slip of tapped words, read as Practice reads it: again only when it is old. */
async function reader() {
  const kit = await todaySetup({ events: tappedFour(), starter: [] });
  const qc = new QueryClient();
  const services = watchLearner(kit.services as unknown as AppServices, qc);
  const met = async () => {
    const slips = await qc.fetchQuery({
      queryKey: SLIPS,
      queryFn: () => services.slips("practice", { noVoice: true }),
      staleTime: Infinity,
    });
    return [...(slips.met?.keys ?? [])].sort();
  };
  return { kit, qc, services, met };
}

describe("a number is read again after", () => {
  const ALL = ["brug", "fiets", "gracht", "haven"];
  const but = (key: string) => ALL.filter((k) => k !== key);

  it("a word marked as known, and its Undo", async () => {
    const { services, met } = await reader();
    expect(await met()).toEqual(ALL);
    const { undo } = await services.markKnown(await services.inspectWord("brug"));
    expect(await met()).toEqual(but("brug"));
    await services.undoKnown!(undo!);
    expect(await met()).toEqual(ALL);
  });

  it("a sync that brought something", async () => {
    const { kit, qc, met } = await reader();
    expect(await met()).toEqual(ALL);
    await kit.repo.append(saved(["brug"]));
    kit.dropCaches();
    await learnerChanged(qc);
    expect(await met()).toEqual(but("brug"));
  });
});

/** The writers are told apart by name only, so one that answers nothing will do. */
it.each([
  "answerExercise",
  "answerReview",
  "undoReview",
  "recordLookup",
  "addConversationWord",
  "checkBookItem",
  "saveLanguageProfile",
  "syncAnki",
  "addToAnki",
  "removeWord",
  "learnNext",
  "relearnWord",
  "resetWordState",
  "deleteText",
  "mergePair",
] as const)("%s makes the slips old, also when it fails", async (name) => {
  const qc = new QueryClient();
  for (const fails of [false, true]) {
    qc.setQueryData(SLIPS, 5);
    const write = async () => {
      if (fails) throw new Error("full");
    };
    const services = watchLearner({ [name]: write } as unknown as AppServices, qc);
    await (services[name] as () => Promise<unknown>)().catch(() => {});
    expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(true);
  }
});

it.each(["keepReview", "keepUndo", "keepKnown"] as const)(
  "%s makes the slips old once its save is done, also when it fails",
  async (name) => {
    const qc = new QueryClient();
    for (const fails of [false, true]) {
      qc.setQueryData(SLIPS, 5);
      const keep = () => async () => {
        if (fails) throw new Error("full");
      };
      const services = watchLearner({ [name]: keep } as unknown as AppServices, qc);
      const save = (services[name] as () => () => Promise<unknown>)();
      expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(false);
      await save().catch(() => {});
      expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(true);
    }
  },
);

it("an answer makes the words by skill and the grammar scores old", async () => {
  const qc = new QueryClient();
  qc.setQueryData(["wordSkills"], 1);
  qc.setQueryData(["grammarScores"], 1);
  const services = watchLearner({ answerExercise: async () => ({}) } as unknown as AppServices, qc);
  await services.answerExercise({} as never, {} as never);
  expect(qc.getQueryState(["wordSkills"])!.isInvalidated).toBe(true);
  expect(qc.getQueryState(["grammarScores"])!.isInvalidated).toBe(true);
});

describe("a read that began before the write", () => {
  const slow = () => {
    const ends: ((n: number) => void)[] = [];
    const queryFn = vi.fn(() => new Promise<number>((done) => ends.push(done)));
    return { ends, queryFn };
  };

  it("begins again when a page waits for it", async () => {
    const qc = new QueryClient();
    const { ends, queryFn } = slow();
    const stop = new QueryObserver(qc, { queryKey: SLIPS, queryFn }).subscribe(() => {});
    await learnerChanged(qc);
    ends[0]!(5);
    await vi.waitFor(() => expect(queryFn).toHaveBeenCalledTimes(2));
    ends[1]!(3);
    await vi.waitFor(() => expect(qc.getQueryData(SLIPS)).toBe(3));
    expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(false);
    stop();
  });

  it("is dropped when no page waits for it", async () => {
    const qc = new QueryClient();
    qc.setQueryData(SLIPS, 5);
    const { ends, queryFn } = slow();
    void qc.fetchQuery({ queryKey: SLIPS, queryFn }).catch(() => {});
    await learnerChanged(qc);
    ends[0]!(5);
    await new Promise((r) => setTimeout(r, 10));
    expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(true);
    expect(queryFn).toHaveBeenCalledTimes(1);
  });
});

it("an answer starts no read of what is only shown, and a tap makes only the offers and the count old", async () => {
  const qc = new QueryClient();
  const queryFn = vi.fn(async () => 1);
  const stop = new QueryObserver(qc, { queryKey: ["texts"], queryFn }).subscribe(() => {});
  await vi.waitFor(() => expect(qc.getQueryData(["texts"])).toBe(1));
  const services = watchLearner(
    { recordLookup: async () => {}, answerExercise: async () => ({}) } as unknown as AppServices,
    qc,
  );
  const count = ["practice", "overview", 10];
  qc.setQueryData(count, {});
  await services.recordLookup("t1", "brug");
  expect(qc.getQueryState(["texts"])!.isInvalidated).toBe(false);
  // A tapped word can be a new one to practice.
  expect(qc.getQueryState(count)!.isInvalidated).toBe(true);
  await services.answerExercise({} as never, {} as never);
  expect(qc.getQueryState(["texts"])!.isInvalidated).toBe(true);
  expect(queryFn).toHaveBeenCalledTimes(1);
  stop();
});

it("the step on the word card is a read: it ends, and makes nothing old", async () => {
  const kit = await todaySetup({ events: tappedFour(), starter: [] });
  const qc = new QueryClient();
  const services = watchLearner(kit.services as unknown as AppServices, qc);
  qc.setQueryData(SLIPS, 5);
  // A read that makes itself old would never end.
  const queryFn = vi.fn(() => {
    if (queryFn.mock.calls.length > 5) throw new Error("read again and again");
    return services.creditRung("brug");
  });
  const queryKey = ["practice", "rung", "brug"];
  const stop = new QueryObserver(qc, { queryKey, queryFn, retry: false }).subscribe(() => {});
  try {
    await vi.waitFor(() => expect(qc.getQueryState(queryKey)!.status).toBe("success"));
    expect(queryFn).toHaveBeenCalledTimes(1);
    expect(qc.getQueryState(SLIPS)!.isInvalidated).toBe(false);
  } finally {
    stop();
  }
});

it.each(["recordLookup", "markKnown", "undoKnown"] as const)(
  "%s is on its way from the press, before anything is written",
  async (name) => {
    let end!: () => void;
    const write = () => new Promise<void>((done) => (end = done));
    const services = watchLearner({ [name]: write } as unknown as AppServices, new QueryClient());
    const save = (services[name] as () => Promise<unknown>)();
    expect(isSaving()).toBe(true);
    end();
    await save;
    await vi.waitFor(() => expect(isSaving()).toBe(false));
  },
);
