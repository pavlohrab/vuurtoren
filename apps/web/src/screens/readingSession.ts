/**
 * The reading session of one visit to a text: what is recorded as read, the taps and the blanks'
 * answers of each page, and the reading speed. The pure rules come first; the service calls and
 * the state live in `useReadingSession`.
 */
import {
  startTransition,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  type CharRange,
  contextGloss,
  expectedUnknown,
  type SegmentPlan,
  splitMeaningKey,
  type TokenLabel,
  type WordChange,
} from "@app/core";
import { type ReaderMode, matchAnswer, useToast } from "@app/ui";
import { useServices } from "../services/context.js";
import { errorText } from "../services/errors.js";
import type { ReadingView } from "../services/types.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { DEFAULT_WPM, nextWpm, segmentOfToken } from "./reader/bookMath.js";
import { segmentAtChar } from "./reader/flowAnchor.js";
import { seenClock } from "./reader/seenClock.js";
import { addTapped, dropTapped, forgetTapped, readTapped } from "./reader/tappedWords.js";
import { useStableHandler } from "../useStableHandler.js";

/** The reader's own speed, words a minute (the time left in Book and Scroll), per device. */
const WPM_KEY = "vuurtoren-reading-wpm";

/** The share of a page seen in a visit for it to count as read (stats, staircase). */
const PAGE_SEEN = 0.5;

/** Words that count as reading on a page (not punctuation or ignored tokens). */
export const isWord = (t: { label: string }) => t.label !== "nonword" && t.label !== "ignored";

/**
 * The view with `fresh`'s plans for the pages after `seg`. Only when the pages are the same pages
 * (same count, same text ranges); otherwise the view stays as it is. A page for which `touched`
 * is true keeps its plan: the reader has already answered or looked up a word there.
 */
export function withLaterPlans(
  view: ReadingView,
  fresh: ReadingView,
  seg: number,
  touched: (seg: number, plan: SegmentPlan) => boolean = () => false,
): ReadingView {
  if (!samePages(view, fresh)) return view;
  return {
    ...view,
    plans: view.plans.map((p, i) => (i <= seg || touched(i, p) ? p : fresh.plans[i]!)),
  };
}

/** The same pages: as many, with the same text ranges. */
function samePages(view: ReadingView, fresh: ReadingView): boolean {
  const a = view.plans;
  const b = fresh.plans;
  return (
    a.length === b.length &&
    a.every(
      (p, i) =>
        p.segment.charStart === b[i]!.segment.charStart &&
        p.segment.charEnd === b[i]!.segment.charEnd,
    )
  );
}

/**
 * The text planned again after the learner changed words: their keys, with the new state when the
 * action says it (undefined after a reset or an undo). A page for which `touched` is true keeps the
 * plan it has in `view`, and only those words take their new state there.
 */
export function withUsedPlans(
  view: ReadingView,
  fresh: ReadingView,
  changes: ReadonlyMap<string, WordChange | undefined>,
  touched: (seg: number, plan: SegmentPlan) => boolean,
): ReadingView {
  if (!samePages(view, fresh)) return fresh;
  /** The label a changed word has where it is not a blank in the fresh plans, if it has one. */
  const labelOf = (key: string): TokenLabel | undefined => {
    const change = changes.get(key);
    if (change) return change;
    for (const f of fresh.plans)
      for (const t of f.tokens) if (t.key === key && t.label !== "cloze") return t.label;
    return undefined;
  };
  // A card for one meaning colors the word, whose key on the page can stay its own.
  const words = new Set([...changes.keys()].flatMap((k) => [k, splitMeaningKey(k).lemma]));
  const plans = fresh.plans.map((f, i) => {
    const p = view.plans[i]!;
    return touched(i, p) ? withWords(p, f, words, labelOf) : f;
  });
  return { ...fresh, plans };
}

