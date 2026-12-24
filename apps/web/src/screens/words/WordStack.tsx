/**
 * Your words as a stack of cards (phones and desktop): one word at a time with its article, its
 * meaning, the sentence it came from and play. Chips on top choose the words (the learner's
 * level, met while reading, learning, new, or a band of 500). The page around it is SortWords.
 *
 * Swipe right (or →, or the button) is **I know it**: the word's card gets the same known
 * schedule as the word sheet's I know it (`services.markKnown`, an Anki-compatible mature review
 * state). Swipe left (or ←) is **Keep learning**: a new card goes to the front of the new queue
 * (`services.learnNext`, Learn next); a word without a card is added to your words first; a
 * word already being learned just goes by. A tap opens the word sheet with everything else.
 *
 * Each answer waits a few seconds before it is saved, with a small Undo toast; the next
 * answer, leaving the page or hiding the app saves it at once. Nothing new is stored on a
 * card, so .apkg export is unchanged.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowRight, Undo2 } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { clipId, starterBand, wordClipText } from "@app/anki";
import { metMeaningEntry, splitMeaningKey } from "@app/core";
import {
  Button,
  Count,
  type Direction,
  EmptyState,
  isDrag,
  MOTION,
  Skeleton,
  useArmed,
  useNativeMode,
  useSwipeCard,
  useToast,
} from "@app/ui";
import { PlayButton, useSay } from "../../audio/useSay.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { AppServices, InspectorEntry } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { bandName, levelOf } from "./levels.js";
import { type Pile, loadPile } from "./wordPiles.js";
import { ALL_WORDS, loadStarterIndex, useCurrentLevel } from "./WordsRoom.js";
import "./wordStack.css";

export type StackAnswer = "known" | "learn";

/** How long (ms) an answer waits for Undo before it is saved. */
const UNDO_MS = 5000;
/**
 * The whole pile at once, as its number on Words is counted: the count is then the cards that
 * come, and no page of them can leave a gap or show a word again.
 */
const WHOLE = { from: 0, size: ALL_WORDS };

/**
 * Save one answer with the word sheet's own actions: I know it is `markKnown`; Keep learning is
 * Learn next for a new or suspended card, adds a word without a card first, and leaves a word
 * already being learned as it is.
 */
export async function saveAnswer(
  services: AppServices,
  entry: InspectorEntry,
  answer: StackAnswer,
  deck: string | undefined,
): Promise<void> {
  const opts = deck ? { deck } : undefined;
  if (answer === "known") {
    await services.markKnown(entry, opts);
    return;
  }
  const status = entry.anki.status;
  if (status === "absent") {
    await services.addToAnki(entry, opts);
    await services.learnNext(await services.inspectWord(entry.key));
  } else if (status === "new" || status === "suspended") {
    await services.learnNext(entry);
  }
}

/** Cached views that show word states; refreshed after a saved answer. */
const WORD_VIEWS = ["words", "learner", "home", "textWords", "texts", "practice", "review"];

interface Pending {
  key: string;
  answer: StackAnswer;
  /** Undefined for an answer saved at once. */
  timer?: ReturnType<typeof setTimeout> | undefined;
}

