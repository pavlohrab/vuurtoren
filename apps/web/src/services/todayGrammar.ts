/**
 * The grammar lessons of the day, made ahead. The plan counts sentences, and not each of
 * them makes an exercise, so how many a lesson asks is known only when it is made. It is made in the
 * background after a look at Today, and Start opens that same lesson. The device keeps it for the
 * day: made again after a reload it could be another topic, when the server is slow at that moment.
 */
import type { KeyValueStorage } from "@app/ai";
import type { DayPlan, Exercise, ItemRef, PlanStep } from "@app/core";
import type { GivenAnswer } from "@app/db";
import type { GrammarAhead } from "./livePractice.js";
import { SILENT_MS, type TimeLimit } from "./timeLimit.js";

/** How long a lesson that lacks the server's sentences waits for the next try. */
const SERVER_AGAIN_MS = 60_000;
/** The same for a lesson that no topic has sentences for. */
const NOTHING_AGAIN_MS = 10 * 60_000;

/** The lessons made for the day, by the step's refs. */
const KEPT_KEY = "vuurtoren.dayGrammar";

interface Made extends GrammarAhead {
  topic: string | undefined;
  /** The topic the answers of the day had when it was made. */
  begun: string | undefined;
  at: number;
  isOpen?: true;
  /** A lesson made since then. It takes this one's place at the next look. */
  better?: Made;
}

/** A grammar step as this device can ask it now. */
export interface GrammarLesson {
  /** What is left to ask, each exercise with the refs its answer does. Null until it is made. */
  exercises: Exercise[] | null;
  topic: string | undefined;
  /** The refs to ask, by the plan as long as the lesson is not made. */
  asks: ItemRef[];
  /** The refs that no exercise stands for, also when the last answer did them. */
  out: ItemRef[];
}

const refOf = (e: Exercise): ItemRef => e.planRefs![0]!;