/** The plan `p` with the state the words `keys` have in `fresh`. The blanks stay where they are. */
function withWords(
  p: SegmentPlan,
  fresh: SegmentPlan,
  keys: ReadonlySet<string>,
  labelOf: (key: string) => TokenLabel | undefined,
): SegmentPlan {
  const blanks = new Set(p.clozes);
  const now = new Map(fresh.tokens.map((t) => [t.i, t]));
  // A card for one meaning gives the word the meaning's key, so its old key changed too.
  const changed = new Set(keys);
  for (const t of p.tokens)
    if (t.key !== null && keys.has(now.get(t.i)?.key ?? "")) changed.add(t.key);
  const take = (old: string[], next: string[]) => [
    ...old.filter((k) => !changed.has(k)),
    ...next.filter((k) => changed.has(k)),
  ];
  return {
    ...p,
    tokens: p.tokens.map((t) => {
      const f = now.get(t.i);
      if (!f || t.key === null || !changed.has(t.key) || blanks.has(t.i)) return t;
      // A blank of the fresh plan would be a new blank here: the word stays in sight, in its state.
      // With no state to take, it keeps the label it had here, or reads as a word being learned.
      if (f.label !== "cloze" || f.key === null) return f;
      return { ...f, label: labelOf(f.key) ?? (t.label === "cloze" ? "learning" : t.label) };
    }),
    newTypes: take(p.newTypes, fresh.newTypes),
    introduce: take(p.introduce, fresh.introduce),
    gloss: take(p.gloss, fresh.gloss),
  };
}

/**
 * The page of a tapped word or blank and its key there. In the flow the tap may be on another
 * segment than the current one; the current one's key comes from its frozen plan.
 */
export function tapPage(
  plans: readonly SegmentPlan[] | undefined,
  plan: SegmentPlan | undefined,
  current: number,
  i: number,
): { seg: number; key: string | null | undefined } {
  const seg = plans ? segmentOfToken(plans, i, current) : current;
  const segPlan = seg === current ? plan : plans?.[seg];
  return { seg, key: segPlan?.tokens.find((t) => t.i === i)?.key };
}

/** The pages from `current` up to page `n` (not included), the current one as it was frozen. */
export function pagesUpTo(
  plans: readonly SegmentPlan[],
  plan: SegmentPlan | undefined,
  current: number,
  n: number,
): [number, SegmentPlan][] {
  const pages: [number, SegmentPlan][] = [];
  for (let k = current; k < n; k++) {
    const p = k === current ? plan : plans[k];
    if (p) pages.push([k, p]);
  }
  return pages;
}

/** The reader's speed after page `p`: its words over the time it was open. */
export const pageSpeed = (wpm: number, p: SegmentPlan, ms: number): number =>
  nextWpm(wpm, p.tokens.filter(isWord).length, ms);

/** The saves of a visit's pages, each page once. */
export interface PageSaves {
  /**
   * Record page `seg` with `save`, unless it was recorded or `skip` says it was read before.
   * `save` calls `recorded` once the page is in, so a later step that fails does not send it
   * again; `recorded(false)` says it went in as passed unseen, so a later pass saves it again once
   * it is read. A pass and Finish can meet on one page: the second waits for the save that is
   * running, and saves the page itself only when that one failed. It returns false when the save
   * failed or recording stopped.
   */
  record(
    seg: number,
    save: (recorded: (seen?: boolean) => void) => Promise<void>,
    skip?: boolean,
  ): Promise<boolean>;
  /** Page `seg` went in as passed unseen in this visit, and is not read yet. */
  unseen(seg: number): boolean;
  /** No page is recorded after this. It resolves when the saves in flight are in. */
  stop(): Promise<void>;
  /** Recording goes on after a stop. */
  go(): void;
}

/**
 * One save in flight per page, and one place that shows its error: `report` is called once for
 * each failure the reader has not seen yet.
 */
