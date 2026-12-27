/**
 * More that is due after the day's list (S28b): the words that did not fit in the minutes, ten at a
 * time. It is read from the database at each look, so two devices agree after a sync. The day's list
 * does not change.
 */
import {
  type DayPlan,
  type DueEntry,
  type Exercise,
  type ItemRef,
  UNGRADED,
  parseRef,
} from "@app/core";
import { type Turn, takeTurn } from "@app/db";
import { SILENT_MS, timeLimit } from "./timeLimit.js";
import { dueWordsLeft } from "./todayInput.js";
import type { TodayDataDeps, TodayDataServices, TodayOptions } from "./todayTypes.js";

/** The words of one lesson. */
const MORE = 10;

export function createTodayMore(
  deps: TodayDataDeps,
): Pick<TodayDataServices, "moreDue" | "startMoreDue" | "moreDueCards"> {
  const { list, practice } = deps;
  /** How many wait for the button of a done day, which goes before the rest of the page. */
  let waiting = 0;
  const turn = (): Turn => (waiting > 0 ? "first" : "normal");
  const repo = takeTurn(deps.repo, turn);

  /** What is due after the list; null as long as the list is not done. */
  async function read(): Promise<{ plan: DayPlan; due: DueEntry[] } | null> {
    const now = await list.listNow({ first: waiting > 0 });
    if (!now?.finished) return null;
    return { plan: now.plan, due: await dueWordsLeft(repo, await deps.lang(), now.plan) };
  }

  /**
   * The first `most` of `due` that this device can ask. The server is waited for only when there are
   * fewer and it is asked what the others mean: the number waits for that, as Start does.
   */
  async function firstAskable(
    due: readonly DueEntry[],
    { day }: DayPlan,
    noVoice: boolean,
    most: number,
  ): Promise<DueEntry[]> {
    const none = list.notAskedOn(day);
    const open = due.filter((e) => !none.has(e.ref));
    for (;;) {
      const found: DueEntry[] = [];
      let missing = false;
      for (let from = 0, look = MORE; from < open.length && found.length < most; look *= 2) {
        const next = open.slice(from, from + look);
        from += look;
        const refs = next.map((e) => e.ref);
        const can = (await practice.askableRefs?.(refs, { noVoice, turn })) ?? new Set(refs);
        missing ||= can.size < refs.length;
        found.push(...next.filter((e) => can.has(e.ref)));
      }
      const question = missing && found.length < most ? practice.englishAsked?.() : null;
      if (!question) return found.slice(0, most);
      await question;
    }
  }

  /**
   * The first ten of `due` that Review can ask here, with their cards. The server is waited for only
   * when there are fewer, and it is asked what the others mean.
   */
  async function firstCards(
    due: readonly DueEntry[],
    { day }: DayPlan,
  ): Promise<{ ref: ItemRef; id: number }[]> {
    const none = list.notAskedOn(day);
    const open = due.filter((e) => !none.has(e.ref));
    const limit = (practice.serverLimit ?? timeLimit)(SILENT_MS);
    for (let waited = false; ; waited = true) {
      const found: { ref: ItemRef; id: number }[] = [];
      const later: string[] = [];
      for (let from = 0; from < open.length && found.length < MORE; from += MORE) {
        const next = open.slice(from, from + MORE).map((e) => ({ ...e, p: parseRef(e.ref) }));
        const words = next.flatMap(({ key, p }) => (p.type === "c" ? [] : [key]));
        const { made, without } =
          words.length > 0
            ? await deps.wordCards.ensure(words)
            : { made: new Map<string, number>(), without: [] };
        later.push(...words.filter((key) => !made.has(key) && !without.includes(key)));
        found.push(
          ...next.flatMap(({ key, p, ref }) => {
            const id = p.type === "c" ? p.cardId : made.get(key);
            return id === undefined ? [] : [{ ref, id }];
          }),
        );
      }
      const { soon } =
        found.length < MORE && later.length > 0 && !waited
          ? await deps.wordCards.make(later)
          : { soon: null };
      if (!soon) return found.slice(0, MORE);
      await limit.wait(
        () => soon,
        undefined,
        () => true,
      );
    }
  }

  /** Each answer names its ref, so that every device knows it was asked as more due. */
  function marked(exercises: readonly Exercise[], words: readonly DueEntry[]): Exercise[] {
    const refOf = new Map(words.map((e) => [e.key, e.ref]));
    return exercises.map((e) => {
      const of = UNGRADED.has(e.kind) ? undefined : refOf.get(e.key);
      return of ? { ...e, planRefs: [of] } : e;
    });
  }

  /** What the last look named. The lesson after it has as many words, also when more can be asked. */
  let said: { day: number; refs: readonly ItemRef[] } | null = null;

  async function lesson(opts?: TodayOptions): Promise<Exercise[]> {
    const now = await read();
    if (!now) return [];
    const { plan, due } = now;
    const named = said?.day === plan.day ? said.refs : [];
    said = null;
    const noVoice = opts?.noVoice ?? list.voiceOff();
    const first = new Set(named);
    // The named words first, then the others in their order.
    const order = [...due.filter((e) => first.has(e.ref)), ...due.filter((e) => !first.has(e.ref))];
    for (;;) {
      const words = await firstAskable(order, plan, noVoice, named.length || MORE);
      if (words.length === 0) return [];
      const refs = words.map((e) => e.ref);
      const exercises = await practice.lessonFromRefs(refs, plan, { ...opts, noVoice });
      const keys = new Set(exercises.filter((e) => !UNGRADED.has(e.kind)).map((e) => e.key));
      const asked = new Set(words.filter((e) => keys.has(e.key)).map((e) => e.ref));
      list.noteNotAsked(plan.day, refs, asked);
      // A word without an exercise is not looked at again today, and the next one takes its place.
      if (asked.size === refs.length) return marked(exercises, words);
    }
  }
  /** The lesson that is being made. */
  let making: Promise<Exercise[]> | null = null;

  return {
    // One look with the new words and with tomorrow, which Today asks at the same time.
    moreDue: () =>
      deps.repo.oneLook(async () => {
        waiting++;
        try {
          const now = await read();
          const words = now ? await firstCards(now.due, now.plan) : [];
          if (!now || words.length === 0) {
            said = null;
            return null;
          }
          const refs = words.map((e) => e.ref);
          said = { day: now.plan.day, refs };
          return { refs, left: now.due.length };
        } finally {
          waiting--;
        }
      }),
    async moreDueCards() {
      const now = await list.listNow();
      // Review goes on when the flashcards of the list are answered, although a lesson of it may
      // still be open.
      if (!now || now.cardsOpen) return [];
      const due = await dueWordsLeft(repo, await deps.lang(), now.plan);
      return (await firstCards(due, now.plan)).map((c) => c.id);
    },
    startMoreDue: (opts) =>
      (making ??= lesson(opts).finally(() => {
        making = null;
      })),
  };
}