export function WordStack({
  initialChoice,
  onChoose,
  onOpen,
}: {
  /** The set to open on; without it, as below. */
  initialChoice?: Pile | undefined;
  /** A chip was taken: the address follows. */
  onChoose: (pile: Pile) => void;
  /** Show a word's details in the word sheet. */
  onOpen: (key: string) => void;
}) {
  const services = useServices();
  const native = useNativeMode();
  const qc = useQueryClient();
  const toast = useToast();
  const deckChoice = useDeckChoice("reading");
  const { play, playing } = useSay();
  // Opens on the set asked for; else on the words to sort that Words counts. With words in Anki
  // there is no such set: the words met while reading, and with none yet, the current band.
  const [picked, setChoice] = useState<Pile | null>(initialChoice ?? null);
  const current = useCurrentLevel();
  const goal = useQuery({ queryKey: ["words", "goal"], queryFn: () => services.wordsGoal() });
  const stop = goal.data?.stop;
  /** Keys answered in this visit (saved or waiting), so they leave the stack at once. */
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  const pendingRef = useRef<Pending | null>(null);
  const entries = useRef(new Map<string, InspectorEntry>());

  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  });
  const noGoal = goal.isSuccess && goal.data === null;
  const reading = useQuery({
    queryKey: ["words", "stack", "reading"],
    queryFn: () => loadPile(services, "reading", WHOLE),
    enabled: picked === null && noGoal,
  });
  const [opened, setOpened] = useState<Pile | null>(null);
  if (picked === null && opened === null) {
    if (stop) setOpened(`stop:${stop}`);
    else if (noGoal && reading.data) {
      if (reading.data.length > 0) setOpened("reading");
      else if (current) setOpened(`level:${current.level}`);
      else if (index.data?.levels.length === 0) setOpened("reading");
    }
  }
  const choice: Pile = picked ?? opened ?? "reading";
  const stack = useQuery({
    queryKey: ["words", "stack", choice],
    queryFn: () => loadPile(services, choice, WHOLE),
    enabled: picked !== null || opened !== null,
  });
  const cards = (stack.data ?? []).filter((c) => !answered.includes(c.key));
  const top = cards[0] ?? null;
  const next = cards[1] ?? null;
  const entry = useQuery({
    queryKey: ["inspect-word", top?.key ?? null],
    queryFn: () => services.inspectWord(top!.key),
    enabled: top !== null,
  });
  // A meaning met while reading is its own card, with the sentence it was met in.
  const loaded =
    top && entry.data
      ? top.sentence && top.gloss
        ? metMeaningEntry(entry.data, top.gloss, top.sentence, top.sentenceHighlight)
        : entry.data
      : null;
  useEffect(() => {
    if (top && loaded) entries.current.set(top.key, loaded);
  }, [top, loaded]);
  // The card under the top one is ready before it shows.
  useEffect(() => {
    if (next)
      void qc.prefetchQuery({
        queryKey: ["inspect-word", next.key],
        queryFn: () => services.inspectWord(next.key),
      });
  }, [next, qc, services]);

  /**
   * The top card rises into place (`data-enter`): it came after a swipe or a button. After a key,
   * an undo, or as the first card of a set it is just there. The hook draws the rise; only the
   * tests read the attribute.
   */
  const [enter, setEnter] = useState(false);

  const deck = deckChoice.chosen;
  const commit = useCallback(
    (p: Pending) => {
      clearTimeout(p.timer);
      if (pendingRef.current === p) {
        pendingRef.current = null;
        setPending(null);
      }
      void (async () => {
        try {
          const e = entries.current.get(p.key) ?? (await services.inspectWord(p.key));
          await saveAnswer(services, e, p.answer, deck);
          void qc.invalidateQueries({ queryKey: ["inspect-word", p.key] });
          for (const k of WORD_VIEWS) void qc.invalidateQueries({ queryKey: [k] });
        } catch (err) {
          // Back on the list as it was: just there, as after an undo.
          setAnswered((a) => a.filter((k) => k !== p.key));
          toast(
            p.answer === "known"
              ? "Could not mark the word as known"
              : "Could not keep the word for learning",
            errorText(err),
          );
        }
      })();
    },
    [services, deck, qc, toast],
  );

  const answer = useCallback(
    (key: string, a: StackAnswer) => {
      // The answer before this one is saved now.
      if (pendingRef.current) commit(pendingRef.current);
      setAnswered((list) => [...list, key]);
      const p: Pending = { key, answer: a, timer: setTimeout(() => commit(p), UNDO_MS) };
      pendingRef.current = p;
      setPending(p);
    },
    [commit],
  );

  const undo = () => {
    const p = pendingRef.current;
    if (!p) return;
    clearTimeout(p.timer);
    pendingRef.current = null;
    setPending(null);
    setAnswered((list) => list.filter((k) => k !== p.key));
  };

  // Leaving the page or hiding the app saves the waiting answer.
  useEffect(() => {
    const flush = () => {
      if (document.visibilityState === "hidden" && pendingRef.current) commit(pendingRef.current);
    };
    document.addEventListener("visibilitychange", flush);
    return () => {
      document.removeEventListener("visibilitychange", flush);
      if (pendingRef.current) commit(pendingRef.current);
    };
  }, [commit]);

  // The card follows the finger on the shared swipe card (`useSwipeCard`, sideways): past 90 px,
  // or a quick flick a shorter way, it answers at once and a copy of it flies off, so the card is
  // ready for the next word. A short drag springs back. The hook writes the card's transform and
  // its label's lean itself, so a drag does not render the stack on every move.
  const cardRef = useRef<HTMLDivElement>(null);
  /** The next card rises: the answer came by a swipe or a button. */
  const riseNext = useRef(false);
  const swipe = useSwipeCard({
    card: cardRef,
    axes: "x",
    enabled: top !== null,
    // The copy is cloned from the card as it is: it does not rise again where it flies.
    copyStrip: ["data-enter"],
    onDecide(dir, via) {
      if (!top) return;
      riseNext.current = via !== "key";
      answer(top.key, dir === "right" ? "known" : "learn");
    },
    // A drag that was captured but ended near where it started is still a tap: the card's own
    // click does not come once the pointer was captured, so the word opens here.
    onTap: (target) => {
      if (!top || (target instanceof Element && target.closest("button"))) return;
      onOpen(top.key);
    },
  });
  /** When the top card arrived (a `performance.now()` time), for the sort buttons' arming rule. */
  const [arrivedAt, setArrivedAt] = useState(0);
  const armed = useArmed(arrivedAt);
  // After a swipe or a button the next card rises into place, and is marked while it does; its
  // buttons wait for it. The card is the same element for every word, so it starts at its top.
  const rise = useEffectEvent(() => swipe.rise());
  const settle = useEffectEvent(() => swipe.settle());
  const topKey = top?.key ?? null;
  useLayoutEffect(() => {
    // An answer to the last card leaves nothing to rise; a card that comes back later is there.
    const rising = riseNext.current;
    riseNext.current = false;
    if (!topKey) return;
    if (cardRef.current) cardRef.current.scrollTop = 0;
    setEnter(rising);
    setArrivedAt(performance.now() + (rising ? MOTION.base : 0));
    // A card that comes back (an undo, a failed save) does not go on with the last card's rise.
    if (!rising) {
      settle();
      return;
    }
    rise();
    const t = window.setTimeout(() => setEnter(false), MOTION.base);
    return () => window.clearTimeout(t);
  }, [topKey]);

  // A tap opens the word on its click, not on the finger lifting: opened earlier, the card
  // re-renders under the finger, the click goes to the page and the sheet takes it for a tap
  // outside, closing at once. A press that became a drag opens nothing here (`onTap` above
  // takes a captured one that stayed near its start). A press on a button (play) is the
  // button's own, and starts no swipe.
  const tap = useRef(false);
  const pressAt = useRef<{ x: number; y: number; type: string } | null>(null);
  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    tap.current = false;
    pressAt.current = null;
    if (e.button !== 0 || (e.target as Element).closest("button")) return;
    tap.current = true;
    pressAt.current = { x: e.clientX, y: e.clientY, type: e.pointerType };
    swipe.handlers.onPointerDown(e);
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const p = pressAt.current;
    if (p && isDrag(e.clientX - p.x, e.clientY - p.y, p.type)) tap.current = false;
    swipe.handlers.onPointerMove(e);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    pressAt.current = null;
    swipe.handlers.onPointerUp(e);
  };

  const onClick = () => {
    if (!tap.current || !top) return;
    tap.current = false;
    onOpen(top.key);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!top || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      swipe.decide("right", "key");
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      swipe.decide("left", "key");
    } else if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen(top.key);
    }
  };
  /** A sort button: it throws a copy of the card in 200 ms, once the card has arrived. */
  const button = (dir: Direction) => ({
    onPointerDownCapture: armed.onPointerDownCapture,
    onClick: () => {
      if (armed.take()) swipe.decide(dir, "button");
    },
  });

  const own = choice.startsWith("stop:") ? choice.slice("stop:".length) : stop;
  const chips: { id: Pile; label: string }[] = [
    ...(own ? [{ id: `stop:${own}` as Pile, label: own }] : []),
    { id: "reading", label: "Met while reading" },
    { id: "learning", label: "Learning" },
    { id: "new", label: "New" },
    ...(index.data?.levels ?? []).map((l) => ({
      id: `level:${l.level}` as Pile,
      label: bandName(index.data, l.level),
    })),
  ];

  // The chosen chip in view: a level chip sits past the phone's right edge.
  const chipsRef = useRef<HTMLDivElement>(null);
  const chipCount = chips.length;
  useEffect(() => {
    const row = chipsRef.current;
    const chip = row?.querySelector<HTMLElement>('[aria-checked="true"]');
    if (!row || !chip) return;
    const r = row.getBoundingClientRect();
    const c = chip.getBoundingClientRect();
    if (c.left >= r.left && c.right <= r.right) return;
    row.scrollLeft += c.left - r.left - (r.width - c.width) / 2;
  }, [choice, chipCount]);
  const e = loaded;
  const [from, to] = e?.sentenceHighlight ?? [0, 0];
  const lemma = e?.lemma ?? top?.key ?? "";
  const article = e?.article ?? top?.article;
  const meaning = e?.glosses[0] ?? e?.sentenceGloss ?? top?.gloss;
  const hasCard = e ? e.anki.status !== "absent" : false;
  const level = index.data && top ? levelOf(index.data, splitMeaningKey(top.key).lemma) : null;
  // The end of new words to sort; the other sets are only empty.
  const done = stack.isSuccess && !top && /^(stop|level):/.test(choice);

  return (
    <section className="word-stack" aria-label="Your words, one at a time">
      <div className="word-stack-top">
        <div ref={chipsRef} className="word-stack-chips" role="radiogroup" aria-label="Which words">
          {chips.map((c) => (
            <button
              key={c.id}
              type="button"
              role="radio"
              aria-checked={choice === c.id}
              className="word-stack-chip"
              onClick={() => {
                setEnter(false);
                setChoice(c.id);
                onChoose(c.id);
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
      </div>

      {stack.isPending && !goal.isError ? (
        <div className="word-stack-wait">
          <Skeleton className="word-stack-skeleton" />
        </div>
      ) : stack.isError || goal.isError ? (
        <ErrorNotice
          title="The words could not be loaded."
          error={stack.error ?? goal.error}
          onRetry={() => void (goal.isError ? goal.refetch() : stack.refetch())}
        />
      ) : !top && !done ? (
        <EmptyState
          title="No words here"
          description={
            choice === "reading"
              ? "New words from your reading wait here. Read a text, or choose another set above."
              : "Choose another set above, or find a word in the list."
          }
        />
      ) : (
        <>
          <div className="word-stack-deck">
            {done ? (
              <p className="word-stack-done" role="status">
                All new words are sorted.
              </p>
            ) : null}
            {next ? <div className="word-stack-card word-stack-card--under" aria-hidden /> : null}
            {top ? (
              <div
                ref={cardRef}
                className="word-stack-card"
                data-enter={enter ? "" : undefined}
                role="group"
                aria-roledescription="word card"
                aria-label={`${article ? `${article} ` : ""}${lemma}. Swipe right or press the right arrow for I know it, left for Keep learning, Enter for details.`}
                tabIndex={0}
                onKeyDown={onKeyDown}
                onPointerDown={onPointerDown}
                onPointerMove={onPointerMove}
                onPointerUp={onPointerUp}
                onPointerCancel={swipe.handlers.onPointerCancel}
                onLostPointerCapture={swipe.handlers.onLostPointerCapture}
                onClick={onClick}
              >
                <span className="word-stack-stamp word-stack-stamp--known" aria-hidden>
                  I know it
                </span>
                <span className="word-stack-stamp word-stack-stamp--learn" aria-hidden>
                  Keep learning
                </span>
                {level === null ? null : <span className="k-chip">{starterBand(level)}</span>}
                <div className="word-stack-head">
                  <PlayButton
                    word={wordClipText(lemma, article ?? undefined)}
                    playing={playing === `stack:${top.key}`}
                    autoPlay={`stack:${top.key}`}
                    check={{
                      key: `word:${lemma}:${article ?? ""}`,
                      what: async () => ({
                        clip: await clipId("word", wordClipText(lemma, article ?? undefined)),
                        text: lemma,
                      }),
                    }}
                    onPlay={() =>
                      void (async () =>
                        play(`stack:${top.key}`, {
                          clip: await clipId("word", wordClipText(lemma, article ?? undefined)),
                          text: lemma,
                        }))()
                    }
                  />
                  <h2 className="word-stack-word" lang="nl">
                    {article ? <span className="word-stack-article">{article} </span> : null}
                    {lemma}
                  </h2>
                </div>
                <p className="word-stack-meaning">{meaning ?? (e ? "No meaning yet" : "")}</p>
                {e?.sentence ? (
                  <p className="word-stack-sentence" lang="nl">
                    {e.sentence.slice(0, from)}
                    <mark>{e.sentence.slice(from, to)}</mark>
                    {e.sentence.slice(to)}
                  </p>
                ) : null}
                {hasCard ? null : (
                  <p className="word-stack-hint">{`Not in ${native ? "your words" : "Anki"}`}</p>
                )}
              </div>
            ) : null}
          </div>
          <div className="word-stack-actions">
            {/* Each button carries the arrow of its swipe, on the side the card goes. */}
            <Button size="lg" {...button("left")} aria-disabled={done || undefined}>
              <ArrowLeft size={16} className="swipe-arrow" aria-hidden /> Keep learning
            </Button>
            <Button size="lg" {...button("right")} aria-disabled={done || undefined}>
              I know it <ArrowRight size={16} className="swipe-arrow" aria-hidden />
            </Button>
          </div>
        </>
      )}

      {stack.isSuccess && (top || done || pending) ? (
        <div className="word-stack-foot">
          {/* It keeps its place with nothing to take back, so the count does not move. */}
          <button
            type="button"
            className="k-link word-stack-undo"
            data-idle={!pending && !done ? "" : undefined}
            disabled={!pending}
            onClick={undo}
          >
            <Undo2 size={14} aria-hidden /> Undo
          </button>
          <p className="word-stack-count" aria-live="polite">
            <Count
              value={cards.length}
              suffix={cards.length === 1 ? " word to go" : " words to go"}
            />
          </p>
        </div>
      ) : null}
      {pending ? (
        <p className="sr-only" role="status">
          {pending.answer === "known" ? "Marked as known" : "Kept for learning"}:{" "}
          <span lang="nl">{pending.key}</span>
        </p>
      ) : null}
    </section>
  );
}
