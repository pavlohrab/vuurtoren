import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { examBank } from "@app/content";
import { createMockServices } from "../services/mock.js";
import type { ExamAttemptInput } from "../services/examTypes.js";
import {
  type OpenExam,
  clearOpenExam,
  isHandedIn,
  keepAttempt,
  openedBy,
  readOpenExam,
  recordKept,
  saveOpenExam,
} from "./openExam.js";

const text = examBank().lezen.find((t) => t.set === 1)!;
const q = text.questions[0]!;
const fragment = examBank().luisteren.find((f) => f.set === 1)!;

const exam = (patch: Partial<OpenExam> = {}): OpenExam => ({
  part: "lezen",
  setId: "set:1",
  timed: true,
  seed: "1-a",
  index: 1,
  answers: { [q.id]: 2 },
  plays: {},
  elapsedMs: 61_000,
  savedAt: 1,
  ...patch,
});
const attempt = (patch: Partial<ExamAttemptInput> = {}): ExamAttemptInput => ({
  part: "lezen",
  mode: "exam",
  setId: "set:1",
  correct: 1,
  total: 25,
  passMark: 18,
  durationMs: 61_234,
  missed: [],
  words: [],
  at: 1_000,
  ...patch,
});

beforeEach(() => localStorage.clear());
afterEach(() => vi.restoreAllMocks());

describe("the open exam", () => {
  it("comes back as it was saved, one for each set", () => {
    saveOpenExam(exam(), "me");
    saveOpenExam(exam({ setId: "set:2", answers: {}, index: 0 }), "me");
    const e = exam({ part: "luisteren", answers: {}, plays: { [fragment.id]: 1 } });
    saveOpenExam(e, "me");
    expect(readOpenExam("lezen", "set:1")).toEqual(exam());
    expect(readOpenExam("lezen", "set:2")?.index).toBe(0);
    expect(readOpenExam("luisteren", "set:1")).toEqual(e);
    clearOpenExam("lezen", "set:1");
    expect(readOpenExam("lezen", "set:1")).toBeNull();
    expect(readOpenExam("lezen", "set:2")).not.toBeNull();
  });

  it.each([
    ["an unknown question", { answers: { nope: 1 } }],
    ["a choice that is not there", { answers: { [q.id]: 9 } }],
    ["a place past the end", { index: 99 }],
    ["a time that is no number", { elapsedMs: null as unknown as number }],
    ["a time before the start", { elapsedMs: -1 }],
    ["an unknown fragment", { plays: { nope: 1 } }],
    ["no answers", { answers: null as unknown as Record<string, number> }],
    ["no timer choice", { timed: 1 as unknown as boolean }],
  ])("%s starts again", (_, patch) => {
    saveOpenExam(exam(patch), "me");
    expect(readOpenExam("lezen", "set:1")).toBeNull();
  });

  it("a set that is not there, or a value that can't be read, starts again", () => {
    saveOpenExam(exam({ setId: "set:99" }), "me");
    expect(readOpenExam("lezen", "set:99")).toBeNull();
    expect(readOpenExam("schrijven", "set:1")).toBeNull();
    saveOpenExam(exam(), "me");
    for (const key of Object.keys(localStorage)) localStorage.setItem(key, "{broken");
    expect(readOpenExam("lezen", "set:1")).toBeNull();
  });

  it("a question with other words starts again", () => {
    saveOpenExam(exam(), "me");
    const before = q.options[0]!;
    try {
      q.options[0] = "Iets anders.";
      expect(readOpenExam("lezen", "set:1")).toBeNull();
    } finally {
      q.options[0] = before;
    }
    expect(readOpenExam("lezen", "set:1")).not.toBeNull();
  });

  it("holds no right answer", () => {
    saveOpenExam(exam({ answers: {} }), "me");
    const kept = JSON.stringify({ ...localStorage });
    expect(kept).not.toContain("explain");
    for (const x of text.questions) expect(kept).not.toContain(x.options[x.answer]!);
  });

  it("a full storage keeps no older time", () => {
    saveOpenExam(exam({ elapsedMs: 1_000 }), "me");
    const set = Storage.prototype.setItem;
    // Full: only what is not longer than the room that is free fits.
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(function (this: Storage, k, v) {
      if (this.getItem(k) !== null) throw new Error("full");
      set.call(this, k, v);
    });
    saveOpenExam(exam({ elapsedMs: 90_000 }), "me");
    expect(readOpenExam("lezen", "set:1")?.elapsedMs).toBe(90_000);
    vi.mocked(Storage.prototype.setItem).mockImplementation(() => {
      throw new Error("full");
    });
    saveOpenExam(exam({ elapsedMs: 95_000 }), "me");
    expect(readOpenExam("lezen", "set:1")).toBeNull();
  });

  it("names the window that has it", () => {
    expect(openedBy("lezen", "set:1")).toBeNull();
    saveOpenExam(exam(), "me");
    expect(openedBy("lezen", "set:1")).toBe("me");
  });
});

