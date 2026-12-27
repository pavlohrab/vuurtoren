/** The sets of the exam's parts: what was done in each, and which one comes next. */
import { A2_EXAM, type ExamPart, examBank, examSets, groupQuestions, mcGroups } from "@app/content";
import { clearOpenExam, readOpenExam } from "../../exam/openExam.js";
import { pct } from "../../format.js";
import type { ExamAttemptRecord } from "../../services/examTypes.js";

/** The mock exam of a set that was left halfway, or null when nothing was done in it. */
function startedExam(part: ExamPart, n: number) {
  const open = readOpenExam(part, `set:${n}`);
  return open !== null && open.touched !== false ? open : null;
}

/** A mock exam of the set in which something was answered, played or stepped. */
export const isStarted = (part: ExamPart, n: number): boolean => startedExam(part, n) !== null;

/** Before a set opens: a mock exam in which nothing was done starts afresh. */
export function freshSet(part: ExamPart, n: number, mode: "practice" | "exam"): void {
  if (mode === "exam" && !isStarted(part, n)) clearOpenExam(part, `set:${n}`);
}

/** A set's line: whether it was practiced, and its best mock exam. */
export function setState(mine: readonly ExamAttemptRecord[], n: number, started = false): string {
  const of = mine.filter((a) => a.setId === `set:${n}`);
  const exams = of.filter((a) => a.mode === "exam" && a.total > 0);
  const best = exams.length
    ? `mock exam ${pct(Math.max(...exams.map((a) => a.correct / a.total)))}`
    : null;
  if (of.some((a) => a.mode === "practice")) return best ? `Practiced, ${best}` : "Practiced";
  return best ? best.replace("mock", "Mock") : started ? "Started" : "Not started";
}

/** The first set of a part that was not done, or undefined when all are. */
const undone = (mine: readonly ExamAttemptRecord[], part: ExamPart) => {
  const done = new Set(mine.filter((a) => a.part === part).map((a) => a.setId));
  return examSets(part).find((n) => !done.has(`set:${n}`));
};

/** The first set of a part whose mock exam was not taken, or undefined when all were. */
const unexamined = (attempts: readonly ExamAttemptRecord[], part: ExamPart) => {
  const mine = attempts.filter((a) => a.part === part && a.mode === "exam" && a.total > 0);
  return examSets(part).find((n) => !mine.some((a) => a.setId === `set:${n}`));
};

/** The set that a part offers on a phone: the first one not done, else the first set. */
export const nextSet = (attempts: readonly ExamAttemptRecord[], part: ExamPart): number =>
  undone(attempts, part) ?? examSets(part)[0]!;

/**
 * The set that a part offers on a computer: the first one not done, else the first one without a
 * mock exam, else the first set. `mock`: the mock exam is what is left to do in it.
 */
export function nextStep(
  attempts: readonly ExamAttemptRecord[],
  part: ExamPart,
): { set: number; mock: boolean } {
  const mock = undone(attempts, part) === undefined ? unexamined(attempts, part) : undefined;
  return { set: mock ?? nextSet(attempts, part), mock: mock !== undefined };
}

export interface NextExam {
  part: ExamPart;
  set: number;
  /** Its mock exam was left halfway. */
  started: boolean;
}

/**
 * What the exam's page offers next: the mock exam that was left last, else the next set of the
 * part done last, else that of the first part with a set left. Once every set is done, a set without
 * a mock exam comes next. `skip` is a part that can't be done.
 */
export function nextExam(
  attempts: readonly ExamAttemptRecord[],
  skip: ExamPart | null = null,
): NextExam {
  const parts: ExamPart[] = A2_EXAM.parts.map((p) => p.part).filter((p) => p !== skip);
  const open = parts
    .flatMap((part) =>
      examSets(part).map((set) => ({ part, set, at: startedExam(part, set)?.savedAt })),
    )
    .filter((o) => o.at !== undefined)
    .sort((a, b) => b.at! - a.at!)[0];
  if (open) return { part: open.part, set: open.set, started: true };
  const last = parts.find((p) => p === attempts.findLast((a) => a.part !== skip)?.part);
  const order = last ? [last, ...parts.filter((p) => p !== last)] : parts;
  const part =
    order.find((p) => undone(attempts, p) !== undefined) ??
    order.find((p) => unexamined(attempts, p) !== undefined) ??
    order[0]!;
  return { part, set: nextStep(attempts, part).set, started: false };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** The first question of a set (of Schrijven its first task), with a word worth knowing in it. */
export function firstQuestion(
  part: ExamPart,
  set: number,
): { text: string; spans: [number, number][] } {
  const bank = examBank();
  const text =
    part === "schrijven"
      ? bank.schrijven.tasks.find((t) => t.set === set)?.title
      : part === "spreken"
        ? bank.spreken.prompts.find((p) => p.set === set)?.question
        : groupQuestions(mcGroups(part, { set }))[0]?.q;
  if (!text) return { text: "", spans: [] };
  const words = [...bank.lezen, ...bank.luisteren].flatMap((t) => Object.keys(t.vocab));
  const found = words
    .map((w) => new RegExp(`(?<![\\p{L}])${escape(w)}(?![\\p{L}])`, "iu").exec(text))
    .filter((m) => m !== null)
    .sort((a, b) => b[0].length - a[0].length)[0];
  return { text, spans: found ? [[found.index, found.index + found[0].length]] : [] };
}
