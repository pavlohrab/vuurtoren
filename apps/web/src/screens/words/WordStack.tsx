/**
 * Your words as a stack of cards (phones and desktop): one word at a time with its article, its
 * meaning, the sentence it came from and play. Chips on top choose the words (met while
 * reading, learning, new, or a starter level); the search icon opens the list, filtered.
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
import { ArrowLeft, ArrowRight, Search, Undo2 } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  useCallback,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { clipId, wordClipText } from "@app/anki";
import { isMeaningKey, metMeaningEntry } from "@app/core";
import { Button, Count, EmptyState, MOTION, Skeleton, useNativeMode, useToast } from "@app/ui";
import { PlayButton, useSay } from "../../audio/useSay.js";
import { useServices } from "../../services/context.js";
import { FLICK_MIN, isFlick, tilt } from "../../shell/flick.js";
import { errorText } from "../../services/errors.js";
import type { AppServices, InspectorEntry } from "../../services/types.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { type StarterIndex, levelLabel, levelOf } from "./levels.js";
import { ALL_WORDS, loadStarterIndex, useCurrentLevel, useLevelProgress } from "./WordsRoom.js";
import "./wordStack.css";

/** Which words the stack holds. */
export type StackChoice = "reading" | "learning" | "new" | `level:${number}`;

/** One card of the stack. */
export interface StackCard {
  key: string;
  article?: string | undefined;
  gloss?: string | undefined;
  /** A meaning met while reading: the sentence it was met in. */
  sentence?: string | undefined;
  sentenceHighlight?: [number, number] | undefined;
}

export type StackAnswer = "known" | "learn";

/** How long (ms) an answer waits for Undo before it is saved. */
const UNDO_MS = 5000;
/** A drag this far (px) sideways is an answer, and so is a flick; less springs back. */
const DECIDES = 96;
/** The card tilts one degree for every this many px it is dragged. */
const TILT_PER = 18;
/** Cards loaded per choice. */
const STACK_SIZE = 200;

const LIVE_STATES = new Set(["unknown", "seen", "learning"]);

/**
 * The cards of a choice: words met while reading as they come, the others most common first
 * (by their starter rank; words outside the starter list after them).
 */
async function loadStack(
  services: AppServices,
  choice: StackChoice,
  index: StarterIndex | undefined,
): Promise<StackCard[]> {
  const card = (w: {
    key: string;
    article?: string | undefined;
    gloss?: string | undefined;
    sentence?: string | undefined;
    sentenceHighlight?: [number, number] | undefined;
  }) => ({
    key: w.key,
    article: w.article,
    gloss: w.gloss,
    ...(choice === "reading" && w.sentence && isMeaningKey(w.key)
      ? {
          sentence: w.sentence,
          ...(w.sentenceHighlight ? { sentenceHighlight: w.sentenceHighlight } : {}),
        }
      : {}),
  });
  if (choice === "reading") return (await services.wordsToDecide({ limit: STACK_SIZE })).map(card);
  if (choice === "learning")
    return (await services.words({ state: "learning", limit: STACK_SIZE })).map(card);
  const rank = (k: string) => index?.rank.get(k) ?? Number.MAX_SAFE_INTEGER;
  if (choice === "new") {
    const [seen, fresh] = await Promise.all([
      services.words({ state: "seen", limit: ALL_WORDS }),
      services.words({ state: "unknown", limit: ALL_WORDS }),
    ]);
    return [...seen, ...fresh]
      .sort((a, b) => rank(a.key) - rank(b.key) || a.key.localeCompare(b.key))
      .slice(0, STACK_SIZE)
      .map(card);
  }
  const level = Number(choice.slice("level:".length));
  if (!index) return [];
  const keys = [...index.rank.keys()].filter((k) => levelOf(index, k) === level);
  return (await services.words({ keys, limit: ALL_WORDS }))
    .filter((w) => LIVE_STATES.has(w.state))
    .sort((a, b) => rank(a.key) - rank(b.key))
    .slice(0, STACK_SIZE)
    .map(card);
}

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

function reducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches
  );
}

