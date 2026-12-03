/**
 * P4 (review 3 Dec): every start of the app loaded the whole grammar content (404 KB) for one
 * fact, each topic's level, and the demo data for every learner. The levels are a small table
 * of their own, kept equal to the content here; the start-up code doesn't import either.
 */
import { readFileSync } from "node:fs";
import { grammarTopics } from "@app/content";
import { describe, expect, it } from "vitest";
import { GRAMMAR_LEVELS } from "./grammarLevels.js";

const source = (path: string) => readFileSync(new URL(path, import.meta.url), "utf8");

describe("grammar levels without the grammar content", () => {
  it("has every topic's level, the same as the content", () => {
    const fromContent = Object.fromEntries(grammarTopics("nl").map((t) => [t.id, t.level]));
    expect(GRAMMAR_LEVELS).toEqual(fromContent);
  });

  it("the text level code doesn't load the grammar content", () => {
    expect(source("./textLevel.ts")).not.toMatch(/from "@app\/content"/);
  });

  it("start-up loads the demo data only for the demo", () => {
    expect(source("../main.tsx")).not.toMatch(/^import [^;]*from "\.\/services\/mock\.js"/m);
  });
});
