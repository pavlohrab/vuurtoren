import { describe, expect, it, vi } from "vitest";
import type { SegmentPlan } from "@app/core";
import { pageSaves, pagesUpTo, pageSpeed, tapPage } from "./readingSession.js";

/** A page of `n` words from token `from`, each word keyed `w<i>`. */
const page = (index: number, from: number, n: number): SegmentPlan =>
  ({
    segment: { index, tokenStart: from, tokenEnd: from + n, charStart: from, charEnd: from + n },
    tokens: Array.from({ length: n }, (_, k) => ({
      i: from + k,
      key: `w${from + k}`,
      label: "known",
    })),
    clozes: [],
  }) as unknown as SegmentPlan;

/** A save that waits until `settle` is called, then succeeds or fails. */
function held() {
  const calls: ((fail?: boolean) => void)[] = [];
  const save = vi.fn(
    () =>
      new Promise<void>((ok, no) =>
        calls.push((fail) => (fail ? no(new Error("Disk is full")) : ok())),
      ),
  );
  const settle = async (fail = false) => {
    await vi.waitFor(() => expect(calls).not.toHaveLength(0));
    calls.shift()!(fail);
  };
  return { save, settle };
}

describe("pageSaves: each page is recorded once", () => {
  it("two records of one page save it once", async () => {
    const report = vi.fn();
    const saves = pageSaves(report);
    const { save, settle } = held();
    const a = saves.record(0, save);
    const b = saves.record(0, save);
    await settle();
    expect(await Promise.all([a, b])).toEqual([true, true]);
    expect(save).toHaveBeenCalledTimes(1);
    // Recorded: a later pass or Finish does not send it again.
    expect(await saves.record(0, save)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
    expect(report).not.toHaveBeenCalled();
  });

  it("a page whose save failed is saved again by the next pass or Finish", async () => {
    const report = vi.fn();
    const saves = pageSaves(report);
    const { save, settle } = held();
    const first = saves.record(0, save);
    await settle(true);
    expect(await first).toBe(false);
    expect(report).toHaveBeenCalledTimes(1);
    const again = saves.record(0, save);
    await settle();
    expect(await again).toBe(true);
    expect(save).toHaveBeenCalledTimes(2);
  });

  it("a failed save shared by a pass and Finish shows one error, and the page is tried again", async () => {
    const report = vi.fn();
    const saves = pageSaves(report);
    const { save, settle } = held();
    const pass = saves.record(0, save);
    const finish = saves.record(0, save);
    await settle(true);
    expect(await pass).toBe(false);
    // Finish tries the page itself; that one fails too.
    await settle(true);
    expect(await finish).toBe(false);
    expect(save).toHaveBeenCalledTimes(2);
    expect(report).toHaveBeenCalledTimes(1);
  });

  it("a page that went in before a later step failed is not sent again", async () => {
    const report = vi.fn();
    const saves = pageSaves(report);
    const save = vi.fn(async (recorded: () => void) => {
      recorded();
      throw new Error("Storage is full");
    });
    expect(await saves.record(0, save)).toBe(false);
    expect(report).toHaveBeenCalledTimes(1);
    expect(await saves.record(0, save)).toBe(true);
    expect(save).toHaveBeenCalledTimes(1);
  });

  it("a page passed unseen is saved again by a later pass, and once it is read not again", async () => {
    const saves = pageSaves(vi.fn());
    const unseen = vi.fn(async (recorded: (seen?: boolean) => void) => recorded(false));
    const read = vi.fn(async (recorded: (seen?: boolean) => void) => recorded());
    expect(await saves.record(0, unseen)).toBe(true);
    expect(saves.unseen(0)).toBe(true);
    expect(await saves.record(0, read)).toBe(true);
    expect(saves.unseen(0)).toBe(false);
    expect(await saves.record(0, read)).toBe(true);
    expect(unseen).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledTimes(1);
  });

  it("a page before the resume point is not sent", async () => {
    const saves = pageSaves(vi.fn());
    const save = vi.fn(async () => {});
    expect(await saves.record(0, save, true)).toBe(true);
    expect(save).not.toHaveBeenCalled();
  });

  it("stop waits for the save in flight, and no page is recorded after it", async () => {
    const saves = pageSaves(vi.fn());
    const { save, settle } = held();
    const pass = saves.record(0, save);
    let stopped = false;
    const stop = saves.stop().then(() => (stopped = true));
    await Promise.resolve();
    expect(stopped).toBe(false);
    await settle();
    await stop;
    expect(await pass).toBe(true);
    expect(await saves.record(1, save)).toBe(false);
    expect(save).toHaveBeenCalledTimes(1);
    // Mark as not read failed: recording goes on.
    saves.go();
    const next = saves.record(1, save);
    await settle();
    expect(await next).toBe(true);
  });
});

describe("the pages a pass records", () => {
  it("are the pages from the current one up to the page reached, the current one as frozen", () => {
    const plans = [page(0, 0, 3), page(1, 3, 3), page(2, 6, 3)];
    const frozen = page(0, 0, 3);
    expect(pagesUpTo(plans, frozen, 0, 2)).toEqual([
      [0, frozen],
      [1, plans[1]],
    ]);
    expect(pagesUpTo(plans, frozen, 1, 3).map(([k]) => k)).toEqual([1, 2]);
  });
});

describe("a tap is counted under its own page", () => {
  const plans = [page(0, 0, 3), page(1, 3, 3)];
  it("a word of the next page, tapped while the first is current, is the next page's", () => {
    expect(tapPage(plans, plans[0], 0, 4)).toEqual({ seg: 1, key: "w4" });
  });
  it("a word of the current page takes its key from the frozen plan", () => {
    const frozen = { ...plans[0]!, tokens: [{ i: 1, key: "frozen" }] } as unknown as SegmentPlan;
    expect(tapPage(plans, frozen, 0, 1)).toEqual({ seg: 0, key: "frozen" });
  });
});

describe("the reading speed", () => {
  it("comes from the recorded page's own words and the time it was open", () => {
    const long = page(0, 0, 60);
    // 60 words in 30 s is 120 words a minute; the average leans on the past (100).
    expect(pageSpeed(100, long, 30_000)).toBe(106);
    // A short page says nothing.
    expect(pageSpeed(100, page(1, 0, 10), 30_000)).toBe(100);
  });
});