export function pageSaves(report: (e: unknown) => void): PageSaves {
  const running = new Map<number, Promise<boolean>>();
  const done = new Set<number>();
  const passed = new Set<number>();
  let stopped = false;
  return {
    async record(seg, save, skip = false) {
      let sharedFailed = false;
      for (let run = running.get(seg); run; run = running.get(seg))
        if (!(await run)) sharedFailed = true;
      if (stopped) return false;
      if (done.has(seg) || skip) return true;
      let unseen = false;
      const recorded = (seen = true) => {
        unseen = !seen;
        if (seen) done.add(seg);
        else passed.add(seg);
      };
      const run: Promise<boolean> = save(recorded)
        .then(
          () => {
            if (!unseen) done.add(seg);
            return true;
          },
          (e: unknown) => {
            if (!sharedFailed) report(e);
            return false;
          },
        )
        .finally(() => {
          if (running.get(seg) === run) running.delete(seg);
        });
      running.set(seg, run);
      return run;
    },
    unseen: (seg) => passed.has(seg) && !done.has(seg),
    async stop() {
      stopped = true;
      await Promise.all(running.values());
    },
    go() {
      stopped = false;
    },
  };
}

/** How a page shows, read when a page is recorded or a word on it is tapped. */
export interface PageView {
  /** The page's blanks are on screen (Cloze, or Gloss with blanks on). */
  blanks: boolean;
  /**
   * The token indices of the page whose English is on screen, or null when every word's is
   * (Side by side).
   */
  english: ReadonlySet<number> | null;
}

export interface SessionDeps {
  textId: string;
  data: ReadingView | null | undefined;
  /** The current segment's plan, as it was frozen. */
  plan: SegmentPlan | undefined;
  current: number;
  mode: ReaderMode;
  /** The text opens on its end card. */
  startDone: boolean;
  /** The character the screen starts at, from Book or Scroll. */
  anchorChar: number | undefined;
  /** The characters on screen once it settled, from the first word to the last; null when none. */
  screen: CharRange | null;
  /** How page `seg` shows. Called only from events and effects, so the page may define it later. */
  view: (seg: number) => PageView;
  setSegment: (n: number) => void;
  /** Every page of the text is recorded, and the end card shows next. */
  onFinished: () => void;
  /** A pass started or ended recording. A place saved during a pass is saved again after it. */
  onPass: (recording: boolean) => void;
}

/** The latest `value`, for events and effects (as in practiceSession.ts). */
function useLatest<T>(value: T) {
  const ref = useRef(value);
  useLayoutEffect(() => {
    ref.current = value;
  });
  return ref;
}

/** Whether the reader is on the page, for a write that ends after it closed. */
function onPage() {
  let here = true;
  return { here: () => here, set: (now: boolean) => void (here = now) };
}

/**
 * The reading session: the answers and taps of each page, the pages recorded as read, Finish,
 * the end of the text and the reading speed.
 */
