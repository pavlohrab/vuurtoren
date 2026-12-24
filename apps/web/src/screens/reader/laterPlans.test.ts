import { describe, expect, it } from "vitest";
import type { SegmentPlan } from "@app/core";
import { withLaterPlans, withUsedPlans } from "../readingSession.js";
import type { ReadingView } from "../../services/types.js";

const plan = (i: number, budget: number, start = i * 10): SegmentPlan =>
  ({
    segment: { index: i, tokenStart: 0, tokenEnd: 0, charStart: start, charEnd: start + 10 },
    tokens: [],
    coverage: 1,
    newTypes: [],
    introduce: Array.from({ length: budget }, (_, k) => k),
    gloss: [],
    clozes: [],
  }) as unknown as SegmentPlan;
const view = (plans: SegmentPlan[]) => ({ plans }) as unknown as ReadingView;

describe("the next pages get the new amount of help at the turn", () => {
  it("keeps this page and the ones before, takes the fresh plans after it", () => {
    const old = view([plan(0, 3), plan(1, 3), plan(2, 3)]);
    const fresh = view([plan(0, 1), plan(1, 1), plan(2, 1)]);
    const next = withLaterPlans(old, fresh, 1);
    expect(next.plans.map((p) => p.introduce.length)).toEqual([3, 3, 1]);
  });

  it("leaves the view alone when the pages aren't the same pages", () => {
    const old = view([plan(0, 3), plan(1, 3)]);
    const moved = view([plan(0, 1), plan(1, 1, 12)]);
    expect(withLaterPlans(old, moved, 0)).toBe(old);
    expect(withLaterPlans(old, view([plan(0, 1)]), 0)).toBe(old);
  });
});

describe("the text planned again after a word changed", () => {
  type Label = SegmentPlan["tokens"][number]["label"];
  const page = (words: [string, Label][], i = 0): SegmentPlan => ({
    ...plan(i, 0),
    tokens: words.map(([key, label], k) => ({ i: i * 10 + k, key, label, pKnown: 1 })),
    gloss: words.filter(([, l]) => l === "gloss").map(([k]) => k),
    clozes: words.flatMap(([, l], k) => (l === "cloze" ? [i * 10 + k] : [])),
  });
  const labels = (p: SegmentPlan) => p.tokens.map((t) => t.label);

  it("a used page keeps its blanks and takes only the changed word's state", () => {
    const old = view([
      page([
        ["fiets", "cloze"],
        ["gracht", "gloss"],
        ["toren", "gloss"],
      ]),
    ]);
    const fresh = view([
      page([
        ["fiets", "known"],
        ["gracht", "known"],
        ["toren", "new"],
      ]),
    ]);
    const next = withUsedPlans(old, fresh, new Map([["gracht", "known" as const]]), () => true)
      .plans[0]!;
    expect(labels(next)).toEqual(["cloze", "known", "gloss"]);
    expect(next.clozes).toEqual([0]);
    expect(next.gloss).toEqual(["toren"]);
  });

  it("the changed word does not become a new blank on a used page, and a blank stays one", () => {
    const old = view([
      page([
        ["gracht", "gloss"],
        ["fiets", "cloze"],
      ]),
    ]);
    const fresh = view([
      page([
        ["gracht", "cloze"],
        ["fiets", "known"],
      ]),
    ]);
    const next = withUsedPlans(
      old,
      fresh,
      new Map([
        ["gracht", "known" as const],
        ["fiets", "known" as const],
      ]),
      () => true,
    ).plans[0]!;
    expect(labels(next)).toEqual(["known", "cloze"]);
    expect(next.clozes).toEqual([1]);
  });

  it("Learn turns a word that would be a new blank on a used page into a learning word", () => {
    const old = view([page([["gracht", "gloss"]])]);
    const fresh = view([page([["gracht", "cloze"]])]);
    const changes = new Map([["gracht", "learning" as const]]);
    const next = withUsedPlans(old, fresh, changes, () => true).plans[0]!;
    expect(labels(next)).toEqual(["learning"]);
    expect(next.clozes).toEqual([]);
  });

  it("after a reset, a would-be blank takes the word's label from another place in the text", () => {
    const old = view([page([["gracht", "known"]]), page([["toren", "known"]], 1)]);
    const fresh = view([page([["gracht", "cloze"]]), page([["gracht", "learning"]], 1)]);
    const changes = new Map([["gracht", undefined]]);
    const next = withUsedPlans(old, fresh, changes, (seg) => seg === 0).plans[0]!;
    expect(labels(next)).toEqual(["learning"]);
  });

  it("after a reset of a word that is nowhere else in the text, a would-be blank keeps the word's label", () => {
    const old = view([page([["gracht", "new"]])]);
    const fresh = view([page([["gracht", "cloze"]])]);
    const next = withUsedPlans(old, fresh, new Map([["gracht", undefined]]), () => true).plans[0]!;
    expect(labels(next)).toEqual(["new"]);
  });

  it("a word that takes the key of one meaning changes on a used page too", () => {
    const old = view([page([["bank", "gloss"]])]);
    const fresh = view([page([["bank~bench", "learning"]])]);
    const next = withUsedPlans(
      old,
      fresh,
      new Map([["bank~bench", "learning" as const]]),
      () => true,
    ).plans[0]!;
    expect(next.tokens[0]).toMatchObject({ key: "bank~bench", label: "learning" });
    expect(next.gloss).toEqual([]);
  });

  it("a card for one meaning changes the word on a used page that keeps the word's own key", () => {
    const old = view([page([["bank", "gloss"]])]);
    const fresh = view([page([["bank", "learning"]])]);
    const changes = new Map([["bank~bench", "learning" as const]]);
    const next = withUsedPlans(old, fresh, changes, () => true).plans[0]!;
    expect(labels(next)).toEqual(["learning"]);
    expect(next.gloss).toEqual([]);
  });

  it("the other pages, before and after, get the fresh plans as they are", () => {
    const old = view([plan(0, 3), plan(1, 3), plan(2, 3)]);
    const fresh = view([plan(0, 1), plan(1, 1), plan(2, 1)]);
    const next = withUsedPlans(
      old,
      fresh,
      new Map([["gracht", "known" as const]]),
      (seg) => seg === 1,
    );
    expect(next.plans[0]).toBe(fresh.plans[0]);
    expect(next.plans[1]!.introduce).toHaveLength(3);
    expect(next.plans[2]).toBe(fresh.plans[2]);
  });

  it("takes the fresh text when the pages are not the same pages", () => {
    const fresh = view([plan(0, 1), plan(1, 1, 12)]);
    expect(withUsedPlans(view([plan(0, 3), plan(1, 3)]), fresh, new Map(), () => true)).toBe(fresh);
  });
});
