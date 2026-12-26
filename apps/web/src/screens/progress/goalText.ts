/** The line under the goals of the plate: what is left of the words goal. */
import { STOPS } from "@app/core";
import type { WordsGoal } from "../../services/todayTypes.js";

const VERB = { 1: "understand", 2: "build", 3: "write" } as const;
const n = (count: number) => count.toLocaleString("en-US");
const words = (count: number) => (count === 1 ? "word" : "words");

const LIST = new Intl.ListFormat("en-GB", { type: "conjunction" });

/** The parts that are not done. The lower level is named first, as the mock has it. */
const partsLeft = (goal: Pick<WordsGoal, "parts">) =>
  goal.parts
    .toSorted((a, b) => STOPS.indexOf(a.level) - STOPS.indexOf(b.level))
    .map(({ level, rung, have, need }) => ({ level, verb: VERB[rung], left: need - have }))
    .filter((p) => p.left > 0);

const each = (left: ReturnType<typeof partsLeft>) =>
  left.map((p) => `${n(p.left)} ${p.level} ${words(p.left)} to ${p.verb}`);

/** Null when every part is done. */
export function goalText(goal: Pick<WordsGoal, "parts">): string | null {
  const left = partsLeft(goal);
  const [first] = left;
  if (!first) return null;
  if (left.length === 1)
    return `You have ${n(first.left)} ${first.level} ${words(first.left)} left to ${first.verb}.`;
  const total = left.reduce((sum, p) => sum + p.left, 0);
  return `${n(total)} to go: ${each(left).join(", ")}.`;
}

/** The same as one sentence, on the sheet of a computer. */
export function goalSentence(goal: Pick<WordsGoal, "parts">): string | null {
  const left = partsLeft(goal);
  return left.length ? `You still have ${LIST.format(each(left))}.` : null;
}
