/** What is written through the repository is counted, whoever writes it. */
import { afterEach, describe, expect, it, vi } from "vitest";
import { type VuurtorenRepository, contentHash, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { nextStudyDayStart } from "@app/core";
import { onPlanWritten, watchServer, watchWrites, writesSoFar } from "./studyWrites.js";
import {
  AT_9,
  HOUR,
  closeAll,
  dueCards,
  dueItems,
  storyText,
  sync,
  tappedFour,
  todaySetup,
} from "./todayTestKit.js";
import { tapped } from "./todayEvents.js";

afterEach(closeAll);

/** How many writes were counted during `work`. */
async function counted(work: () => Promise<unknown>): Promise<number> {
  const before = writesSoFar();
  await work().catch(() => undefined);
  return writesSoFar() - before;
}

describe("a write is counted", () => {
  it("an answer, a tap and a new plan, over the real services", async () => {
    const kit = await todaySetup({ events: tappedFour(), starter: [] });
    const plans = vi.fn();
    const off = onPlanWritten(plans);
    expect(await counted(() => kit.services.today())).toBeGreaterThan(0);
    expect(plans).toHaveBeenCalledTimes(1);
    expect(await counted(() => kit.repo.appendAll(tapped("t1", ["brug"], AT_9)))).toBeGreaterThan(
      0,
    );
    expect(plans).toHaveBeenCalledTimes(1);
    off();
  });

  it("the analysis of a text that ends in the background", async () => {
    const kit = await todaySetup({ events: storyText("t1", "Hier is brug."), starter: [] });
    const text = (await kit.repo.getText("t1"))!;
    const analysis = {
      textId: "t1",
      contentHash: contentHash(text.content),
      tokens: text.tokens ?? [],
      analyzerVersion: "9",
    };
    expect(await counted(() => kit.repo.saveTextAnalysis(analysis))).toBeGreaterThan(0);
  });

  it("a sync that brought something, and not one that brought nothing", async () => {
    const a = await todaySetup({ events: tappedFour(), deviceId: "a" });
    const b = await todaySetup({ deviceId: "b" });
    expect(await counted(() => sync(a, b))).toBeGreaterThan(0);
    expect(await counted(() => a.repo.importEvents([]))).toBe(0);
  });

  it("one that failed, as a part of it can be saved", async () => {
    const append = async () => {
      throw new Error("full");
    };
    const repo = watchWrites({ append } as unknown as VuurtorenRepository);
    expect(await counted(() => repo.append({} as never))).toBeGreaterThan(0);
  });

  it("tells of a plan only when it was saved: one that is made again at once would never end", async () => {
    let full = true;
    const append = async () => {
      if (full) throw new Error("full");
    };
    const repo = watchWrites({ append } as unknown as VuurtorenRepository);
    const plans = vi.fn();
    const off = onPlanWritten(plans);
    await counted(() => repo.append({ type: "TodayPlanned" } as never));
    expect(plans).not.toHaveBeenCalled();
    full = false;
    await repo.append({ type: "TodayPlanned" } as never);
    expect(plans).toHaveBeenCalledTimes(1);
    off();
  });

  it("whichever method of the repository writes, but for those that change nothing here", async () => {
    const { repo: real } = await todaySetup({ starter: [] });
    const all = { ...real };
    const counts = watchWrites(all);
    const names = Object.keys(all) as (keyof VuurtorenRepository)[];
    // By its source, so a new method that writes is in it without being named here.
    const plain = await createRepository(await createNodeDriver());
    const writing = names.filter((name) =>
      /\bwrite\w*\(|"write"|\.transaction\(/.test(String(plain[name])),
    );
    await plain.close();
    expect(writing).toEqual(expect.arrayContaining(["append", "saveTextBundle", "importEvents"]));
    const missed = writing.filter((name) => counts[name] === all[name]);
    expect(missed.sort()).toEqual(
      ["analyzerSeen", "close", "compact", "exclusive", "putBlob", "setSyncState"].sort(),
    );
  });

  it("and reads are not", async () => {
    const kit = await todaySetup({ events: tappedFour(), starter: [] });
    await kit.services.today();
    await kit.services.slips("practice", { noVoice: true });
    expect(await counted(() => kit.services.slips("practice", { noVoice: true }))).toBe(0);
    expect(await counted(() => kit.services.practiceOverview())).toBe(0);
  });
});

describe("the server for practice", () => {
  const server = () => {
    let away = false;
    const data = watchServer({
      forms: async () => ({}),
      similar: async () => ({}),
      sentences: async () => ({}),
      degraded: () => away,
    });
    return {
      ask: () => data.forms("nl", [{ lemma: "brug", pos: "NOUN" }]),
      askNothing: () => data.forms("nl", []),
      goes: (to: boolean) => void (away = to),
    };
  };

  it("that goes away or comes back is counted once each", async () => {
    const { ask, goes } = server();
    expect(await counted(ask)).toBe(0);
    goes(true);
    expect(await counted(ask)).toBe(1);
    expect(await counted(ask)).toBe(0);
    goes(false);
    expect(await counted(ask)).toBe(1);
  });

  it("that was never there is not a change", async () => {
    const { ask, askNothing, goes } = server();
    // Nothing is asked of it, so it says nothing of the server.
    expect(await counted(askNothing)).toBe(0);
    goes(true);
    expect(await counted(ask)).toBe(0);
    goes(false);
    expect(await counted(ask)).toBe(1);
  });
});

it("what becomes due by the clock later in the study day is in the numbers from its start", async () => {
  const kit = await todaySetup({
    events: [...tappedFour(), dueCards(3, 100, AT_9 + 3 * HOUR), ...dueItems(4, AT_9 + 5 * HOUR)],
    starter: [],
  });
  await kit.services.today();
  const numbers = async () => ({
    slips: await kit.services.slips("practice", { noVoice: true }),
    overview: await kit.services.practiceOverview(),
  });
  const now = await numbers();
  for (let at = AT_9 + HOUR; at < nextStudyDayStart(AT_9); at += 3 * HOUR) {
    kit.clock.set(at);
    kit.dropCaches();
    expect(await numbers()).toEqual(now);
  }
});
