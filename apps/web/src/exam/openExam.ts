/**
 * A mock exam that was left or closed, kept on this device until it is handed in, and the
 * attempts that were handed in, kept until they are recorded. Both are one localStorage value,
 * written at once, so an app that closes at any moment loses no attempt and records none twice.
 */
import { type ExamPart, type McGroup, groupQuestions, mcGroups } from "@app/content";
import type { ExamAttemptInput, ExamServices } from "../services/examTypes.js";
import { readLocal, readLocalJSON, writeLocalJSON } from "../storage/local.js";

/** The parts with choices, which have a clock and can be left. */
export type McPart = Extract<ExamPart, "lezen" | "luisteren" | "knm">;

export interface OpenExam {
  part: McPart;
  /** "set:1" or "theme:wonen", as the attempt has it. */
  setId: string;
  timed: boolean;
  /** The order of the choices, and the name of this exam. */
  seed: string;
  /** The text, fragment or question on the screen. */
  index: number;
  answers: Record<string, number>;
  plays: Record<string, number>;
  elapsedMs: number;
  savedAt: number;
  /** False: nothing was answered, played or stepped, so it is not offered to continue. */
  touched?: boolean;
}

/** `print`: the texts and questions it was made with. `by`: the window that has it open. */
type Stored = OpenExam & { print: string; by: string };

const keyOf = (part: string, setId: string) => `vuurtoren.exam.open.${part}.${setId}`;

function groupsOf(part: string, setId: string): McGroup[] {
  if (part !== "lezen" && part !== "luisteren" && part !== "knm") return [];
  const at = setId.indexOf(":");
  const value = setId.slice(at + 1);
  return mcGroups(part, setId.startsWith("theme:") ? { theme: value } : { set: Number(value) });
}