export function WordStack({
  levels,
  initialChoice,
  onOpen,
  onSearch,
}: {
  /** The starter levels to offer as chips. */
  levels: readonly number[];
  /** The set to open on (the level ring's own level); without it, as below. */
  initialChoice?: StackChoice | undefined;
  /** Show a word's details in the word sheet. */
  onOpen: (key: string) => void;
  /** Open the list to find a word. */
  onSearch: () => void;
}) {
  const services = useServices();
  const native = useNativeMode();
  const qc = useQueryClient();
  const toast = useToast();
  const deckChoice = useDeckChoice("reading");
  const { play, playing } = useSay();
  // Opens on the set asked for; else on the words met while reading, and with none yet, on the
  // learner's current level.
  const [picked, setChoice] = useState<StackChoice | null>(initialChoice ?? null);
  const current = useCurrentLevel();
  const progress = useLevelProgress();
  /** Keys answered in this visit (saved or waiting), so they leave the stack at once. */
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [pending, setPending] = useState<Pending | null>(null);
  /** Known answers saved whose level counts are not back yet: words left stays down for them. */
  const [saving, setSaving] = useState<readonly string[]>([]);
  const pendingRef = useRef<Pending | null>(null);
  const entries = useRef(new Map<string, InspectorEntry>());

  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  });
  const reading = useQuery({
    queryKey: ["words", "stack", "reading", "none"],
    queryFn: () => loadStack(services, "reading", undefined),
    enabled: picked === null,
  });
  const [opened, setOpened] = useState<StackChoice | null>(null);
  if (picked === null && opened === null && reading.data) {
    if (reading.data.length > 0) setOpened("reading");
    else if (current) setOpened(`level:${current.level}`);
    else if (levels.length === 0) setOpened("reading");
  }
  const choice: StackChoice = picked ?? opened ?? "reading";
  const stack = useQuery({
    queryKey: ["words", "stack", choice, index.data ? "index" : "none"],
    queryFn: () => loadStack(services, choice, index.data),
    enabled: (picked !== null || opened !== null) && (!choice.startsWith("level:") || !!index.data),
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

  /** The top card came after an answer, so it comes in; the first card of a set is just there. */
  const [enter, setEnter] = useState(false);

  const deck = deckChoice.chosen;
  const commit = useCallback(
    (p: Pending) => {
      clearTimeout(p.timer);
      if (pendingRef.current === p) {
        pendingRef.current = null;
        setPending(null);
      }
      if (p.answer === "known") setSaving((s) => [...s, p.key]);
      void (async () => {
        try {
          const e = entries.current.get(p.key) ?? (await services.inspectWord(p.key));
          await saveAnswer(services, e, p.answer, deck);
          void qc.invalidateQueries({ queryKey: ["inspect-word", p.key] });
          await Promise.all(WORD_VIEWS.map((k) => qc.invalidateQueries({ queryKey: [k] })));
        } catch (err) {
          // Back on the list as it was: just there, as after an undo.
          setEnter(false);
          setAnswered((a) => a.filter((k) => k !== p.key));
          toast(
            p.answer === "known"
              ? "Could not mark the word as known"
              : "Could not keep the word for learning",
            errorText(err),
          );
        } finally {
          setSaving((s) => s.filter((k) => k !== p.key));
        }
      })();
    },
    [services, deck, qc, toast],
  );

  const answer = useCallback(
    (key: string, a: StackAnswer) => {
      // The answer before this one is saved now.
      if (pendingRef.current) commit(pendingRef.current);
      setEnter(true);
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
    setEnter(false);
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

  // The card follows the finger (with a little rotation) and springs away or back. The drag
  // writes the card's transform itself: no render per move, and no variables that every child
  // would have to work out again.
  const cardRef = useRef<HTMLDivElement>(null);
  const drag = useRef<{
    x: number;
    y: number;
    id: number;
    dx: number;
    moved: boolean;
    trail: { x: number; y: number; t: number }[];
  } | null>(null);
  // A tap opens the word on its click, not on the finger lifting: opened earlier, the card
  // re-renders under the finger, the click goes to the page and the sheet takes it for a tap
  // outside, closing at once.
  const tapped = useRef(false);
  const [leaving, setLeaving] = useState<StackAnswer | null>(null);
  /** The card in flight: its answer is given when it lands. */
  const flight = useRef<{ key: string; answer: StackAnswer; timer: number } | null>(null);
  const place = (dx: number) => {
    const el = cardRef.current;
    if (!el) return;
    el.style.transform = dx ? `translateX(${dx}px) rotate(${tilt(dx, TILT_PER)})` : "";
    el.dataset["lean"] = dx > 24 ? "known" : dx < -24 ? "learn" : "";
  };
  /** The card in flight lands now and gives its answer. */
  const land = () => {
    const f = flight.current;
    if (!f) return;
    flight.current = null;
    window.clearTimeout(f.timer);
    setLeaving(null);
    place(0);
    answer(f.key, f.answer);
  };
  /**
   * Answer the top card: a key at once, a swipe or a button by throwing the card off from where
   * it is. A second answer while one card flies lands that card now, and is not taken for the
   * next card, which has not been seen yet.
   */
  const fling = (a: StackAnswer, fly = true) => {
    if (flight.current) {
      land();
      return;
    }
    if (!top) return;
    const el = cardRef.current;
    if (!fly || !el || reducedMotion()) {
      place(0);
      answer(top.key, a);
      return;
    }
    // The flight's transition comes with `data-leaving`, set here with the transform so the
    // two change together, from where the finger let go.
    el.dataset["leaving"] = a;
    el.style.transform =
      a === "known" ? "translateX(120vw) rotate(18deg)" : "translateX(-120vw) rotate(-18deg)";
    setLeaving(a);
    flight.current = { key: top.key, answer: a, timer: window.setTimeout(land, MOTION.base) };
  };
  // Leaving the page while a card flies saves its answer, as it saves a waiting one.
  const saveFlight = useEffectEvent(() => {
    const f = flight.current;
    if (!f) return;
    flight.current = null;
    window.clearTimeout(f.timer);
    commit({ key: f.key, answer: f.answer });
  });
  useEffect(() => () => saveFlight(), []);

  const onPointerDown = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (e.button !== 0 || leaving) return;
    tapped.current = false;
    if ((e.target as Element).closest("button")) return;
    drag.current = {
      x: e.clientX,
      y: e.clientY,
      id: e.pointerId,
      dx: 0,
      moved: false,
      trail: [{ x: e.clientX, y: e.clientY, t: e.timeStamp }],
    };
    cardRef.current?.setAttribute("data-dragging", "");
  };
  const onPointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    d.dx = e.clientX - d.x;
    d.trail = [...d.trail.slice(-1), { x: e.clientX, y: e.clientY, t: e.timeStamp }];
    if (!d.moved && Math.abs(d.dx) > 6 && Math.abs(d.dx) > Math.abs(e.clientY - d.y)) {
      d.moved = true;
      e.currentTarget.setPointerCapture?.(e.pointerId);
    }
    if (d.moved) place(d.dx);
  };
  const onPointerUp = (e: ReactPointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d || e.pointerId !== d.id) return;
    drag.current = null;
    cardRef.current?.removeAttribute("data-dragging");
    if (!d.moved) {
      tapped.current = e.type === "pointerup";
      return;
    }
    // Far enough, or a quick flick a shorter way (Review's numbers): a flick sideways, the way
    // the card leans. A quick pull back toward the middle or a throw mostly down is no answer.
    const f = e.type === "pointerup" ? isFlick(d.trail, e.timeStamp) : null;
    const sideways = !!f?.fast && Math.abs(f.vx) > Math.abs(f.vy);
    if (d.dx >= DECIDES || (sideways && d.dx >= FLICK_MIN && f.vx > 0)) fling("known");
    else if (d.dx <= -DECIDES || (sideways && d.dx <= -FLICK_MIN && f.vx < 0)) fling("learn");
    else place(0);
  };

  const onClick = () => {
    if (!tapped.current || !top) return;
    tapped.current = false;
    onOpen(top.key);
  };

  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (!top || e.altKey || e.ctrlKey || e.metaKey) return;
    if (e.key === "ArrowRight") {
      e.preventDefault();
      fling("known", false);
    } else if (e.key === "ArrowLeft") {
      e.preventDefault();
      fling("learn", false);
    } else if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen(top.key);
    }
  };

  const chips: { id: StackChoice; label: string }[] = [
    { id: "reading", label: "Met while reading" },
    { id: "learning", label: "Learning" },
    { id: "new", label: "New" },
    ...levels.map((l) => ({ id: `level:${l}` as StackChoice, label: levelLabel(index.data, l) })),
  ];
  // Words left in a level: the slice's size less its known words, as in the strip on top
  // ("69 of 500 known"), so the two add up; with Anki the stack holds fewer.
  const stackLevel = choice.startsWith("level:") ? Number(choice.slice("level:".length)) : null;
  const inLevel = progress.data?.find((p) => p.level === stackLevel);
  const leftCount = inLevel
    ? Math.max(
        0,
        inLevel.size - inLevel.known - saving.length - (pending?.answer === "known" ? 1 : 0),
      )
    : null;
  // The number rolls down as words go, and up again on Undo. A saved answer counts until the
  // level's counts come back with it, so the number does not roll up and down again.
  const left =
    stackLevel !== null && leftCount !== null ? (
      <Count
        value={leftCount}
        suffix={` ${leftCount === 1 ? "word" : "words"} left in ${levelLabel(index.data, stackLevel)}`}
      />
    ) : null;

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
              }}
            >
              {c.label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="sm" icon aria-label="Find a word" onClick={onSearch}>
          <Search size={18} aria-hidden />
        </Button>
      </div>

      {stack.isPending ? (
        <Skeleton className="word-stack-skeleton" />
      ) : stack.isError ? (
        <p role="alert" className="error-text">
          The words could not be loaded. {errorText(stack.error)}
        </p>
      ) : !top ? (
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
            {next ? <div className="word-stack-card word-stack-card--under" aria-hidden /> : null}
            <div
              key={top.key}
              ref={cardRef}
              className="word-stack-card"
              data-leaving={leaving ?? undefined}
              data-enter={enter ? "" : undefined}
              role="group"
              aria-roledescription="word card"
              aria-label={`${article ? `${article} ` : ""}${lemma}. Swipe right or press the right arrow for I know it, left for Keep learning, Enter for details.`}
              tabIndex={0}
              onKeyDown={onKeyDown}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={onPointerUp}
              onClick={onClick}
            >
              <span className="word-stack-stamp word-stack-stamp--known" aria-hidden>
                I know it
              </span>
              <span className="word-stack-stamp word-stack-stamp--learn" aria-hidden>
                Keep learning
              </span>
              <div className="word-stack-head">
                <h2 className="word-stack-word" lang="nl">
                  {article ? <span className="word-stack-article">{article} </span> : null}
                  {lemma}
                </h2>
                <PlayButton
                  label={`Play “${lemma}”`}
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
                <p className="word-stack-hint">{`Not in ${native ? "your words" : "Anki"} yet`}</p>
              )}
            </div>
          </div>
          <div className="word-stack-actions">
            {/* Each button carries the arrow of its swipe, on the side the card goes. */}
            <Button onClick={() => fling("learn")}>
              <ArrowLeft size={16} className="swipe-arrow" aria-hidden /> Keep learning
            </Button>
            <Button variant="primary" onClick={() => fling("known")}>
              I know it <ArrowRight size={16} className="swipe-arrow" aria-hidden />
            </Button>
          </div>
          <p className="word-stack-count" aria-live="polite">
            {left
              ? left
              : cards.length === 1
                ? "The last word here"
                : `${cards.length} words to go`}
          </p>
        </>
      )}

      {pending ? (
        <div className="word-stack-undo" role="status">
          <span>
            {pending.answer === "known" ? "Marked as known" : "Kept for learning"}:{" "}
            <span lang="nl">{pending.key}</span>
          </span>
          <Button variant="ghost" size="sm" onClick={undo}>
            <Undo2 size={14} aria-hidden /> Undo
          </Button>
        </div>
      ) : null}
    </section>
  );
}