export function useReadingSession(deps: SessionDeps) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const { textId, current, anchorChar, startDone } = deps;

  const [revealed, setRevealed] = useState<ReadonlySet<number>>(new Set());
  /** Credit per answered cloze token: 1 unaided, 0.5 with the letter hint, 0 wrong or revealed. */
  const [credits, setCredits] = useState<ReadonlyMap<number, number>>(new Map());
  /** Taps on each page (by segment): the next page's words are on screen before it is read. */
  const lookups = useRef(new Map<number, number>());
  /**
   * Words tapped on each page that are not blanks and have no English on screen, by token index:
   * the look-ups of the signal for new words, each word once, as `expectedUnknown` counts it.
   */
  const plainLookups = useRef(new Map<number, Set<number>>());
  /**
   * The words tapped on each page, for "Practice these words" at the end of the text: also those
   * of earlier visits, until the text ends.
   */
  const [pageTaps, drawTaps] = useState(() => readTapped(textId));
  /** The newest of them: a tap is drawn after its card has opened, and the next one adds to it. */
  const newestTaps = useRef(pageTaps);
  const setPageTaps = useCallback((taps: Map<number, string[]>) => {
    newestTaps.current = taps;
    drawTaps(taps);
  }, []);
  const [finishing, setFinishing] = useState(false);
  /** The last page was finished: show the calm completion panel with the next steps. */
  const [complete, setComplete] = useState(startDone);
  /** The reader's speed (words a minute), read once and kept current as pages are finished. */
  const [wpm, setWpm] = useState(() => Number(readLocal(WPM_KEY)) || DEFAULT_WPM);
  const latest = useLatest({
    ...deps,
    services,
    qc,
    toast,
    credits,
    revealed,
    wpm,
    complete,
  });
  /** Pages recorded in this visit; going back and forward again must not re-submit them. */
  const [saves] = useState(() =>
    pageSaves((e) => latest.current.toast("Could not save your progress", errorText(e))),
  );

  /** The reader is on the page. */
  const [page] = useState(onPage);
  useEffect(() => {
    page.set(true);
    return () => page.set(false);
  }, [page]);
  /** Counts the ranges written, so the minutes left follow them. */
  const [seenWrites, wroteSeen] = useReducer((n: number) => n + 1, 0);
  /**
   * What counts as read: the range on screen, written once it stayed 2 s and the learner left it
   * or the app hid. Pages a scrub, a jump or a fast scroll passes are not written.
   */
  const [seen] = useState(() =>
    seenClock((start, end, at) => {
      wroteSeen();
      const send = () => latest.current.services.recordSeen?.(textId, start, end, at);
      // The last range is written as the reader closes: the page after it reads the lists again.
      const written = () => {
        const refetchType = page.here() ? "none" : "active";
        for (const key of ["texts", "finishedTexts"])
          void latest.current.qc.invalidateQueries({ queryKey: [key], refetchType });
      };
      // Tried once more before it is given up; then its page does not count as read.
      return send()
        ?.catch(() => send())
        .then(written)
        .catch((e: unknown) => {
          console.warn("Could not record what was read:", e);
          throw e;
        });
    }),
  );
  // A new list only when a range was written.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const visitSeen = useMemo(() => seen.ranges(), [seen, seenWrites]);
  const shown = complete ? null : deps.screen;
  useEffect(() => {
    seen.show(shown);
    // The range's ends say whether it moved.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seen, shown?.start, shown?.end]);
  useEffect(() => {
    const onVisible = () => {
      if (document.hidden) seen.hide();
      else seen.show(latest.current.complete ? null : latest.current.screen);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      seen.hide();
    };
  }, [seen, latest]);

  /** When this page was opened, for the reading speed. */
  const pageStart = useRef(0);
  useEffect(() => {
    pageStart.current = Date.now();
  }, [current]);

  /** The pages each word marked known was taken from, for its Undo. */
  const knownTaps = useRef(new Map<string, number[]>());
  /**
   * After an action on a word's card: "I know it" takes the word out of the words tapped, and Undo
   * puts it back. The label "known" alone does not: a tap on a known word can mean it was forgotten.
   */
  const tapsFollow = useStableHandler((key: string, act: string) => {
    const taps = newestTaps.current;
    // After the text ended nothing is kept: only the list on the finish screen changes.
    const ended = latest.current.complete;
    if (act === "know") {
      const pages = [...taps].filter(([, words]) => words.includes(key)).map(([seg]) => seg);
      if (pages.length) knownTaps.current.set(key, pages);
      const without = () =>
        new Map([...taps].map(([seg, words]) => [seg, words.filter((k) => k !== key)]));
      setPageTaps(ended ? without() : dropTapped(textId, taps, key));
    } else if (act === "undo") {
      let next = taps;
      for (const seg of knownTaps.current.get(key) ?? [])
        next = ended
          ? new Map(next).set(seg, [...(next.get(seg) ?? []), key])
          : addTapped(textId, next, seg, key);
      knownTaps.current.delete(key);
      setPageTaps(next);
    }
  });

  /** The finish screen goes: a new reading of the text starts with no tapped words. */
  const leaveEnd = useCallback(
    (next: false) => {
      forgetTapped(textId);
      setPageTaps(new Map());
      knownTaps.current.clear();
      setComplete(next);
    },
    [textId, setPageTaps],
  );

  /** A new page, or the text planned again: its answers and taps start over. */
  const resetPage = useCallback(() => {
    setRevealed(new Set());
    setCredits(new Map());
    lookups.current.clear();
    plainLookups.current.clear();
  }, []);

  /** A word was tapped: a look-up on the page it is on. */
  const onTap = useStableHandler((i: number) => {
    const { data, plan, view } = latest.current;
    const { seg, key } = tapPage(data?.plans, plan, latest.current.current, i);
    const segPlan = seg === latest.current.current ? plan : data?.plans[seg];
    const tok = data?.tokens[i];
    const t = tok && tok.particle_of !== null ? (data?.tokens[tok.particle_of] ?? tok) : tok;
    // A word that is another word here ("zijn hond" is not the verb "zijn"; a name; a
    // diminutive) counts as help on this page, but must not bring the lemma's card back.
    const shown = view(seg).english;
    const blank = segPlan?.clozes.includes(i) || (t && segPlan?.clozes.includes(t.i));
    if (key) lookups.current.set(seg, (lookups.current.get(seg) ?? 0) + 1);
    if (key && t && shown && !shown.has(t.i) && !blank)
      plainLookups.current.set(seg, (plainLookups.current.get(seg) ?? new Set()).add(t.i));
    if (key && !(t && contextGloss(t).notTheCard)) {
      const taps = addTapped(textId, newestTaps.current, seg, key);
      startTransition(() => setPageTaps(taps));
      // Fire and forget: a failed lookup count is not worth interrupting the reading.
      services.recordLookup(textId, key).catch((e: unknown) => {
        console.warn("Could not record the lookup:", e);
      });
    }
  });

  const onClozeAnswer = useStableHandler((i: number, answer: string, hints: number) => {
    const { data, plan, credits } = latest.current;
    const tok = data?.tokens[i];
    if (!tok) return;
    // Credit by help used: unaided 1, first letter 0.5, half the word 0.25, revealed 0.
    const correct = answer !== "" && matchAnswer(answer, tok.text) !== "incorrect";
    const credit = !correct ? 0 : hints === 0 ? 1 : hints === 1 ? 0.5 : hints === 2 ? 0.25 : 0;
    setCredits((prev) => new Map(prev).set(i, credit));
    // The first answer per blank teaches the learner model; retries do not count. The blank may
    // be on another segment of the flow: its key is in that segment's plan.
    const { key } = tapPage(data?.plans, plan, latest.current.current, i);
    if (key && !credits.has(i)) {
      services.recordClozeAnswer(key, correct && hints < 3, hints > 0).catch((e: unknown) => {
        console.warn("Could not record the cloze answer:", e);
      });
    }
  });

  /** A blank of page `seg` was answered or opened, or a word on it was tapped. */
  const touched = (seg: number, p: SegmentPlan) => {
    const { credits, revealed } = latest.current;
    return lookups.current.has(seg) || p.clozes.some((i) => credits.has(i) || revealed.has(i));
  };

  /** The words changed since the text was last planned again, and the number of that request. */
  const changed = useRef({ keys: new Map<string, WordChange | undefined>(), asked: 0 });
  /**
   * The word `key` got a new state (`change`, when the action says it): the text is planned
   * again, and the pages the reader has used keep their blanks, by the same rule as after a page
   * is recorded. Says whether it was: "later" when a newer change is planned in its place.
   */
  const replan = async (
    key: string,
    change?: WordChange,
  ): Promise<"planned" | "later" | "failed"> => {
    const queryKey = ["reading", textId];
    const c = changed.current;
    c.keys.set(key, change);
    const asked = ++c.asked;
    // A load that started before the change would bring the old state back.
    await qc.cancelQueries({ queryKey });
    try {
      const fresh = await services.getReading(textId);
      if (asked !== c.asked) return "later";
      const keys = new Map(c.keys);
      c.keys.clear();
      const { plan, current } = latest.current;
      qc.setQueryData<ReadingView | null>(queryKey, (d) => {
        if (!d || !fresh) return fresh;
        // The current page is shown as it was frozen, so that is the plan it keeps.
        const plans = d.plans.map((p, i) => (i === current && plan ? plan : p));
        // The words tapped can be on another page, and this one is on screen.
        return withUsedPlans(
          { ...d, plans },
          fresh,
          keys,
          (seg, p) => seg === current || touched(seg, p),
        );
      });
      return "planned";
    } catch {
      // The text on screen stays, and it loads again the next time it opens.
      void qc.invalidateQueries({ queryKey, refetchType: "none" });
      return asked === c.asked ? "failed" : "later";
    }
  };

  type Session = typeof latest.current;
  /**
   * Record that segment `seg` was read (its stats, the reading speed, the resume point). A
   * segment already counted as read is not sent again: it would read as an "easy" signal with no
   * stats. One passed unseen, here or in an earlier visit, is sent once it is read.
   */
  const recordSegment = (s: Session, seg: number, p: SegmentPlan) => {
    const { data } = s;
    if (!data) return Promise.resolve(true);
    return saves.record(
      seg,
      (recorded) => saveSegment(s, data, seg, p, recorded),
      data.readPages ? data.readPages.includes(seg) : seg < data.text.lastSegment,
    );
  };
  const saveSegment = async (
    s: Session,
    data: ReadingView,
    seg: number,
    p: SegmentPlan,
    recorded: (seen?: boolean) => void,
  ) => {
    const { credits, revealed, mode } = s;
    const { blanks, english: shown } = s.view(seg);
    const words = p.tokens.filter(isWord).length;
    // In the flow the answers of all pages are kept: count this page's own.
    const own = new Set(p.clozes);
    const mine = [...credits].filter(([i]) => own.has(i));
    // Blanks shown in Cloze mode count as answered even if left empty or revealed (0 credit).
    const tested = Math.max(mine.length, blanks ? p.clozes.length : 0);
    const credit = mine.reduce((a, [, c]) => a + c, 0);
    // Each answered or revealed blank's credit, in page order (revealed is 0). A blank skipped
    // without an answer says nothing about the blank cut.
    const blankCredits = p.clozes
      .filter((i) => credits.has(i) || revealed.has(i))
      .map((i) => credits.get(i) ?? 0);
    const per100 = (n: number) => (words > 0 ? (n / words) * 100 : 0);
    // The ranges of this page sent so far are saved, or given up and no longer count.
    await seen.settled();
    // Read only when this visit saw at least half of the page (from where it started reading)
    // for 2 s; a page a scrub, a jump or a fast scroll passed only moves the place.
    const read = seen.seenOf(p.segment.charStart, p.segment.charEnd) >= PAGE_SEEN;
    // Passed unseen again, with the place already after it: nothing to send.
    if (!read && (saves.unseen(seg) || seg < data.text.lastSegment)) {
      recorded(false);
      return;
    }
    await s.services.finishSegment(textId, seg, {
      clozeAccuracy: tested > 0 ? credit / tested : null,
      lookupsPer100: per100(lookups.current.get(seg) ?? 0),
      englishShown: mode === "gloss" || mode === "side",
      // Look-ups against the unknown words the model expects, both over the words without
      // their English on screen; Side by side shows every word's English.
      signal: {
        lookupsPer100: per100(plainLookups.current.get(seg)?.size ?? 0),
        expectedPer100: shown ? per100(expectedUnknown(p, data.tokens, shown)) : 0,
      },
      blankCredits,
      seen: read,
    });
    recorded(read);
    lookups.current.delete(seg);
    plainLookups.current.delete(seg);
    // The reader's speed, for the time left: this page's words over the time it was open.
    const faster = pageSpeed(s.wpm, p, Date.now() - pageStart.current);
    writeLocal(WPM_KEY, String(faster));
    setWpm(faster);
    pageStart.current = Date.now();
    // Keep the cached resume point and pages read current, so reopening the text soon (on the
    // cached view) neither uses a stale place nor counts this page again.
    s.qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
      d
        ? {
            ...d,
            text: { ...d.text, lastSegment: Math.max(d.text.lastSegment, seg + 1) },
            ...(read && d.readPages && !d.readPages.includes(seg)
              ? { readPages: [...d.readPages, seg] }
              : {}),
          }
        : d,
    );
    // The page moved the amount of help; the pages after it get plans with the new amount now, so
    // it shows at the turn. This page and the ones before keep theirs (nothing moves), and so does
    // a later page the reader has already used.
    void s.services
      .getReading(textId)
      .then((fresh) => {
        if (fresh)
          s.qc.setQueryData<ReadingView | null>(["reading", textId], (d) =>
            d ? withLaterPlans(d, fresh, seg, touched) : d,
          );
      })
      .catch(() => {});
    void s.qc.invalidateQueries({ queryKey: ["texts"], refetchType: "none" });
    void s.qc.invalidateQueries({ queryKey: ["finishedTexts"], refetchType: "none" });
  };
  /**
   * Record the pages from the current one up to page `n` (not included). False when one failed or
   * recording stopped.
   */
  const recordUpTo = async (s: Session, n: number): Promise<boolean> => {
    for (const [k, p] of pagesUpTo(s.data?.plans ?? [], s.plan, s.current, n))
      if (!(await recordSegment(s, k, p))) return false;
    return true;
  };

  /**
   * The text is one flow (Book and Scroll), its segments one after another. When the first word
   * on the screen is in a later segment, the ones before are recorded as read; going back just
   * moves the place. The text stays on screen throughout.
   */
  const passing = useRef(false);
  const passTo = async (n: number): Promise<void> => {
    const s = latest.current;
    if (passing.current) return;
    if (!s.data || n === s.current) return;
    if (n < s.current) {
      s.setSegment(n);
      return;
    }
    passing.current = true;
    s.onPass(true);
    try {
      if (await recordUpTo(s, n)) s.setSegment(n);
    } finally {
      passing.current = false;
      s.onPass(false);
    }
  };
  /**
   * A jump from Contents is on its way: the next place only moves the page. Only pages the
   * learner sees count, so the pages a jump skips are not recorded as read.
   */
  const jumping = useRef(false);
  // Which segment the screen starts in: the place moves with the reader. An effect, so a move
  // made while a pass was recording is caught up as soon as that pass is in (current changes).
  useEffect(() => {
    const plans = latest.current.data?.plans;
    if (anchorChar === undefined || !plans) return;
    const seg = segmentAtChar(plans, anchorChar);
    if (jumping.current) {
      // After the pass in flight, which sets the page itself.
      if (passing.current) return;
      jumping.current = false;
      if (seg >= 0 && seg !== current) latest.current.setSegment(seg);
      return;
    }
    if (seg >= 0 && seg !== current) void Promise.resolve().then(() => passTo(seg));
    // passTo reads the latest state; this runs when the place or the segment moves.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorChar, current]);

  /** The end of the flow: every segment read, then the text is done. */
  const finishFlow = async () => {
    const s = latest.current;
    if (!s.data || finishing) return;
    setFinishing(true);
    // The screen on show counts first, if its 2 s are up, so its page is read.
    seen.hide();
    try {
      if (!(await recordUpTo(s, s.data.plans.length))) {
        seen.show(latest.current.screen);
        return;
      }
      s.setSegment(s.data.plans.length - 1);
      s.onFinished();
      // The finish screen starts with the last tap too, also when that is not drawn yet.
      setPageTaps(newestTaps.current);
      setComplete(true);
      forgetTapped(textId);
      knownTaps.current.clear();
      void s.qc.invalidateQueries({ queryKey: ["activity"] });
    } finally {
      setFinishing(false);
    }
  };

  /**
   * Mark as not read: a pass or Finish that is recording stops, and its page in flight is saved
   * before the reset, so no page is recorded after it. Recording goes on when the reset fails.
   */
  const markNotRead = async () => {
    // What was on screen is written before the reset, and nothing after it.
    seen.stop();
    await saves.stop();
    try {
      await services.markNotRead!(textId);
      forgetTapped(textId);
      knownTaps.current.clear();
      setPageTaps(new Map());
    } catch (e) {
      saves.go();
      seen.go();
      throw e;
    }
  };

  return {
    revealed,
    /** Show answers: these blanks count as revealed, next to the ones opened before. */
    reveal: (blanks: readonly number[]) => setRevealed((r) => new Set([...r, ...blanks])),
    credits,
    pageTaps,
    tapsFollow,
    finishing,
    complete,
    leaveEnd,
    wpm,
    resetPage,
    onTap,
    onClozeAnswer,
    finishFlow,
    markNotRead,
    replan,
    /** What this visit has seen for 2 s and written (`seenClock`). */
    visitSeen,
    /**
     * A jump moves the place (true), or it did not move after all (false): with true, the next
     * place moves the page and records nothing.
     */
    setJumping: (on: boolean) => {
      jumping.current = on;
    },
  };
}