describe("an attempt that was handed in", () => {
  it("is recorded once, also when it is asked for again", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const before = (await services.examAttempts()).length;
    expect(keepAttempt("kept-0", attempt())).toBe(true);
    expect(keepAttempt("kept-0", attempt({ durationMs: 70_000 }))).toBe(false);
    expect(isHandedIn("kept-0")).toBe(true);
    await Promise.all([recordKept(services), recordKept(services)]);
    await recordKept(services);
    expect((await services.examAttempts()).length).toBe(before + 1);
    expect(keepAttempt("kept-0", attempt())).toBe(false);
  });

  it("is kept when the save fails, and saved later", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const before = (await services.examAttempts()).length;
    keepAttempt("kept-1", attempt());
    const broken = { ...services, recordExamAttempt: () => Promise.reject(new Error("full")) };
    await expect(recordKept(broken)).rejects.toThrow("full");
    await recordKept(services);
    expect((await services.examAttempts()).length).toBe(before + 1);
  });

  it("is recorded by the next start of the app, and not again when it was saved already", async () => {
    const services = createMockServices({ latencyMs: 0 });
    const n = (await services.examAttempts()).length;
    keepAttempt("closed-1", attempt({ durationMs: 1111 }));
    keepAttempt("closed-2", attempt({ durationMs: 2222 }));
    await services.recordExamAttempt(attempt({ durationMs: 2222 }));
    vi.resetModules();
    const next = await import("./openExam.js");
    await next.recordKept(services);
    const all = (await services.examAttempts()).slice(n);
    expect(all.map((a) => a.durationMs)).toEqual([2222, 1111]);
    expect(next.isHandedIn("closed-1")).toBe(true);
  });

  it("is known by when it was handed in: the database rounds its time", async () => {
    const services = createMockServices({ latencyMs: 0 });
    // Two that ran out of time with the same score. The first was saved, and the app closed.
    keepAttempt("round-1", attempt({ durationMs: 3_900_000.25, at: 5_000 }));
    keepAttempt("round-2", attempt({ durationMs: 3_900_000.25, at: 6_000 }));
    await services.recordExamAttempt(attempt({ durationMs: 3_900_000, at: 5_000 }));
    vi.resetModules();
    const next = await import("./openExam.js");
    await next.recordKept(services);
    const all = await services.examAttempts();
    const mine = all.filter((a) => Math.round(a.durationMs) === 3_900_000);
    expect(mine.map((a) => a.at)).toEqual([5_000, 6_000]);
  });

  it("is recorded with a blocked storage too", async () => {
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    const services = createMockServices({ latencyMs: 0 });
    expect(keepAttempt("9-z", attempt({ durationMs: 9999 }))).toBe(true);
    expect(keepAttempt("9-z", attempt())).toBe(false);
    await recordKept(services);
    await recordKept(services);
    const all = await services.examAttempts();
    expect(all.filter((a) => a.durationMs === 9999)).toHaveLength(1);
  });
});