export function createTodayGrammar(deps: {
  now: () => number;
  /** The plan of now and the answers of its day. Makes no plan. */
  day: () => Promise<{ plan: DayPlan; answers: readonly GivenAnswer[] } | null>;
  /** Makes a lesson; without it there is none. */
  ahead:
    ((refs: ItemRef[], plan: DayPlan, avoid: Set<string>) => Promise<GrammarAhead>) | undefined;
  /** The refs of a day that this device found no exercise for, also before the app started. */
  notAsked: (day: number) => ReadonlySet<ItemRef>;
  /** A limit for a wait on the server. */
  limit: (ms: number) => TimeLimit;
  storage: KeyValueStorage | undefined;
  /** The learner gets a lesson that was made before the app started again. */
  shown: (exercises: readonly Exercise[]) => void;
}) {
  const made = keptLessons();
  const keyOf = (plan: DayPlan, step: PlanStep) => `${plan.day} ${step.items.join(" ")}`;

  /** What an earlier run of the app made. A lesson without exercises is not kept: it is tried again. */
  function keptLessons(): Map<string, Made> {
    try {
      const kept = JSON.parse(deps.storage?.getItem(KEPT_KEY) ?? "[]") as [string, Made][];
      return new Map(
        kept.flatMap(([key, m]): [string, Made][] =>
          m.exercises.length > 0 && m.exercises.every((e) => e.planRefs?.length)
            ? [[key, { ...m, opened: () => deps.shown(m.exercises) }]]
            : [],
        ),
      );
    } catch {
      // Blocked or broken storage: the lessons are made again.
      return new Map();
    }
  }

  function keep(): void {
    const lessons = [...made]
      .filter(([, m]) => m.exercises.length > 0)
      .map(([key, m]) => [key, { ...m, better: undefined }]);
    try {
      deps.storage?.setItem(KEPT_KEY, JSON.stringify(lessons));
    } catch {
      // Full or blocked storage: known until the app closes.
    }
  }

  /** How a grammar step stands: what the answers did of it, and the lesson that still fits. */
  function standOf(plan: DayPlan, step: PlanStep, answers: readonly GivenAnswer[]) {
    const refs = [...new Set(step.items)];
    const given = answers.filter((a) => a.planRefs?.some((r) => refs.includes(r)));
    const asked = new Set(given.map((a) => a.planRefs![0]!));
    const done = new Set(given.flatMap((a) => a.planRefs!));
    const open = refs.filter((r) => !done.has(r));
    const begun = given[0]?.topic;
    const lesson = made.get(keyOf(plan, step));
    const rest = lesson?.exercises.filter((e) => open.includes(refOf(e))) ?? [];
    // Another device can have begun another topic, or have done what was left here.
    const fits =
      lesson !== undefined &&
      (lesson.begun === begun || lesson.topic === begun) &&
      (rest.length > 0 || open.length === 0 || lesson.exercises.length === 0);
    // A lesson that was begun has no more exercises after the app starts again.
    const known = deps.notAsked(plan.day);
    const planned = begun === undefined ? open : open.filter((r) => !known.has(r));
    return {
      begun,
      open,
      lesson: fits ? lesson : undefined,
      rest,
      known: fits || open.length === 0,
      planned: planned.length > 0 ? planned : open,
      carried: refs.filter((r) => done.has(r) && !asked.has(r)),
    };
  }

  function lessonOf(plan: DayPlan, step: PlanStep, answers: readonly GivenAnswer[]): GrammarLesson {
    const { open, lesson, rest, known, planned, carried } = standOf(plan, step, answers);
    const asks = known ? rest.map(refOf) : planned;
    const past = open.filter((r) => !asks.includes(r));
    // The last answer of the lesson also does the refs past its length (S14).
    const last = rest.length - 1;
    return {
      exercises: known
        ? rest.map((e, i) => (i === last ? { ...e, planRefs: [refOf(e), ...past] } : e))
        : null,
      topic: lesson?.topic,
      asks,
      out: [...carried, ...past],
    };
  }

  const grammarOf = (plan: DayPlan) => plan.steps.filter((s) => s.kind === "grammar");
  const lessonsOf = (plan: DayPlan, answers: readonly GivenAnswer[]) =>
    new Map(grammarOf(plan).map((step) => [step, lessonOf(plan, step, answers)]));

  /**
   * Whether another try can give a longer lesson. One that was opened stays as it is, and so does one
   * that was begun, unless the app started again without the server and nothing of it is left to ask.
   */
  function triesAgain({ lesson, begun }: ReturnType<typeof standOf>): boolean {
    if (!lesson || lesson.isOpen || lesson.better) return false;
    if (begun !== undefined && lesson.exercises.length > 0) return false;
    if (!lesson.unreachable && lesson.exercises.length > 0) return false;
    return deps.now() - lesson.at >= (lesson.unreachable ? SERVER_AGAIN_MS : NOTHING_AGAIN_MS);
  }
  const isWaiting = (stand: ReturnType<typeof standOf>) => !stand.known || triesAgain(stand);

  async function makeOne(
    plan: DayPlan,
    step: PlanStep,
    answers: readonly GivenAnswer[],
    limit: TimeLimit,
  ) {
    const stand = standOf(plan, step, answers);
    const taken = grammarOf(plan).flatMap((s) =>
      s === step ? [] : (standOf(plan, s, answers).lesson?.topic ?? []),
    );
    const none: GrammarAhead = { exercises: [], unreachable: true, opened: () => undefined };
    const { ahead } = deps;
    const got = ahead
      ? await limit.wait(
          () =>
            ahead(stand.planned, plan, new Set(taken)).catch((e: unknown) => {
              console.warn("The day goes on without a grammar lesson:", e);
              return none;
            }),
          none,
          (late) => !late.unreachable,
        )
      : { ...none, unreachable: false };
    const lesson: Made = {
      ...got,
      topic: got.exercises[0]?.topic,
      begun: stand.begun,
      at: deps.now(),
    };
    const old = stand.lesson;
    if (!old) {
      made.set(keyOf(plan, step), lesson);
      keep();
    } else if (
      lesson.exercises.length > old.exercises.length ||
      (!lesson.unreachable && lesson.exercises.length === old.exercises.length)
    )
      old.better = lesson;
    else old.at = lesson.at;
  }

  async function makeAll(): Promise<void> {
    // One for all lessons: a server that is silent for one is silent for the next.
    const limit = deps.limit(SILENT_MS);
    for (;;) {
      // Read again after each lesson: the day or its topics may have changed.
      const now = await deps.day();
      if (!now) return;
      const { plan, answers } = now;
      const step = grammarOf(plan).find((s) => isWaiting(standOf(plan, s, answers)));
      if (!step) return;
      await makeOne(plan, step, answers, limit);
    }
  }

  let running: Promise<void> | null = null;
  /** Makes the lessons that are not made yet, one after the other and once at a time. */
  const make = (): Promise<void> => (running ??= makeAll().finally(() => (running = null)));

  return {
    make,
    lessonsOf,
    /** The lessons for a look at Today. What it says of them is what Start opens. */
    look(plan: DayPlan, answers: readonly GivenAnswer[]) {
      const keys = new Set(grammarOf(plan).map((s) => keyOf(plan, s)));
      // A day that has begun keeps the topics it named.
      const hasBegun = answers.length > 0;
      let changed = false;
      for (const [key, { better, isOpen, exercises, topic }] of made) {
        const isOld = !keys.has(key);
        const fits = !hasBegun || exercises.length === 0 || better?.topic === topic;
        if (isOld) made.delete(key);
        else if (better && !isOpen && fits) made.set(key, better);
        else continue;
        changed = true;
      }
      if (changed) keep();
      const waiting = grammarOf(plan).some((s) => isWaiting(standOf(plan, s, answers)));
      return { lessons: lessonsOf(plan, answers), waiting };
    },
    /** The learner gets the lesson of this step. */
    open(plan: DayPlan, step: PlanStep): void {
      const lesson = made.get(keyOf(plan, step));
      if (!lesson) return;
      lesson.isOpen = true;
      keep();
      lesson.opened();
    },
  };
}