/** A short sign of what a person reads in a set. The right answers are not in it. */
function printOf(groups: readonly McGroup[]): string {
  const seen = groups.map((g) => [
    g.kind === "text" ? g.item.text : g.kind === "fragment" ? g.item.lines.map((l) => l.text) : 0,
    (g.kind === "knm" ? g.questions : g.item.questions).map((q) => [q.id, q.q, q.options]),
  ]);
  let h = 2166136261;
  for (const ch of JSON.stringify(seen)) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  return (h >>> 0).toString(36);
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isCount = (v: unknown): v is number => Number.isInteger(v) && (v as number) >= 0;

/** The open exam of a set, or null for none and for one that does not fit the set any more. */
export function readOpenExam(part: string, setId: string): OpenExam | null {
  const e = readLocalJSON(keyOf(part, setId));
  if (!isObject(e) || e.part !== part || e.setId !== setId) return null;
  const groups = groupsOf(part, setId);
  const questions = new Map(groupQuestions(groups).map((q) => [q.id, q.options.length]));
  const items = new Set(groups.map((g) => (g.kind === "knm" ? g.theme.id : g.item.id)));
  const screens = part === "knm" ? questions.size : groups.length;
  const { timed, seed, index, answers, plays, elapsedMs, savedAt } = e as Partial<OpenExam>;
  if (
    groups.length === 0 ||
    e.print !== printOf(groups) ||
    typeof timed !== "boolean" ||
    typeof seed !== "string" ||
    !isCount(index) ||
    index >= screens ||
    !isObject(answers) ||
    !Object.entries(answers).every(([id, n]) => isCount(n) && n < (questions.get(id) ?? 0)) ||
    !isObject(plays) ||
    !Object.entries(plays).every(([id, n]) => isCount(n) && items.has(id)) ||
    typeof elapsedMs !== "number" ||
    !(elapsedMs >= 0) ||
    typeof savedAt !== "number"
  )
    return null;
  const read = { part: part as McPart, setId, timed, seed, index, answers, plays, elapsedMs };
  return { ...read, savedAt, ...(e.touched === false ? { touched: false } : {}) };
}

/** Keeps `e` for the window `by`. A full or blocked storage drops it, and the exam goes on. */
export function saveOpenExam(e: OpenExam, by: string): void {
  const stored: Stored = { ...e, print: printOf(groupsOf(e.part, e.setId)), by };
  const key = keyOf(e.part, e.setId);
  writeLocalJSON(key, stored);
  // Full: the older one gives its room, and never stays with its older time.
  if (readLocal(key) !== JSON.stringify(stored)) {
    writeLocalJSON(key, null);
    writeLocalJSON(key, stored);
  }
}

export function clearOpenExam(part: string, setId: string): void {
  writeLocalJSON(keyOf(part, setId), null);
}

/** The window that saved the open exam last. */
export function openedBy(part: string, setId: string): string | null {
  const e = readLocalJSON(keyOf(part, setId));
  return isObject(e) && typeof e.by === "string" ? e.by : null;
}

/** Calls `taken` when another window opens the exam that `by` has. */
export function onTaken(part: string, setId: string, by: string, taken: () => void): () => void {
  const listen = (e: StorageEvent) => {
    if (e.key !== keyOf(part, setId) || e.newValue === null) return;
    const now = openedBy(part, setId);
    if (now !== null && now !== by) taken();
  };
  window.addEventListener("storage", listen);
  return () => window.removeEventListener("storage", listen);
}

const HANDED_IN = "vuurtoren.exam.handedIn";
/** So many exams are remembered as handed in, for a window that still has one open. */
const REMEMBERED = 20;

/** `attempt` is null once it is recorded. */
interface HandedIn {
  seed: string;
  attempt: ExamAttemptInput | null;
}

/** This window's own, for a storage that keeps nothing. `sent`: its save was tried before. */
const own = new Map<string, HandedIn & { sent: boolean }>();

function handedIn(): HandedIn[] {
  const kept = readLocalJSON(HANDED_IN);
  const all = new Map<string, HandedIn>();
  for (const e of Array.isArray(kept) ? (kept as unknown[]) : []) {
    if (!isObject(e) || typeof e.seed !== "string") continue;
    const a = e.attempt as ExamAttemptInput | null;
    const whole = isObject(a) && typeof a.setId === "string" && isCount(a.correct) && isCount(a.at);
    all.set(e.seed, { seed: e.seed, attempt: whole ? a : null });
  }
  for (const { seed, attempt } of own.values()) {
    if (!all.has(seed)) all.set(seed, { seed, attempt });
    // Recorded here or by another window.
    else if (attempt === null) all.set(seed, { seed, attempt: null });
  }
  return [...all.values()];
}

const write = (list: HandedIn[]) => writeLocalJSON(HANDED_IN, list.slice(-REMEMBERED));

export const isHandedIn = (seed: string): boolean => handedIn().some((e) => e.seed === seed);

/** Keeps the attempt of an exam. False when that exam was handed in before. */
export function keepAttempt(seed: string, attempt: ExamAttemptInput): boolean {
  const list = handedIn();
  if (list.some((e) => e.seed === seed)) return false;
  own.set(seed, { seed, attempt, sent: false });
  write([...list, { seed, attempt }]);
  return true;
}

type Attempts = Pick<ExamServices, "examAttempts" | "recordExamAttempt">;

async function recordAll(services: Attempts): Promise<void> {
  for (const { seed, attempt: a } of handedIn()) {
    if (!a) continue;
    const mine = own.get(seed);
    // One from before, or whose save did not end well, may be there already.
    const there =
      (!mine || mine.sent) &&
      (await services.examAttempts()).some(
        (b) =>
          b.part === a.part &&
          b.mode === a.mode &&
          b.setId === a.setId &&
          b.at === a.at &&
          b.correct === a.correct &&
          Math.round(b.durationMs) === Math.round(a.durationMs),
      );
    if (mine) mine.sent = true;
    if (!there) await services.recordExamAttempt(a);
    own.set(seed, { seed, attempt: null, sent: true });
    write(handedIn());
  }
}

let line: Promise<unknown> = Promise.resolve();

/** Records what was handed in and is not recorded yet, one window at a time. */
export function recordKept(services: Attempts): Promise<void> {
  if (!handedIn().some((e) => e.attempt)) return Promise.resolve();
  const run = () => recordAll(services);
  const next = line.then(() =>
    // An old browser has no locks, and only its own windows are in line.
    "locks" in navigator ? navigator.locks.request("vuurtoren.exam", run) : run(),
  );
  line = next.catch(() => undefined);
  return next;
}
