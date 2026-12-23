/**
 * The review session (native mode), in focus mode: no menus, the card alone. Front, then a tap,
 * Space or "Show answer" for the back, then Again / Hard / Good / Easy with the next interval on
 * each button (keys 1–4; Space is Good) or a swipe: left Again, right Good, up Easy, down Hard.
 * Today's cards are the queue (due first, then new words within the daily limit). When they are
 * done, the session can go on with more new words or learning words ahead of time (`?more=`).
 * Answers can be taken back one by one (Undo or Z), also after a reload or on another day.
 * Vocabulary cards say their word (R replays it) and sentence: the audio pack's clip, else the
 * system voice; the word plays as the front shows, the sentence on reveal (Settings).
 */
import { type Retries, keepRetries, keptRetries } from "./reviewRetries.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { Volume2 } from "lucide-react";
import {
  type RefObject,
  useCallback,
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
  type Direction,
  LessonFrame,
  LessonTop,
  MOTION,
  PinnedBar,
  type Rate,
  RateButtons,
  Skeleton,
} from "@app/ui";
import { nextStudyDayStart, studyDayStart } from "@app/core";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { CardRating, ReviewCard } from "../../services/nativeTypes.js";
import { refreshAfterAnswer } from "../../shell/todayBadge.js";
import { useMenus } from "../../shell/pages.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { sanitizeCardHtml } from "./sanitize.js";
import { useMediaUrls } from "./useMedia.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { PlayButton, useSay } from "../../audio/useSay.js";
import { useFeel } from "../../practice/feel.js";
import { type Saying, stopSaying } from "../../audio/play.js";
import { useSwipe } from "./useSwipe.js";
import { reviewCounts } from "./reviewCounts.js";
import { EmptyReview, ReviewEnd, reviewHome } from "./ReviewEnd.js";
import "./review.css";

/** Answers that can be taken back (newest last). */
interface Answered {
  cardId: number;
  reviewId: string;
  /** It used up one of the extra cards, so an undo gives that place back. */
  counted: boolean;
}

/** The pause between a card's word and its sentence. */
const SENTENCE_PAUSE_MS = 600;

/** How many extra cards one "Continue" asks for. */
const MORE = { new: 10, learning: 20 } as const;

/** The extra cards a run starts with; the due words come as their own list. */
const extraOf = (more: "new" | "learning" | "due" | null) =>
  more === "new" || more === "learning" ? MORE[more] : 0;

/** Where each answer throws the card: Again left, Hard down, Good right, Easy up. */
const FLING = { 1: "left", 2: "down", 3: "right", 4: "up" } as const;
/** Each answer of the buttons, and the one a swipe points at. */
const RATING = { again: 1, hard: 2, good: 3, easy: 4 } as const;
const LEAN: Record<Direction, Rate> = { left: "again", down: "hard", right: "good", up: "easy" };
/** A card that came by a swipe or a button takes a press on Show answer after this long (ms). */
const CARD_ARRIVES = 200;
/** A word of more letters than this is set smaller (the article left out). */
const LONG_WORD = 16;

