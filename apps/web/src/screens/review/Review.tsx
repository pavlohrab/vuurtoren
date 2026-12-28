/**
 * The review session (native mode), in focus mode: no menus, the card alone. Front, then a tap,
 * Space or "Show answer" for the back, then Again / Hard / Good / Easy with the next interval on
 * each button (keys 1–4; Space is Good) or a swipe: left Again, right Good, up Easy, down Hard.
 * Today's cards are the queue (due first, then new words within the daily limit). When they are
 * done, the session can go on with more due or new words, the words met while reading, or learning
 * words ahead of time (`?more=`). Opened from Today it is the first part of the day: its end leads
 * on to the lesson (CardsEnd.tsx).
 * Answers can be taken back one by one (Undo or Z), also after a reload or on another day.
 * Vocabulary cards say their word (R replays it) and sentence: the audio pack's clip, else the
 * system voice; the word plays as the front shows, the sentence on reveal (Settings).
 */
import { inReviewLine, keepRetries, keptRetries, reviewLine } from "./reviewRetries.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Volume2 } from "lucide-react";
import {
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import {
  ArmedButton,
  Button,
  ComputerFrameContext,
  type Direction,
  GESTURE,
  LessonFrame,
  LessonTop,
  Lit,
  MOTION,
  PinnedBar,
  type Rate,
  RateButtons,
  Skeleton,
  useToast,
  Wire,
} from "@app/ui";
import { LEARN_AHEAD_MS, nextStudyDayStart, studyDayStart } from "@app/core";
import { comesBack } from "../../format.js";
import { useServices } from "../../services/context.js";
import { errorText, noEnglish } from "../../services/errors.js";
import type { CardRating, ReviewCard } from "../../services/nativeTypes.js";
import type { KnownUndo } from "../../services/types.js";
import { refreshAfterAnswer } from "../../shell/todayBadge.js";
import { useMenus } from "../../shell/pages.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { sanitizeCardHtml } from "./sanitize.js";
import { showMeaning } from "./showAnswer.js";
import { useMediaUrls } from "./useMedia.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { PlayButton, useSay } from "../../audio/useSay.js";
import { useFeel, useSoundUnlock } from "../../practice/feel.js";
import { type Saying, stopSaying } from "../../audio/play.js";
import { useSwipe } from "./useSwipe.js";
import { type Move, countsNow, doneIn, takenBack } from "./reviewCounts.js";
import { useSheetBars } from "../../theme.js";
import { useGoUp } from "../../shell/UpLink.js";
import { todayQuery } from "../../todayQuery.js";
import { answersSaved } from "../answerSaves.js";
import { cardsAnswered } from "../lessonToday.js";
import { CardsEnd, cardsDone } from "./CardsEnd.js";
import { EmptyReview, ReviewEnd, UndoNotice, reviewHome } from "./ReviewEnd.js";
import "./review.css";

/** Answers that can be taken back (newest last). */
interface Answered {
  card: ReviewCard;
  /** When it was given. */
  at: number;
  /** Missing until it is saved, and for good when that failed. */
  reviewId?: string;
  /** The word was marked "I know it". Without an undo it is not saved yet. */
  known?: { undo?: KnownUndo };
  /** It used up one of the extra cards, so an undo gives that place back. */
  counted: boolean;
}

/** A card that comes before the queue's own. */
interface Ahead {
  card: ReviewCard;
  /** Stays when a fetched queue is without it: it is, or was, on screen. */
  keep: boolean;
}

/** The end of the flashcards waits this long for the day, and then shows without it (ms). */
const DAY_WAIT = 2000;
/** An undo that takes longer than this shows on the answer buttons. */
const UNDO_SHOWS_MS = 150;
/** The pause between a card's word and its sentence. */
const SENTENCE_PAUSE_MS = 600;

/** Whether an answer keeps the card in the steps that Review waits for, as its button says. */
const staysInStep = (card: ReviewCard, rating: CardRating) =>
  !!card.returns?.[rating] &&
  Number(/^(\d+)m$/.exec(card.intervals[rating])?.[1] ?? Infinity) <= LEARN_AHEAD_MS / 60_000;
/** Where a card on screen is counted: one that was answered today is in a step. */
const placeOf = (card: ReviewCard, at: number) =>
  (card.lastReview ?? 0) >= studyDayStart(at) ? "steps" : "left";

/** What a run has after or without the day's cards. */
const RUNS = ["new", "learning", "due", "met"] as const;
type More = (typeof RUNS)[number];

/** How many learning words one "Continue" asks for ahead of their date. */
const MORE_LEARNING = 20;

/** The extra cards a run starts with; the other words come as their own list. */
const extraOf = (more: More | null) => (more === "learning" ? MORE_LEARNING : 0);

/** Where each answer throws the card: Again left, Hard down, Good right, Easy up. */
const FLING = { 1: "left", 2: "down", 3: "right", 4: "up" } as const;
/** Each answer of the buttons, and the one a swipe points at. */
const RATING = { again: 1, hard: 2, good: 3, easy: 4 } as const;
const LEAN: Record<Direction, Rate> = { left: "again", down: "hard", right: "good", up: "easy" };
/** A card that came by a swipe or a button takes a press on Show answer after this long (ms). */
const CARD_ARRIVES = 200;
/**
 * Space and Enter turn the card and also say Good. For this long after the turn (ms) they answer
 * nothing, so a double press never answers a card unread. The four buttons take no press for as
 * long, and the keys 1 to 4 answer at once.
 */
const TURN_RESTS = CARD_ARRIVES + GESTURE.armMs;
/** A word of more letters than this is set smaller (the article left out). */
const LONG_WORD = 16;
/** A sentence of this many letters is set smaller on a computer, as in a lesson. */
const LONG_SENTENCE = 110;

/** What failed, and then why. */
function failed(what: string, e: unknown): string {
  const why = errorText(e, what);
  return why.startsWith(what) ? why : `${what} ${why}`;
}

export function Review() {
  usePageHeader("Review");
  const services = useServices();
  const qc = useQueryClient();
  const { more: moreParam, from }: { more?: string; from?: string } = useSearch({
    from: "/review",
  });
  const home = reviewHome(from);
  const more = RUNS.find((m) => m === moreParam) ?? null;
  /** The flashcards of the day's list, which Continue on Today opened. */
  const ofToday = from === "today" && !more;
  // The cards that come first. The one on screen leads, so no fetched queue replaces it.
  const [ahead, setAhead] = useState<readonly Ahead[]>([]);
  const [aheadFor, setAheadFor] = useState(more);
  if (aheadFor !== more) {
    setAheadFor(more);
    setAhead([]);
  }
  // Extra cards still to give in this session (each saved answer uses one up). Read when the queue
  // is fetched, not part of its key: a key that changes with every answer showed the loading
  // placeholder between cards (the counter and Show answer blinked).
  const extraLeft = useRef<number>(extraOf(more));
  useLayoutEffect(() => {
    extraLeft.current = extraOf(more);
  }, [more]);
  // The words of this run, as their cards. An answered one leaves by itself.
  const runIds = useRef<number[]>(null);
  const [round, setRound] = useState(0);
  /** Try again was pressed, and the reading for it has not begun. */
  const pressed = useRef(false);
  /** Answers and undos saved here. A fetched queue carries the number it was read after. */
  const writes = useRef(0);
  // Extra cards taken back by an undo: their next answer uses a place again.
  const returned = useRef(new Set<number>());
  const queue = useQuery({
    queryKey: ["review", "queue", more, ofToday, round],
    queryFn: async () => {
      // Answers still being saved, also those of a visit that was left, come first.
      while (reviewLine()) await reviewLine();
      const after = writes.current;
      const count = extraLeft.current;
      let asked: Parameters<typeof services.reviewQueue>[0] =
        more === "learning" && count > 0 ? { kind: more, count } : undefined;
      if (more && more !== "learning") {
        const ids = (runIds.current ??= await (more === "due"
          ? services.moreDueCards()
          : more === "new"
            ? services.moreNewCards()
            : services.metCards(from === "today" ? "today" : "practice")));
        asked = { kind: more === "due" ? "due" : "new", count: ids.length, ids };
      }
      // The cards answered this session are kept while the app is open, so leaving the review
      // (Feedback, Back) and coming back still asks one whose answer was taken back.
      const retries = keptRetries();
      const again = pressed.current;
      pressed.current = false;
      const session = await (ofToday || again
        ? services.reviewQueue(asked, retries, {
            ...(ofToday && { today: true }),
            ...(again && { pressed: true }),
          })
        : retries
          ? services.reviewQueue(asked, retries)
          : services.reviewQueue(asked));
      // With an answer saved meanwhile, nobody knows whether its numbers have that answer.
      return { ...session, after, clean: after === writes.current && !reviewLine() };
    },
    staleTime: Infinity,
    gcTime: 0,
  });
  /** Answers and undos whose save, or the fetch after it, is not done. */
  const [work, setWork] = useState(0);
  const [error, setError] = useState<{ text: string; undo?: boolean } | null>(null);
  const toast = useToast();
  const [answerCount, setAnswerCount] = useState(0);
  const [undo, setUndo] = useState<readonly Answered[]>([]);
  /** The same list, for a press that comes before the screen is drawn again. */
  const given = useRef<readonly Answered[]>([]);
  const setGiven = useCallback((next: readonly Answered[]) => {
    given.current = next;
    setUndo(next);
  }, []);
  /** Undos under way: until the card is back, a press belongs to no card. */
  const undoing = useRef(0);
  const [held, setHeld] = useState(false);
  /** An undo that takes long: the answer buttons say that they can't be pressed. */
  const [long, setLong] = useState(false);
  useEffect(() => {
    if (!held) return;
    const t = window.setTimeout(() => setLong(true), UNDO_SHOWS_MS);
    return () => {
      window.clearTimeout(t);
      setLong(false);
    };
  }, [held]);
  /** Cards of answers from an earlier visit, taken back: they come first once fetched. */
  const wanted = useRef<number[]>([]);
  const shownAt = useRef(0);

  /**
   * The answered cards, each with the number of its save (Infinity until then). A card stays away
   * until a queue read after its save says whether it comes back.
   */
  const [gone, setGone] = useState<ReadonlyMap<number, number>>(new Map());
  const after = queue.data?.after ?? 0;
  const cards = useMemo(() => {
    const all = queue.data?.cards ?? [];
    const away = (id: number) => (gone.get(id) ?? 0) > after;
    const fetched = new Map(all.map((c) => [c.cardId, c]));
    const first = ahead.flatMap(({ card: c, keep }) => {
      const now = fetched.get(c.cardId) ?? (keep ? c : undefined);
      return now && queue.data && !away(c.cardId) ? [now] : [];
    });
    const ids = new Set(first.map((c) => c.cardId));
    return [...first, ...all.filter((c) => !ids.has(c.cardId) && !away(c.cardId))];
  }, [queue.data, after, ahead, gone]);
  /** What each answer and undo of this visit did to the counts. */
  const [moves, setMoves] = useState<readonly Move<Answered>[]>([]);
  /** The queue that the counts start from: the last one that no answer cut short. */
  const [counted, setCounted] = useState<typeof queue.data>();
  if (queue.data !== counted && (!queue.data || !counted || queue.data.clean))
    setCounted(queue.data);
  // Flashcards of the day that were done before this visit, so a reload keeps the bar's place.
  const [earlier, setEarlier] = useState<number | null>(null);
  /** What was done before this visit changed: the queue read after this write says it anew. */
  const [recount, setRecount] = useState<number | null>(null);
  if (ofToday && counted) {
    if (earlier === null) setEarlier(counted.done ?? 0);
    else if (recount !== null && counted.after >= recount) {
      setEarlier((counted.done ?? 0) - doneIn(moves));
      setRecount(null);
    }
  }
  const card = cards[0];
  if (card && ahead[0]?.card.cardId !== card.cardId)
    setAhead([{ card, keep: true }, ...ahead.filter((a) => a.card.cardId !== card.cardId)]);
  /** Puts a card first, or second when the one on screen stays. */
  const bring = useCallback((back: ReviewCard, keep: boolean, second = false) => {
    setAhead((list) => {
      const others = list.filter((a) => a.card.cardId !== back.cardId);
      const at = second ? 1 : 0;
      return [...others.slice(0, at), { card: back, keep }, ...others.slice(at)];
    });
  }, []);

  // The answer is shown for one card at a time: a new card (or the same one again, after an
  // answer or an undo) starts hidden. Every answer and undo is a new turn.
  const [turn, setTurn] = useState(0);
  /**
   * The card on screen rises into place (`data-enter`): it came after a swipe or a button. After
   * a key, an undo, or as the first card of a visit it is just there. The hook draws the rise;
   * only the tests read the attribute.
   */
  const [enter, setEnter] = useState(false);
  const cardKey = card ? `${card.cardId}:${turn}` : "";
  const [shownKey, setShownKey] = useState<string | null>(null);
  const shown = shownKey === cardKey;
  /** When the card and its answer came (`performance.now()` times), for the arming rule. */
  const [cardAt, setCardAt] = useState(-CARD_ARRIVES);
  const [answerAt, setAnswerAt] = useState(0);
  const reveal = useCallback(() => {
    setShownKey(cardKey);
    setAnswerAt(performance.now());
  }, [cardKey]);
  useEffect(() => {
    shownAt.current = Date.now();
  }, [cardKey]);

  // Sound: the word as the front shows, the sentence as the answer shows (each a setting).
  const keys = useFeel().keysForAnswers;
  // For the chime at the end.
  useSoundUnlock();
  const speech = useSay();
  const { play } = speech;
  const audio = speech.settings;
  // The prompts depend on the text and clip ids. A fetched queue brings the same card back as a
  // new object, and it should not play again.
  const spoken = card?.spoken;
  const wordAudio = card?.wordAudio;
  const sentence = card?.sentence;
  const sentenceAudio = card?.sentenceAudio;
  const wordSaying = useMemo<Saying | null>(
    () => (spoken ? { clip: wordAudio, text: spoken } : null),
    [spoken, wordAudio],
  );
  const sentenceSaying = useMemo<Saying | null>(
    () => (sentence ? { clip: sentenceAudio, text: sentence } : null),
    [sentence, sentenceAudio],
  );
  const autoWord = audio?.autoplayWord ?? false;
  // Its switch is "Then say its sentence", off while the word is not said.
  const autoSentence = autoWord && (audio?.autoplaySentence ?? false);
  // A vocabulary card shows the word on its front, so the word plays as it shows; a card of an
  // imported deck may ask for the word (English on the front), so its word plays with the answer.
  const wordFirst = card?.layout === "vocab";
  // A vocabulary card says its word as it shows, then (a short pause) its sentence. Each plays
  // once per card: a fetch that changes the card's sentence or clips does not start it again.
  const wordSaid = useRef("");
  const sentenceSaid = useRef("");
  // A fetch during the word runs this again: that run waits for the same word to end too. The
  // next card does not wait for it.
  const wordDone = useRef<{ key: string; done: Promise<unknown> }>({
    key: "",
    done: Promise.resolve(),
  });
  // The last card's word or sentence stops as the next card shows.
  useEffect(() => () => stopSaying(), [cardKey]);
  useEffect(() => {
    if (!cardKey || !wordFirst) return;
    let stopped = false;
    void (async () => {
      if (autoWord && wordSaying && wordSaid.current !== cardKey) {
        wordSaid.current = cardKey;
        wordDone.current = { key: cardKey, done: play("word", wordSaying) };
      }
      if (wordDone.current.key === cardKey) await wordDone.current.done;
      if (stopped || !autoSentence || !sentenceSaying || sentenceSaid.current === cardKey) return;
      await new Promise((r) => setTimeout(r, SENTENCE_PAUSE_MS));
      if (stopped || sentenceSaid.current === cardKey) return;
      sentenceSaid.current = cardKey;
      await play("sentence", sentenceSaying);
    })();
    return () => {
      stopped = true;
    };
  }, [cardKey, autoWord, autoSentence, wordSaying, sentenceSaying, wordFirst, play]);
  useEffect(() => {
    if (!shown || !autoWord || !wordSaying || wordFirst || wordSaid.current === cardKey) return;
    wordSaid.current = cardKey;
    void play("word", wordSaying);
  }, [shown, autoWord, wordSaying, wordFirst, play, cardKey]);

  /** What the last reading no longer has, to go when the finger lets go. */
  const leaving = useRef<ReadonlySet<number>>(new Set());
  const drop = useCallback((ids: ReadonlySet<number>) => {
    if (ids.size) setAhead((list) => list.filter((a) => !ids.has(a.card.cardId)));
  }, []);

  /** The pointer that is down on the review. */
  const fingerRef = useRef<number | null>(null);
  const { refetch } = queue;
  const refresh = useCallback(async () => {
    const { data, isError } = await refetch();
    // A read that an answer cut short brings the old queue: the one after that answer counts.
    if (data && data.after === writes.current && !reviewLine()) {
      if (data.cards.length === 0 && !data.waiting) keepRetries(undefined);
      for (const id of wanted.current) {
        const back = data.cards.find((c) => c.cardId === id);
        if (back) bring(back, true);
      }
      if (wanted.current.length) setTurn((t) => t + 1);
      wanted.current = [];
      // A card that the reading no longer has was answered elsewhere: it goes. A turned card
      // stays for its press, which stores nothing; a card under a finger goes when it lets go.
      if (!isError) {
        const held = latest.current.turned || fingerRef.current !== null;
        const read = new Set(data.cards.map((c) => c.cardId));
        const missing = latest.current.ahead
          .filter((a, i) => !read.has(a.card.cardId) && !(i === 0 && held))
          .map((a) => a.card.cardId);
        const first = latest.current.ahead[0]?.card.cardId;
        leaving.current = new Set(
          first !== undefined && !read.has(first) && fingerRef.current !== null ? [first] : [],
        );
        drop(new Set(missing));
      }
    }
    void qc.invalidateQueries({ queryKey: ["review", "overview"] });
  }, [refetch, qc, bring, drop]);

  // The queue comes again when its next card becomes due (a learning step while the screen is
  // open) and when the app comes back to the foreground. The card on screen stays first.
  const latest = useRef({ refresh, turned: false, ahead });
  useLayoutEffect(() => {
    Object.assign(latest.current, { refresh, turned: !!card && shown, ahead });
  });
  const refreshKeeping = useCallback(() => void latest.current.refresh(), []);
  const nextDue = queue.data?.nextDue ?? null;
  const nextDay = nextStudyDayStart(queue.dataUpdatedAt);
  const refreshAt = Math.min(nextDue ?? nextDay, nextDay);
  useEffect(() => {
    if (!queue.dataUpdatedAt) return;
    const wait = Math.max(0, refreshAt - Date.now()) + 1000;
    const t = window.setTimeout(refreshKeeping, wait);
    return () => window.clearTimeout(t);
  }, [queue.dataUpdatedAt, refreshAt, refreshKeeping]);
  useEffect(() => {
    const onVisible = () => {
      if (document.visibilityState === "visible") refreshKeeping();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshKeeping]);

  /** The next card rises: the answer came by a swipe or a button. */
  const riseNext = useRef(false);
  /** Off once the screen has gone: an answer still being saved then fetches nothing more. */
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);
  /** Saves behind the screen, after what was given before; the queue comes again after the last. */
  const save = useCallback(async (job: () => Promise<void>, then?: () => Promise<unknown>) => {
    setWork((n) => n + 1);
    await inReviewLine(job);
    if (alive.current && !reviewLine()) {
      await latest.current.refresh();
      await then?.();
    }
    setWork((n) => n - 1);
  }, []);
  const answeredKey = useRef("");
  /** "I know it" on the first flashcard of a word: the card goes, with no answer. */
  const know = useCallback(() => {
    if (!card?.newWord || !services.keepKnown || undoing.current || answeredKey.current === cardKey)
      return;
    answeredKey.current = cardKey;
    const { cardId } = card;
    const known: { undo?: KnownUndo } = {};
    const own: Answered = { card, at: Date.now(), counted: false, known };
    const from = placeOf(card, own.at);
    setMoves((all) => [...all, { of: own, n: Infinity, from, to: null }]);
    setError(null);
    riseNext.current = true;
    setCardAt(performance.now());
    setGone((g) => new Map(g).set(cardId, Infinity));
    setAhead((list) => list.filter((a) => a.card.cardId !== cardId));
    setTurn((t) => t + 1);
    setGiven([...given.current.slice(-19), own]);
    const store = services.keepKnown(card.newWord);
    void save(async () => {
      try {
        const { undo } = await store();
        if (undo) known.undo = undo;
        else setGiven(given.current.filter((a) => a !== own));
        const saved = ++writes.current;
        setMoves((all) => all.map((m) => (m.of === own ? { ...m, n: saved } : m)));
        setGone((g) => new Map(g).set(cardId, saved));
        refreshAfterAnswer(qc);
      } catch (e) {
        const said = failed("The word could not be marked as known.", e);
        setError({ text: said });
        if (!alive.current) toast(said);
        setGiven(given.current.filter((a) => a !== own));
        setMoves((all) => all.filter((m) => m.of !== own));
        setGone((g) => {
          const next = new Map(g);
          next.delete(cardId);
          return next;
        });
        bring(card, false, latest.current.turned);
      }
    });
  }, [card, cardKey, services, save, bring, setGiven, qc, toast]);
  const answer = useCallback(
    (rating: CardRating, thrown = false) => {
      if (!card || undoing.current || answeredKey.current === cardKey) return;
      answeredKey.current = cardKey;
      if (ofToday) cardsAnswered();
      const at = Date.now();
      const ms = at - shownAt.current;
      const { cardId } = card;
      // As it was first shown: a later reading brings the card with what happened since.
      const seen = ahead.find((a) => a.card.cardId === cardId)?.card ?? card;
      const own: Answered = { card, at, counted: false };
      const from = placeOf(card, at);
      const to = staysInStep(card, rating) ? "steps" : "done";
      setMoves((all) => [...all, { of: own, n: Infinity, from, to }]);
      setError(null);
      riseNext.current = thrown;
      // A key answers on purpose: its next card takes a press at once.
      setCardAt(thrown ? performance.now() : -CARD_ARRIVES);
      // The next card shows now; the answer is saved and the queue fetched behind it.
      setGone((g) => new Map(g).set(cardId, Infinity));
      setAhead((list) => list.filter((a) => a.card.cardId !== cardId));
      setTurn((t) => t + 1);
      setAnswerCount((n) => n + 1);
      setGiven([...given.current.slice(-19), own]);
      // Kept from the press: the answers before it can still be on their way to the data.
      const sent = [cardId, rating, ms, at, seen.lastReview ?? 0] as const;
      const store = services.keepReview?.(...sent) ?? (() => services.answerReview(...sent));
      void save(async () => {
        try {
          const { reviewId, elsewhere } = await store();
          if (elsewhere) {
            // Nothing was stored: the next reading says when the card comes again.
            const read = ++writes.current;
            setGone((g) => new Map(g).set(cardId, read));
            setMoves((all) => all.map((m) => (m.of === own ? { ...m, n: read, to: null } : m)));
            setRecount(read);
            setAnswerCount((n) => n - 1);
            setGiven(given.current.filter((a) => a !== own));
            return;
          }
          own.reviewId = reviewId;
          const saved = ++writes.current;
          setMoves((all) => all.map((m) => (m.of === own ? { ...m, n: saved } : m)));
          setGone((g) => new Map(g).set(cardId, saved));
          refreshAfterAnswer(qc);
          const day = studyDayStart(at);
          const kept = keptRetries();
          const previous = kept?.day === day ? kept.ids : [];
          const firstAnswer = !previous.includes(cardId);
          if (firstAnswer) keepRetries({ day, ids: [...previous, cardId] });
          const uses = firstAnswer || returned.current.delete(cardId);
          own.counted = more === "learning" && uses;
          if (own.counted) extraLeft.current = Math.max(0, extraLeft.current - 1);
          // The screen went while it was saved (Back, the ×): Review's count comes again elsewhere.
          if (!alive.current) void qc.invalidateQueries({ queryKey: ["review", "overview"] });
        } catch (e) {
          const said = failed("The answer could not be saved.", e);
          setError({ text: said });
          if (!alive.current) toast(said);
          setAnswerCount((n) => n - 1);
          setGiven(given.current.filter((a) => a !== own));
          setMoves((all) => all.filter((m) => m.of !== own));
          setGone((g) => {
            const next = new Map(g);
            next.delete(cardId);
            return next;
          });
          // Its card comes back at once, or after the one that is turned already.
          bring(card, false, latest.current.turned);
        }
      });
    },
    [card, cardKey, ahead, services, save, bring, setGiven, more, ofToday, qc, toast],
  );

  // Beyond this session (after a reload, on another day): the latest answer stored.
  const stored = useQuery({
    queryKey: ["review", "last"],
    queryFn: async () => {
      while (reviewLine()) await reviewLine();
      return services.lastReview();
    },
    enabled: undo.length === 0,
  });
  const canUndo = undo.length > 0 || !!stored.data;

  const readStored = stored.refetch;
  const takeBack = useCallback(() => {
    // The last answer given, also when it is still being saved. Each press takes its own.
    const own = given.current.at(-1);
    setGiven(given.current.slice(0, -1));
    setError(null);
    undoing.current++;
    setHeld(true);
    // Kept from the press, as an answer is, also when that answer is still on its way.
    const undoOwn =
      own && !own.known ? services.keepUndo?.(own.card.cardId, own.reviewId ?? own.at) : undefined;
    const release = () => {
      undoing.current--;
      setHeld(undoing.current > 0);
    };
    void save(
      async () => {
        try {
          if (own?.known) {
            if (own.known.undo) await services.undoKnown!(own.known.undo);
            const saved = ++writes.current;
            setMoves((all) => takenBack(all, (a) => a === own, saved));
            refreshAfterAnswer(qc);
            setGone((g) => {
              const next = new Map(g);
              next.delete(own.card.cardId);
              return next;
            });
            bring(own.card, true);
            setTurn((t) => t + 1);
            return;
          }
          // Its save failed, so there is nothing to take back but the card.
          if (own && !own.reviewId) {
            await undoOwn?.();
            return bring(own.card, false);
          }
          const last = own
            ? { cardId: own.card.cardId, reviewId: own.reviewId! }
            : await services.lastReview();
          if (!last) return;
          await (undoOwn ? undoOwn() : services.undoReview(last.cardId, last.reviewId));
          const saved = ++writes.current;
          setMoves((all) => takenBack(all, (a) => a.reviewId === last.reviewId, saved));
          refreshAfterAnswer(qc);
          const day = studyDayStart(Date.now());
          const kept = keptRetries();
          const ids = kept?.day === day ? kept.ids : [];
          if (!ids.includes(last.cardId)) keepRetries({ day, ids: [...ids, last.cardId] });
          setGone((g) => {
            const next = new Map(g);
            next.delete(last.cardId);
            return next;
          });
          if (!own) {
            setRecount(saved);
            wanted.current.push(last.cardId);
            return;
          }
          setAnswerCount((n) => n - 1);
          if (own.counted) {
            returned.current.add(last.cardId);
            extraLeft.current++;
          }
          bring(own.card, true);
          setTurn((t) => t + 1);
        } catch (e) {
          if (own) setGiven([...given.current, own]);
          const said = errorText(e, "The answer could not be taken back.");
          setError({ text: said, undo: true });
          if (!alive.current) toast(said);
        } finally {
          if (own) release();
        }
      },
      async () => {
        await readStored();
      },
    ).then(own ? undefined : release);
  }, [services, save, bring, setGiven, readStored, qc, toast]);

  const waiting = queue.data?.waiting ?? 0;
  const counts = countsNow(counted, moves, earlier ?? 0);
  const left = counts.toGo + counts.toRetry;
  /** Something is not saved or not read again yet, so the numbers are not the last ones. */
  const busy = work > 0 || [...gone.values()].some((n) => n > after);
  // A swipe answers on the front too: no need to show the answer first.
  const cardRef = useRef<HTMLElement>(null);
  const swipe = useSwipe({
    enabled: !!card && !held,
    card: cardRef,
    fingerRef,
    onLeft: (thrown) => answer(1, thrown),
    onRight: (thrown) => answer(3, thrown),
    onUp: (thrown) => answer(4, thrown),
    onDown: (thrown) => answer(2, thrown),
    onRelease: () => {
      drop(leaving.current);
      leaving.current = new Set();
    },
    // A tap that moved a little: show the answer, as a click on the card does.
    onTap: (target) => {
      if (shown || !(target instanceof Element) || target.closest("button")) return;
      if (target.closest(".review-card")) reveal();
    },
  });
  // After a swipe or a button the next card rises into place, and is marked while it does.
  const rise = useEffectEvent(() => swipe.rise());
  const settle = useEffectEvent(() => swipe.settle());
  useLayoutEffect(() => {
    const rising = riseNext.current && !!cardKey;
    riseNext.current = false;
    setEnter(rising);
    if (!rising) {
      settle();
      return;
    }
    rise();
    const t = window.setTimeout(() => setEnter(false), MOTION.base);
    return () => window.clearTimeout(t);
  }, [cardKey]);

  // Each card takes the focus, so Tab goes on from it: the button that answered the last one is
  // gone. A dialog over the review keeps it.
  useLayoutEffect(() => {
    const el = cardRef.current;
    const at = document.activeElement;
    if (el && (at === document.body || el.closest(".k-lesson")?.contains(at)))
      el.focus({ preventScroll: true });
  }, [cardKey]);

  useLayoutEffect(() => {
    if (shown && cardRef.current) return showMeaning(cardRef.current);
    return undefined;
  }, [shown, cardKey]);

  const answerByKey = useEffectEvent((dir: Direction) => swipe.key(dir));
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!keys || e.metaKey || e.ctrlKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;
      // A layer over the review has its own keys.
      if (target instanceof Element && target !== document.body && !target.closest(".k-lesson"))
        return;
      // Enter and Space press the button or the link that has the focus.
      if ((e.key === " " || e.key === "Enter") && target?.closest?.("button, a[href]")) return;
      if (e.key === "z" || e.key === "Z") {
        e.preventDefault();
        // Held down it would go on to the answers of earlier days.
        if (!e.repeat) takeBack();
        return;
      }
      if (!card) return;
      if (e.key === "r" || e.key === "R") {
        e.preventDefault();
        if (wordSaying) void play("word", wordSaying);
        return;
      }
      if (!shown) {
        if (e.key === " " || e.key === "Enter") {
          e.preventDefault();
          if (!e.repeat) reveal();
        }
        return;
      }
      // Through the swipe card, so a copy still flying lands and a rise still running ends.
      const n = Number(e.key);
      if (n >= 1 && n <= 4) {
        e.preventDefault();
        if (!e.repeat) answerByKey(FLING[n as CardRating]);
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        // A key that is held down goes through no cards.
        if (!e.repeat && performance.now() > answerAt + TURN_RESTS) answerByKey(FLING[3]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, card, shown, answerAt, reveal, takeBack, wordSaying, play]);

  // The days that the answer gives go by the cards due on each day. So they are read as the answer
  // shows, for this card alone, and after the answers before it.
  const { reviewIntervals } = services;
  const moved = useQuery({
    queryKey: ["review", "intervals", cardKey, studyDayStart(queue.dataUpdatedAt)],
    queryFn: async ({ signal }) => {
      while (reviewLine()) await reviewLine();
      // The save that it waited for made it begin again.
      signal.throwIfAborted();
      return reviewIntervals!(card!.cardId);
    },
    enabled: shown && !!card && !!reviewIntervals,
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  /** Until they are read a button says no days, as they can still move. Minutes don't. */
  const waits = !!reviewIntervals && moved.isPending;
  const intervalOf = (r: CardRating) => {
    const own = card!.intervals[r];
    return waits && !/[mh]$/.test(own) ? "\u00a0" : (moved.data?.[r] ?? own);
  };

  const navigate = useNavigate();
  const goUp = useGoUp();
  // From Today it goes back, so that Back on Today never opens the cards again.
  const leave = () => (from === "today" ? goUp("/") : void navigate({ to: home.to }));
  const rates = card && {
    again: comesBack(intervalOf(1)),
    hard: comesBack(intervalOf(2)),
    good: comesBack(intervalOf(3)),
    easy: comesBack(intervalOf(4)),
  };
  // No card, and none on its way.
  const ended =
    !queue.isPending &&
    !queue.isError &&
    !card &&
    !busy &&
    !(queue.isFetching && left > 0) &&
    (!error || !!error.undo);
  // A failed undo with no card: the page stays, and says it.
  const undoFailed = error?.undo ? { text: error.text, onRetry: () => takeBack() } : undefined;
  /** No card, and nothing is loading or has failed: the end after the last card. */
  const atEnd =
    !card &&
    !queue.isPending &&
    !queue.isError &&
    !busy &&
    !(queue.isFetching && left > 0) &&
    !(error && !error.undo);
  useSheetBars(!useContext(ComputerFrameContext) && atEnd);
  // The day as it is after the last answer. Its end shows when this is read.
  const day = useQuery({
    queryKey: ["review", "day", round, answerCount],
    queryFn: async () => {
      await answersSaved();
      return Promise.race([
        qc.fetchQuery({ ...todayQuery(services, qc), staleTime: 0, retry: false }),
        new Promise<null>((r) => setTimeout(() => r(null), DAY_WAIT)),
      ]).catch(() => null);
    },
    enabled: ofToday && ended,
    staleTime: Infinity,
    gcTime: 0,
  });
  // The first day ends with its words, so its end waits for them too.
  const lastEnd = ofToday && ended && !!day.data?.progress.finished;
  const firstWords = useQuery({
    queryKey: ["review", "firstDayWords", round, answerCount],
    queryFn: () =>
      Promise.race([
        services.firstDayWords(),
        new Promise<null>((r) => setTimeout(() => r(null), DAY_WAIT)),
      ]).catch(() => null),
    enabled: lastEnd,
    staleTime: Infinity,
    gcTime: 0,
  });
  const readingDay = ofToday && ended && (day.isPending || (lastEnd && firstWords.isPending));
  // Opened again when all are done (a reload, an old link): the same end.
  const ofDay = ofToday && ended && (answerCount > 0 || waiting > 0 || cardsDone(day.data));
  const empty = ended && !readingDay && !ofDay && answerCount === 0 && waiting === 0;
  useFocusMode(!empty);
  useMenus(empty);
  // With words in Anki there is nothing to review here. Only the answer itself says so: an
  // overview that failed to load sends nobody away.
  const overview = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    staleTime: 60_000,
  });
  const inAnki = overview.data?.native === false;
  useEffect(() => {
    if (inAnki) void navigate({ to: "/words", replace: true });
  }, [inAnki, navigate]);
  // Only the server can say what the words that are left mean, and it was away or silent.
  const unsaid = !card && queue.data?.waits ? noEnglish(queue.data.waits) : null;
  const away = unsaid ? (
    <ErrorNotice
      error={unsaid.message}
      said={unsaid}
      onRetry={() => {
        pressed.current = true;
        setRound((r) => r + 1);
      }}
    />
  ) : null;
  const ways = {
    from,
    readAt: queue.dataUpdatedAt,
    onDue: (ids: number[]) => {
      runIds.current = ids;
      setRound((r) => r + 1);
    },
    onNew: () => {
      runIds.current = null;
      // A second time the address stays as it is, so the round asks for the reading.
      if (more === "new") setRound((r) => r + 1);
    },
    onLearning: () => {
      extraLeft.current = MORE_LEARNING;
      // A second time the address stays as it is, so the round asks for the reading.
      if (more === "learning") setRound((r) => r + 1);
    },
  };
  const lean = swipe.direction ? LEAN[swipe.direction] : undefined;

  if (inAnki) return null;
  if (empty)
    return (
      <EmptyReview
        {...ways}
        away={away}
        nextDue={queue.data?.nextDue ?? null}
        afterNew={more === "new"}
        onUndo={canUndo ? () => takeBack() : undefined}
        undoFailed={undoFailed}
      />
    );

  return (
    <LessonFrame
      label="Review"
      place="center"
      parts
      held={!!card && shown}
      end={atEnd && !readingDay}
      contentKey={cardKey}
      swipe={swipe.handlers}
      onLeave={leave}
      top={
        <>
          {/* The page's heading for screen readers while cards are shown. */}
          {card ? <h1 className="k-sr">Review</h1> : null}
          <LessonTop
            close="Close Review"
            onClose={leave}
            share={counts.share}
            barText={`${counts.answered} of ${counts.answered + counts.toRetry + counts.toGo}`}
            // Today's end says what the whole day held, so it does not count this visit.
            {...(ofToday && ended ? {} : { counts: { ...counts, unit: "card" as const } })}
            // The next card's word starts just after the press: the counts wait for the save too.
            quiet={speech.playing !== null || work > 0}
            undo={{ onUndo: () => takeBack(), ready: canUndo, showKey: keys }}
          />
        </>
      }
      bottom={
        card && rates ? (
          <PinnedBar>
            {error ? (
              <p className="error-text review-error" role="alert">
                {error.text}
              </p>
            ) : null}
            {shown ? (
              <RateButtons
                rates={rates}
                keys={keys}
                {...(lean ? { lean } : {})}
                arrivedAt={answerAt}
                off={held && long}
                // A copy of the card flies off the way this answer goes, as a swipe would.
                onRate={(r) => swipe.fling(FLING[RATING[r]])}
              />
            ) : (
              <ArmedButton
                variant="primary"
                size="lg"
                className="k-btn--block"
                aria-keyshortcuts={keys ? "Space" : undefined}
                arrivedAt={cardAt}
                wait={CARD_ARRIVES}
                onClick={reveal}
              >
                Show answer
                {keys ? (
                  <kbd className="k-key" aria-hidden>
                    Space
                  </kbd>
                ) : null}
              </ArmedButton>
            )}
          </PinnedBar>
        ) : undefined
      }
    >
      {queue.isPending ? (
        <Skeleton style={{ height: 280, width: "100%" }} />
      ) : queue.isError && !card ? (
        <ErrorNotice
          title="The cards could not be loaded."
          error={queue.error}
          onRetry={() => void queue.refetch()}
        />
      ) : card ? (
        <CardView
          key={cardKey}
          card={card}
          cardRef={cardRef}
          enter={enter}
          shown={shown}
          direction={swipe.direction}
          onReveal={reveal}
          onKnown={card.newWord && services.keepKnown && services.undoKnown ? know : undefined}
          playing={speech.playing}
          keys={keys}
          onPlay={(which) => {
            const what =
              which === "word"
                ? wordSaying
                : which === "sentence"
                  ? sentenceSaying
                  : card.ownSentence && { text: card.ownSentence.text };
            if (what) void play(which, what);
          }}
        />
      ) : busy || readingDay || (queue.isFetching && left > 0) ? (
        <p className="review-end-lede review-checking" role="status">
          Checking for more cards…
        </p>
      ) : error && !error.undo ? (
        <ErrorNotice
          title="The review could not be saved."
          error={error.text}
          onRetry={() => {
            setError(null);
            void refresh();
          }}
        />
      ) : ofDay ? (
        <CardsEnd
          day={day.data ?? null}
          firstWords={firstWords.data ?? []}
          did={undo.length > 0}
          waiting={waiting}
          away={away}
          notice={<UndoNotice failed={undoFailed} />}
          onMoreCards={() => setRound((r) => r + 1)}
        />
      ) : (
        <ReviewEnd
          {...ways}
          answers={answerCount}
          waiting={waiting}
          undoFailed={undoFailed}
          afterNew={more === "new"}
        />
      )}
    </LessonFrame>
  );
}

/** While mounted, the app shows the page alone (no sidebar, tab bar or top bar). */
function useFocusMode(on: boolean) {
  useEffect(() => {
    if (!on) return;
    document.documentElement.dataset["focus"] = "";
    return () => {
      delete document.documentElement.dataset["focus"];
    };
  }, [on]);
}

function CardView({
  card,
  cardRef: ref,
  enter,
  shown,
  direction,
  onReveal,
  onKnown,
  playing,
  keys,
  onPlay,
}: {
  card: ReviewCard;
  /** The card's element: the swipe moves it. */
  cardRef: RefObject<HTMLElement | null>;
  /** It came after an answer: it rises into place. */
  enter: boolean;
  shown: boolean;
  /** The answer a let-go would give, on the card's edge. */
  direction: Direction | null;
  onReveal: () => void;
  /** "I know it", on the first flashcard of a word. */
  onKnown: (() => void) | undefined;
  playing: string | null;
  /** Keys for answers: only then does the word's speaker name R. */
  keys: boolean;
  onPlay: (which: "word" | "sentence" | "own") => void;
}) {
  // The deck path means something only for cards that came from Anki.
  const meta = [card.isNew ? "New" : "", card.fromAnki ? card.deck : ""].filter(Boolean);
  const urls = useMediaUrls(card.media);
  const bare = card.word?.replace(/^(de|het|een) /, "");
  const long = (bare?.match(/\p{L}/gu)?.length ?? 0) > LONG_WORD;
  const front = useMemo(() => sanitizeCardHtml(card.front, urls), [card.front, urls]);
  const back = useMemo(() => sanitizeCardHtml(card.back, urls), [card.back, urls]);
  const audio = shown ? [...new Set([...card.audioFront, ...card.audioBack])] : card.audioFront;
  const vocab = card.layout === "vocab";
  const two = useContext(ComputerFrameContext);
  const metaLine = meta.length ? (
    <div className="review-meta">
      {meta.map((m) => (
        <span key={m}>{m}</span>
      ))}
      {onKnown ? (
        <button type="button" className="k-link review-known" onClick={onKnown}>
          I know it
        </button>
      ) : null}
    </div>
  ) : null;
  const sayWord = card.spoken ? (
    <PlayButton
      {...(keys ? { label: "Play the word (R)" } : {})}
      word={card.spoken}
      playing={playing === "word"}
      check={{
        key: `word:${card.wordAudio ?? ""}:${card.spoken}`,
        what: () => ({ clip: card.wordAudio, text: card.spoken }),
      }}
      onPlay={() => onPlay("word")}
    />
  ) : null;
  const ask = vocab ? (
    <>
      <div className="review-said">
        {sayWord}
        <p className={long ? "review-word review-word--long" : "review-word"} lang="nl">
          {card.article ? <span className="review-article">{card.article} </span> : null}
          {card.word}
        </p>
      </div>
      {card.sentence ? (
        <div className="review-said">
          <PlayButton
            label="Play the sentence"
            playing={playing === "sentence"}
            check={{
              key: `sentence:${card.sentenceAudio ?? ""}:${card.sentence}`,
              what: () => ({ clip: card.sentenceAudio, text: card.sentence }),
            }}
            onPlay={() => onPlay("sentence")}
          />
          <p
            className="review-sentence"
            lang="nl"
            data-long={two && card.sentence.length >= LONG_SENTENCE ? "" : undefined}
          >
            {two ? (
              <Lit
                text={card.sentence}
                spans={card.sentenceHighlight ? [card.sentenceHighlight] : []}
              />
            ) : (
              <Marked text={card.sentence} at={card.sentenceHighlight} />
            )}
          </p>
        </div>
      ) : null}
    </>
  ) : (
    <>
      <div
        className="review-html"
        lang="nl"
        // Sanitised above: formatting tags only, no scripts or event handlers.
        dangerouslySetInnerHTML={{ __html: shown ? back : front }}
      />
      {shown && card.spoken ? (
        <div className="review-said">
          {sayWord}
          <span className="review-spoken" lang="nl">
            {card.spoken}
          </span>
        </div>
      ) : null}
    </>
  );
  const meaning =
    vocab && shown ? (
      <div className="review-back">
        <p className="review-gloss">{card.gloss ?? "No meaning on this card."}</p>
        {card.sentenceTranslation ? (
          <p className="review-translation">{card.sentenceTranslation}</p>
        ) : null}
      </div>
    ) : null;
  const sounds = audio.length ? (
    <div className="row review-audio">
      {audio.map((name) =>
        urls[name] ? (
          <Button
            key={name}
            size="sm"
            variant="ghost"
            onClick={() => void new Audio(urls[name]).play().catch(() => undefined)}
          >
            <Volume2 size={14} aria-hidden /> Play sound
          </Button>
        ) : null,
      )}
    </div>
  ) : null;
  const own =
    shown && card.ownSentence ? (
      <figure className="review-own">
        <figcaption>
          From your texts: <span lang="nl">{card.ownSentence.title}</span>
        </figcaption>
        <div className="review-said">
          <PlayButton
            label={`Play the sentence, From your texts: ${card.ownSentence.title}`}
            playing={playing === "own"}
            check={{
              key: `own:${card.ownSentence.text}`,
              what: () => ({ text: card.ownSentence!.text }),
            }}
            onPlay={() => onPlay("own")}
          />
          <blockquote lang="nl">
            <Marked text={card.ownSentence.text} at={card.ownSentence.highlight} />
          </blockquote>
        </div>
      </figure>
    ) : null;
  return (
    <article
      ref={ref}
      className="review-card"
      data-swipe-card="xy"
      tabIndex={-1}
      data-enter={enter ? "" : undefined}
      aria-live="polite"
      data-layout={card.layout}
      data-swipe={direction ?? undefined}
      // A mouse click leaves the focus on the card: a speaker that kept it would take the Space
      // and Enter that show and give the answer. Tab still reaches the speaker.
      onMouseDown={(e) => {
        if (e.target instanceof Element && e.target.closest("button")) e.preventDefault();
      }}
      onClick={(e) => {
        // A tap on the front shows the answer; buttons inside keep their own action.
        if (!shown && !(e.target as HTMLElement).closest("button")) onReveal();
      }}
    >
      {two ? (
        <>
          <div className="review-q">
            <div className="review-over">{metaLine}</div>
            <div className="review-front" data-wire-part>
              {ask}
              {sounds}
            </div>
          </div>
          <div className="review-a" data-wire-part>
            {meaning}
            {own}
          </div>
          {/* Drawn once the card has risen: until then its words are still on their way. */}
          {meaning && !enter ? (
            <Wire
              from={card.sentence ? ".review-sentence .k-lit" : ".review-word"}
              to=".review-gloss"
              tone="word"
            />
          ) : null}
        </>
      ) : (
        <>
          {metaLine}
          {ask}
          {meaning}
          {sounds}
          {own}
        </>
      )}
    </article>
  );
}

/** Dutch with its word underlined. */
function Marked({ text, at }: { text: string; at: [number, number] | undefined }) {
  if (!at) return text;
  return (
    <>
      {text.slice(0, at[0])}
      <mark>{text.slice(...at)}</mark>
      {text.slice(at[1])}
    </>
  );
}
