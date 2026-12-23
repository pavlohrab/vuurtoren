import { type Exercise, isNoun, withThe } from "@app/core";
import type { ExerciseFeedback } from "../ExerciseCard.js";

/** What the result of an answer is made of: the check's own answer and the lesson's part. */
export interface ResultFacts extends ExerciseFeedback {
  /** Right answers in a row, this one included. */
  streak?: number;
  /** A missed word gets a second go at the end of the lesson. */
  comesBack?: boolean;
  /** The same for an exercise about a grammar topic. */
  topicBack?: string | undefined;
  /** The line for a word that moves up to Write. */
  toWrite?: ((word: string) => string) | undefined;
}

const PRAISE = ["Nice", "Good", "Well done", "Yes", "Right"] as const;

/** Whether the answer was picked from a few, de and het among them. */
export const isChoice = (ex: Exercise): boolean =>
  ex.kind === "gender" || (!!ex.choices?.length && !ex.pieces?.length);

/** Whether a missed answer was typed, so its letters can be compared. */
export const typedMiss = (ex: Exercise, given: string, r: ExerciseFeedback): boolean =>
  !r.correct && !!given && !isChoice(ex) && !ex.pieces?.length && !["use", "say"].includes(ex.kind);

/** The words of the panel after an answer. A line that has nothing to say is null. */
export function resultOf(
  ex: Exercise,
  given: string,
  r: ResultFacts,
): { title: string; line: string | null; back: string | null; moved: string | null } {
  const up = r.correct && r.movedUp?.first ? r.movedUp : null;
  return {
    title: titleOf(ex, given, r),
    line: (!r.correct && r.line) || null,
    back:
      r.correct || !r.comesBack
        ? null
        : ex.fromTopic && r.topicBack
          ? r.topicBack
          : "This word comes back at the end of the lesson.",
    moved: !up
      ? null
      : up.rung === 2
        ? `${wordOf(ex)} moves up to Build, so next you use it in sentences.`
        : (r.toWrite?.(wordOf(ex)) ?? null),
  };
}

function titleOf(ex: Exercise, given: string, r: ResultFacts): string {
  if (r.correct) {
    // "Use it" with something to put right: the word was right, the sentence almost.
    if (ex.kind === "use" && r.better) return "Almost";
    if ((r.streak ?? 0) >= 5) return `${r.streak} right in a row`;
    // A different word now and then.
    return PRAISE[(ex.id.length + ex.id.charCodeAt(ex.id.length - 1)) % PRAISE.length]!;
  }
  if (isChoice(ex)) {
    const nl = ex.kind === "meaning-choice" ? ex.pairOf?.[ex.answer]?.nl : undefined;
    const answer = withThe(ex.answer.replace(/\.$/, ""), !!nl && isNoun(nl));
    return `Not quite. The answer is ${answer}.`;
  }
  // A typed answer a letter or two off is "Almost".
  const off = typedMiss(ex, given, r) ? editDistance(norm(given), norm(ex.answer)) : 0;
  return off > 0 && off <= 2 ? "Almost" : "Not quite";
}

/** The word of an exercise as a learner reads it: with its article where the exercise has it. */
export function wordOf(ex: Exercise): string {
  if (ex.named) return ex.named;
  if (ex.kind === "meaning-choice") return ex.prompt.text;
  if (ex.kind === "gender") return `${ex.answer} ${ex.prompt.text}`;
  if (ex.kind === "word-choice") return ex.prompt.speak ?? ex.answer;
  // A key can end in "~" and the meaning it stands for.
  return ex.key.split("~")[0]!;
}

/** Lower case, no spaces at the ends: for "how far off" a typed answer is. */
const norm = (x: string) => x.trim().toLowerCase();

/** Letters to add, drop, change or swap to get from `a` to `b` (a swap counts once). */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  return d[a.length]![b.length]!;
}