export function Review() {
  usePageHeader("Review");
  const services = useServices();
  const qc = useQueryClient();
  const { more: moreParam, from }: { more?: string; from?: string } = useSearch({
    from: "/review",
  });
  const home = reviewHome(from);
  const more: "new" | "learning" | "due" | null =
    moreParam === "new" || moreParam === "learning" || moreParam === "due" ? moreParam : null;
  // Extra cards still to give in this session (each answer uses one up).
  const [extraLeft, setExtraLeft] = useState<number>(extraOf(more));
  const [extraFor, setExtraFor] = useState(more);
  if (extraFor !== more) {
    setExtraFor(more);
    setExtraLeft(extraOf(more));
  }
  const extra =
    more && more !== "due" && extraLeft > 0 ? { kind: more, count: extraLeft } : undefined;
  // The due words of this run, as their cards. An answered one leaves by itself.
  const dueIds = useRef<number[]>(null);
  const [round, setRound] = useState(0);
  // Read when the queue is fetched, not part of its key: a key that changes with every answer
  // showed the loading placeholder between cards (the counter and Show answer blinked).
  const extraRef = useRef(extra);
  // The cards answered this session: kept while the app is open, so leaving the review (Feedback,
  // Back) and coming back still brings the missed ones back after their short wait.
  const retries = useRef<Retries>(keptRetries());
  // Extra cards taken back by an undo: their next answer uses a place again.
  const returned = useRef(new Set<number>());
  useLayoutEffect(() => {
    extraRef.current = extra;
  });
  const queue = useQuery({
    queryKey: ["review", "queue", more, round],
    queryFn: async () => {
      let asked: Parameters<typeof services.reviewQueue>[0] = extraRef.current;
      if (more === "due") {
        const ids = (dueIds.current ??= await services.moreDueCards());
        asked = { kind: "due", count: ids.length, ids };
      }
      return retries.current
        ? services.reviewQueue(asked, retries.current)
        : services.reviewQueue(asked);
    },
    staleTime: Infinity,
    gcTime: 0,
  });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [answerCount, setAnswerCount] = useState(0);
  const [undo, setUndo] = useState<Answered[]>([]);
  /** After an undo, this card comes first. */
  const [first, setFirst] = useState<number | null>(null);
  const shownAt = useRef(0);

  /**
   * Cards answered while the queue is still being fetched again: they leave at once, so the next
   * card shows straight away instead of the answered one coming back for a moment.
   */
  const [gone, setGone] = useState<ReadonlySet<number>>(new Set());
  const cards = useMemo(() => {
    const all = queue.data?.cards ?? [];
    const list = gone.size ? all.filter((c) => !gone.has(c.cardId)) : all;
    if (first === null) return list;
    const i = list.findIndex((c) => c.cardId === first);
    return i > 0 ? [list[i]!, ...list.slice(0, i), ...list.slice(i + 1)] : list;
  }, [queue.data, first, gone]);
  const card = cards[0];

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
  const autoSentence = audio?.autoplaySentence ?? false;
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

  const refresh = useCallback(async () => {
    const { data } = await queue.refetch();
    if (data && data.cards.length === 0 && !data.waiting)
      keepRetries((retries.current = undefined));
    void qc.invalidateQueries({ queryKey: ["review", "overview"] });
  }, [queue, qc]);

  // The queue comes again when its next card becomes due (a learning step while the screen is
  // open) and when the app comes back to the foreground. The card on screen stays first.
  const latest = useRef({ refresh, card });
  useEffect(() => {
    latest.current = { refresh, card };
  });
  const refreshKeeping = useCallback(() => {
    const { refresh: again, card: current } = latest.current;
    if (current) setFirst(current.cardId);
    void again();
  }, []);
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
  const answer = useCallback(
    async (rating: CardRating, thrown = false) => {
      if (!card || busy) return;
      setBusy(true);
      setError(null);
      riseNext.current = thrown;
      // A key answers on purpose: its next card takes a press at once.
      setCardAt(thrown ? performance.now() : -CARD_ARRIVES);
      // The next card shows now; the answer is saved and the queue fetched behind it.
      const answered = card.cardId;
      setGone((g) => new Set(g).add(answered));
      setFirst(null);
      setTurn((t) => t + 1);
      try {
        const day = studyDayStart(Date.now());
        const { reviewId } = await services.answerReview(
          card.cardId,
          rating,
          Date.now() - shownAt.current,
        );
        refreshAfterAnswer(qc);
        const previous = retries.current?.day === day ? retries.current.ids : [];
        const firstAnswer = !previous.includes(answered);
        if (firstAnswer) keepRetries((retries.current = { day, ids: [...previous, answered] }));
        // The screen went while it was saved (Back, the ×): Review's count comes again elsewhere.
        if (!alive.current) {
          void qc.invalidateQueries({ queryKey: ["review", "overview"] });
          return;
        }
        const uses = firstAnswer || returned.current.delete(answered);
        const counted =
          !!more && more !== "due" && uses && (more === "learning" || !!card.isNew);
        setUndo((u) => [...u.slice(-19), { cardId: card.cardId, reviewId, counted }]);
        setAnswerCount((n) => n + 1);
        if (counted) {
          const left = Math.max(0, extraLeft - 1);
          extraRef.current = left > 0 ? { kind: more, count: left } : undefined;
          setExtraLeft(left);
        }
        await refresh();
      } catch (e) {
        setError(errorText(e, "The answer could not be saved."));
      } finally {
        // The fetched queue decides now (a card due again soon comes back in its place).
        setGone((g) => {
          const next = new Set(g);
          next.delete(answered);
          return next;
        });
        setBusy(false);
      }
    },
    [card, busy, services, refresh, more, extraLeft, qc],
  );

  // Beyond this session (after a reload, on another day): the latest answer stored.
  const stored = useQuery({
    queryKey: ["review", "last"],
    queryFn: () => services.lastReview(),
    enabled: undo.length === 0,
  });
  const canUndo = undo.length > 0 || !!stored.data;

  const takeBack = useCallback(async () => {
    if (busy) return;
    const own = undo.at(-1);
    setBusy(true);
    setError(null);
    try {
      const last = own ?? (await services.lastReview());
      if (!last) return;
      await services.undoReview(last.cardId, last.reviewId);
      refreshAfterAnswer(qc);
      const day = studyDayStart(Date.now());
      const ids = retries.current?.day === day ? retries.current.ids : [];
      if (!ids.includes(last.cardId))
        keepRetries((retries.current = { day, ids: [...ids, last.cardId] }));
      if (own) {
        setUndo((u) => u.slice(0, -1));
        setAnswerCount((n) => Math.max(0, n - 1));
      }
      if (own?.counted && more && more !== "due") {
        returned.current.add(own.cardId);
        extraRef.current = { kind: more, count: extraLeft + 1 };
        setExtraLeft(extraLeft + 1);
      }
      setFirst(last.cardId);
      setTurn((t) => t + 1);
      await refresh();
      await stored.refetch();
    } catch (e) {
      setError(errorText(e, "The answer could not be taken back."));
    } finally {
      setBusy(false);
    }
  }, [undo, busy, services, refresh, stored, more, extraLeft, qc]);

  const waiting = queue.data?.waiting ?? 0;
  // To go: the cards ready now. A missed card comes back once and counts under "to retry" until
  // then, so the number moves with every first answer.
  const toGo = queue.data?.remaining ?? queue.data?.cards.length ?? 0;
  const left = toGo + waiting;
  // A swipe answers on the front too: no need to show the answer first.
  const cardRef = useRef<HTMLElement>(null);
  const swipe = useSwipe({
    enabled: !!card && !busy,
    card: cardRef,
    onLeft: (thrown) => void answer(1, thrown),
    onRight: (thrown) => void answer(3, thrown),
    onUp: (thrown) => void answer(4, thrown),
    onDown: (thrown) => void answer(2, thrown),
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
        void takeBack();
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
          reveal();
        }
        return;
      }
      // Through the swipe card, so a copy still flying lands and a rise still running ends.
      const n = Number(e.key);
      if (n >= 1 && n <= 4) {
        e.preventDefault();
        answerByKey(FLING[n as CardRating]);
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        answerByKey(FLING[3]);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [keys, card, shown, reveal, takeBack, wordSaying, play]);

  const navigate = useNavigate();
  const leave = () => void navigate({ to: home.to });
  const counts = reviewCounts({ answered: answerCount, retries: waiting, left: toGo });
  const rates = card && {
    again: { interval: card.intervals[1] },
    hard: { interval: card.intervals[2] },
    good: { interval: card.intervals[3] },
    easy: { interval: card.intervals[4] },
  };
  // No card, and none on its way.
  const ended =
    !queue.isPending &&
    !queue.isError &&
    !card &&
    !busy &&
    !(queue.isFetching && left > 0) &&
    !error;
  const empty = ended && answerCount === 0 && waiting === 0;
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
  const ways = {
    from,
    readAt: queue.dataUpdatedAt,
    onDue: (ids: number[]) => {
      dueIds.current = ids;
      setRound((r) => r + 1);
    },
    onNew: () => {
      setExtraLeft(MORE.new);
      // A second time the address stays as it is, so the round asks for the reading.
      if (more === "new") setRound((r) => r + 1);
    },
    onLearning: () => {
      setExtraLeft(MORE.learning);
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
        nextDue={queue.data?.nextDue ?? null}
        onUndo={canUndo ? () => void takeBack() : undefined}
      />
    );

  return (
    <LessonFrame
      label="Review"
      place="center"
      held={!!card && shown}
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
            counts={{ ...counts, unit: "card" }}
            quiet={speech.playing !== null}
            undo={{ onUndo: () => void takeBack(), ready: canUndo && !busy, showKey: keys }}
          />
        </>
      }
      bottom={
        card && rates ? (
          <PinnedBar>
            {error ? (
              <p className="error-text review-error" role="alert">
                {error}
              </p>
            ) : null}
            {shown ? (
              <RateButtons
                rates={rates}
                keys={keys}
                {...(lean ? { lean } : {})}
                arrivedAt={answerAt}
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
      ) : queue.isError ? (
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
      ) : busy || (queue.isFetching && left > 0) ? (
        <p className="review-end-lede" role="status">
          Checking for more cards…
        </p>
      ) : error ? (
        <ErrorNotice
          title="The review could not be saved."
          error={error}
          onRetry={() => {
            setError(null);
            void refresh();
          }}
        />
      ) : (
        <ReviewEnd {...ways} answers={answerCount} waiting={waiting} />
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
      {meta.length ? (
        <div className="review-meta">
          {meta.map((m) => (
            <span key={m}>{m}</span>
          ))}
        </div>
      ) : null}
      {card.layout === "vocab" ? (
        <>
          <div className="review-said">
            {card.spoken ? (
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
            ) : null}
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
              <p className="review-sentence" lang="nl">
                {card.sentenceHighlight ? (
                  <>
                    {card.sentence.slice(0, card.sentenceHighlight[0])}
                    <mark>{card.sentence.slice(...card.sentenceHighlight)}</mark>
                    {card.sentence.slice(card.sentenceHighlight[1])}
                  </>
                ) : (
                  card.sentence
                )}
              </p>
            </div>
          ) : null}
          {shown ? (
            <div className="review-back">
              <p className="review-gloss">{card.gloss ?? "No meaning on this card."}</p>
              {card.sentenceTranslation ? (
                <p className="review-translation">{card.sentenceTranslation}</p>
              ) : null}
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
              <span className="review-spoken" lang="nl">
                {card.spoken}
              </span>
            </div>
          ) : null}
        </>
      )}
      {audio.length ? (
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
      ) : null}
      {shown && card.ownSentence ? (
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
              {card.ownSentence.text.slice(0, card.ownSentence.highlight[0])}
              <mark>{card.ownSentence.text.slice(...card.ownSentence.highlight)}</mark>
              {card.ownSentence.text.slice(card.ownSentence.highlight[1])}
            </blockquote>
          </div>
        </figure>
      ) : null}
    </article>
  );
}
