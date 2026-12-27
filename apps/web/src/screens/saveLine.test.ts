/** A save that waits for its turn is on its way from the press (saveLine.ts). */
import { expect, it } from "vitest";
import { answersSaved, isSaving } from "./answerSaves.js";
import { createSaveLine } from "./saveLine.js";

it("is on its way until the last job ended, also between two jobs and in what they read first", async () => {
  const { run } = createSaveLine();
  const done: string[] = [];
  const later = (ms: number) => new Promise<void>((end) => setTimeout(end, ms));
  void run(async () => {
    await later(5);
    done.push("first");
  });
  void run(async () => {
    // As Words does: it reads the word, then saves.
    await later(5);
    done.push("read");
    await later(5);
    done.push("second");
  });
  expect(isSaving()).toBe(true);
  await answersSaved();
  expect(done).toEqual(["first", "read", "second"]);
  expect(isSaving()).toBe(false);
});
