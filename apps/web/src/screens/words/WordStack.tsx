/**
 * Your words as a stack of cards (phones and desktop): one word at a time with its article, its
 * meaning, the sentence it came from and play. Chips on top choose the words (the learner's
 * level, met while reading, learning, new, or a band of 500). The page around it is SortWords. On a
 * computer the word stands on the page's sheet, with the last answers under it.
 *
 * Swipe right (or →, or the button) is **I know it**: the word's card gets the same known
 * schedule as the word sheet's I know it (`services.markKnown`, an Anki-compatible mature review
 * state). Swipe left (or ←) is **Keep learning** (on a computer **Learn it**, but for the set
 * Learning): a new card goes to the front of the new queue
 * (`services.learnNext`, Learn next); a word without a card is added to your words first; a
 * word already being learned just goes by. A tap opens the word sheet with everything else.
 *
 * Each answer waits a few seconds before it is saved; the next answer, leaving the page or
 * hiding the app saves it at once. Undo takes back one answer after another, to the first of the
 * visit (sortAnswers.ts); with words in Anki only one that is not saved yet. Nothing new is stored
 * on a card, so .apkg export is unchanged.
 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowLeft, ArrowLeftRight, ArrowRight, Undo2 } from "lucide-react";
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type CSSProperties,
  useCallback,
  useContext,
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { clipId, starterBand, wordClipText } from "@app/anki";
import { metMeaningEntry, splitMeaningKey } from "@app/core";
import {
  Button,
  ComputerFrameContext,
  Count,
  type Direction,
  EmptyState,
  isDrag,
  Lit,
  MOTION,
  type PageHeadProps,
  PageSheet,
  Skeleton,
  useArmed,
  useNativeMode,
  useSwipeCard,
  useToast,
  WORD_STATE_LABEL,
  WordStateChip,
} from "@app/ui";
import { PlayButton, useSay } from "../../audio/useSay.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { InspectorEntry } from "../../services/types.js";
import { loadStarterWords } from "../../services/starterWords.js";
import { hasMouse } from "../../shell/isComputer.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { useDeckChoice } from "../useDeckChoice.js";
import { isField, OVER } from "./useCardBeside.js";
import { BarMenu } from "./BarMenu.js";
import { WordLevels } from "./WordLevels.js";
import { bandName, currentLevel, levelOf } from "./levels.js";
import {
  type SavedAnswer,
  type StackAnswer,
  saveAnswer,
  sortLine,
  takeBack,
} from "./sortAnswers.js";
import { listedIn } from "./useFieldCard.js";
import { type Pile, type StackCard, loadPile } from "./wordPiles.js";
import { ALL_WORDS, loadStarterIndex, useLevelProgress } from "./levelData.js";
import "./wordStack.css";
import "./sortDesk.css";

export { saveAnswer };

/** How long (ms) an answer waits for Undo before it is saved. */
const UNDO_MS = 5000;
/** On a computer: how many of the last answers stand under the sheet. */
const LAST = 10;
/**
 * The whole pile at once, as its number on Words is counted: the count is then the cards that
 * come, and no page of them can leave a gap or show a word again.
 */
const WHOLE = { from: 0, size: ALL_WORDS };

/** Cached views that show word states; refreshed after a saved answer. */
const WORD_VIEWS = ["words", "learner", "home", "textWords", "texts", "practice", "review"];

/** An answer of this visit. */
interface Given {
  card: StackCard;
  pile: Pile;
  answer: StackAnswer;
  /** The answer that is saved. Until a change of it is saved too, `answer` is another one. */
  stored?: StackAnswer;
  deck: string | undefined;
  /** Its place in the visit. */
  at: number;
  /** The word as its card showed it before the answer; missing when the answer came sooner. */
  before?: InspectorEntry | undefined;
  timer?: ReturnType<typeof setTimeout>;
  /** Being saved, or saved. */
  sent?: true;
  saved?: SavedAnswer | undefined;
}

/** A card that came back, on top of its pile. */
interface Back {
  card: StackCard;
  pile: Pile;
  /** The write that brought it: a pile read before that may miss it. */
  write: number;
}

/** Counts what was written, for the piles kept in the cache too, so it is not of one visit. */
let writes = 0;

/** A meaning met while reading is its own card, with the sentence it was met in. */
const entryOf = (card: StackCard, word: InspectorEntry): InspectorEntry =>
  card.sentence && card.gloss
    ? metMeaningEntry(word, card.gloss, card.sentence, card.sentenceHighlight)
    : word;

export function WordStack({
  head: headOf,
  initialChoice,
  ownLevel = false,
  onChoose,
  onOpen,
}: {
  /** The head of the page. Its line names the answer to the left. */
  head: (left: string) => PageHeadProps;
  /** The set to open on; without it, as below. */
  initialChoice?: Pile | undefined;
  /** Without a set to open on: the band that the learner is working on. */
  ownLevel?: boolean;
  /** A chip was taken: the address follows. */
  onChoose: (pile: Pile) => void;
  /** Show a word's details in the word sheet. */
  onOpen: (key: string) => void;
}) {
  const services = useServices();
  const native = useNativeMode();
  const desk = useContext(ComputerFrameContext);
  const qc = useQueryClient();
  const toast = useToast();
  const deckChoice = useDeckChoice("reading");
  const { play, playing } = useSay();
  // Opens on the set asked for; else on the words to sort that Words counts. With words in Anki
  // there is no such set: the words met while reading, and with none yet, the current band.
  const [picked, setChoice] = useState<Pile | null>(initialChoice ?? null);
  const levels = useLevelProgress();
  const current = levels.data ? currentLevel(levels.data) : null;
  const goal = useQuery({ queryKey: ["words", "goal"], queryFn: () => services.wordsGoal() });
  const stop = goal.data?.stop;
  /** Keys answered in this visit (saved or waiting), so they leave the stack at once. */
  const [answered, setAnswered] = useState<readonly string[]>([]);
  const [back, setBack] = useState<readonly Back[]>([]);
  /** The answers of this visit that Undo can still take back, the last one at the end. */
  const [given, showGiven] = useState<readonly Given[]>([]);
  const givenRef = useRef(given);
  const setGiven = useCallback((list: readonly Given[]) => {
    givenRef.current = list;
    showGiven([...list]);
  }, []);
  /** The saved answer that was changed last (its `at`), said until another press. */
  const [changed, setChanged] = useState<number | null>(null);
  /** The word that Undo brought back, said until the next answer. */
  const [returned, setReturned] = useState<string | null>(null);
  /** Undos of saved answers that are not done yet. */
  const [undoing, setUndoing] = useState(0);

  const index = useQuery({
    queryKey: ["starter-index"],
    queryFn: loadStarterIndex,
    staleTime: Infinity,
  });
  const noGoal = goal.isSuccess && goal.data === null;
  const readPile = async (pile: Pile) => {
    const after = writes;
    return { cards: await loadPile(services, pile, WHOLE), after };
  };
  const reading = useQuery({
    queryKey: ["words", "stack", "reading"],
    queryFn: () => readPile("reading"),
    enabled: picked === null && noGoal,
  });
  const [opened, setOpened] = useState<Pile | null>(null);
  if (picked === null && opened === null) {
    if (ownLevel && current) setOpened(`level:${current.level}`);
    else if (ownLevel && levels.isPending && !levels.isError) {
      // The levels are still read.
    } else if (stop) setOpened(`stop:${stop}`);
    else if (noGoal && reading.data) {
      if (reading.data.cards.length > 0) setOpened("reading");
      else if (current) setOpened(`level:${current.level}`);
      else if (index.data?.levels.length === 0) setOpened("reading");
    }
  }
  const choice: Pile = picked ?? opened ?? "reading";
  /** The answer to the left. A computer names it by the set; a phone has one name for all sets. */
  const left = desk && choice !== "learning" ? "Learn it" : "Keep learning";
  const head = headOf(left);
  const stack = useQuery({
    queryKey: ["words", "stack", choice],
    queryFn: () => readPile(choice),
    enabled: picked !== null || opened !== null,
  });
  const pile = (stack.data?.cards ?? []).filter((c) => !answered.includes(c.key));
  const onTop = back.flatMap((b) => {
    if (b.pile !== choice || answered.includes(b.card.key)) return [];
    const now = pile.find((c) => c.key === b.card.key);
    if (now) return [now];
    // A pile read since without it: the word was changed somewhere else.
    return stack.data && stack.data.after < b.write ? [b.card] : [];
  });
  const cards = [...onTop, ...pile.filter((c) => !onTop.some((b) => b.key === c.key))];
  const top = cards[0] ?? null;
  const next = cards[1] ?? null;
  const entry = useQuery({
    queryKey: ["inspect-word", top?.key ?? null],
    queryFn: () => services.inspectWord(top!.key),
    enabled: top !== null,
  });
  // On a computer a word without a sentence shows the one of the starter list.
  const starter = useQuery({
    queryKey: ["starter-words"],
    queryFn: loadStarterWords,
    staleTime: Infinity,
    gcTime: Infinity,
    enabled: desk,
  }).data;
  const read = useMemo(
    () => entry.data && (desk && starter ? listedIn(starter, entry.data) : entry.data),
    [desk, starter, entry.data],
  );
  const loaded = top && read ? entryOf(top, read) : null;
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

  const cardRef = useRef<HTMLDivElement>(null);
  const undoRef = useRef<HTMLButtonElement>(null);
  const alive = useRef(true);
  /** The set on the screen, for an Undo that ends later. */
  const shown = useRef(choice);
  useEffect(() => {
    shown.current = choice;
  }, [choice]);
  /** Saves after what was given before; the views are read again after the last of them. */
  const inLine = useCallback(
    async (job: () => Promise<void>) => {
      await sortLine.run(job);
      if (sortLine.last()) return;
      for (const k of WORD_VIEWS) void qc.invalidateQueries({ queryKey: [k] });
    },
    [qc],
  );
  /** The card is on top of its pile again. */
  const bring = useCallback(({ card, pile }: Given) => {
    const write = ++writes;
    setBack((list) => [{ card, pile, write }, ...list.filter((b) => b.card.key !== card.key)]);
    setAnswered((list) => list.filter((k) => k !== card.key));
  }, []);

  /** Not saved: the card is back on the list as it was, just there, as after an undo. */
  const failed = useCallback(
    (g: Given, answer: StackAnswer, err: unknown) => {
      setGiven(givenRef.current.filter((o) => o !== g));
      bring(g);
      toast(
        answer === "known"
          ? "Could not mark the word as known"
          : "Could not keep the word for learning",
        errorText(err),
      );
    },
    [bring, setGiven, toast],
  );

  const commit = useCallback(
    (g: Given) => {
      clearTimeout(g.timer);
      g.sent = true;
      setGiven(givenRef.current);
      const { key } = g.card;
      // Taken now, as the mark is: a change before this save has its turn brings its own save.
      const { answer } = g;
      // Kept from here: the answers before it can still be on their way to the data.
      const known = answer === "known" && g.before && !g.before.anki.knownByYou;
      const opts = g.deck ? { deck: g.deck } : undefined;
      const mark = known ? services.keepKnown?.(entryOf(g.card, g.before!), opts) : undefined;
      void inLine(async () => {
        try {
          const word = g.before ?? (await services.inspectWord(key));
          g.before = word;
          g.saved = await saveAnswer(services, entryOf(g.card, word), answer, g.deck, mark);
          g.stored = answer;
        } catch (err) {
          failed(g, answer, err);
        }
        void qc.invalidateQueries({ queryKey: ["inspect-word", key] });
      });
    },
    [services, qc, inLine, failed, setGiven],
  );
  /** The last answer, while it waits for its Undo. */
  const commitWaiting = useCallback(() => {
    const last = givenRef.current.at(-1);
    if (last && !last.sent) commit(last);
  }, [commit]);

  const answer = (card: StackCard, a: StackAnswer) => {
    // The answer before this one is saved now.
    commitWaiting();
    setChanged(null);
    setReturned(null);
    setAnswered((list) => [...list, card.key]);
    const g: Given = {
      card,
      pile: choice,
      answer: a,
      deck: deckChoice.chosen,
      at: (givenRef.current.at(-1)?.at ?? 0) + 1,
      before: read,
    };
    g.timer = setTimeout(() => commit(g), UNDO_MS);
    setGiven([...givenRef.current, g]);
  };

  const last = given.at(-1);
  const pending = last && !last.sent ? last : null;
  const canUndo = !!last && (!last.sent || native);
  /** The button or card that had the focus and goes: the focus moves to the other one. */
  const leaves = useRef<"undo" | "card" | null>(null);
  useEffect(() => {
    const from = leaves.current;
    if (!from || (from === "undo" ? canUndo : top)) return;
    const to = from === "undo" ? cardRef.current : undoRef.current;
    if (!to) return;
    leaves.current = null;
    const now = document.activeElement;
    if (!now || now === document.body || now === undoRef.current) to.focus();
  });

  /** The card is back, in the set where it was answered. */
  const showAgain = (g: Given) => {
    bring(g);
    setReturned(g.card.key);
    if (!alive.current || g.pile === shown.current) return;
    setChoice(g.pile);
    onChoose(g.pile);
  };
  const undo = () => {
    leaves.current = document.activeElement === undoRef.current ? "undo" : null;
    // Each press takes the answer before, also while that one is being saved.
    const g = givenRef.current.at(-1);
    if (!g || (g.sent && !native)) return;
    setChanged(null);
    setGiven(givenRef.current.slice(0, -1));
    if (!g.sent) {
      clearTimeout(g.timer);
      showAgain(g);
      return;
    }
    setUndoing((n) => n + 1);
    const { key } = g.card;
    void inLine(async () => {
      try {
        // Its save failed: the card is back already. A word changed since stays as it is.
        if (!g.saved) return;
        if (!(await takeBack(services, g.saved))) {
          toast("Could not undo");
          return;
        }
        // The next answer goes by the word as it is again.
        qc.setQueryData(["inspect-word", key], g.before);
        void qc.invalidateQueries({ queryKey: ["inspect-word", key] });
        showAgain(g);
      } catch (err) {
        setGiven([...givenRef.current, g].sort((a, b) => a.at - b.at));
        toast("Could not undo", errorText(err));
      } finally {
        setUndoing((n) => n - 1);
      }
    });
  };

  /** An answer in the list under the sheet, changed to the other one. */
  const change = (g: Given) => {
    g.answer = g.answer === "known" ? "learn" : "known";
    setGiven(givenRef.current);
    if (!g.sent) {
      clearTimeout(g.timer);
      g.timer = setTimeout(() => commit(g), UNDO_MS);
      return;
    }
    setChanged(g.at);
    void inLine(async () => {
      // Its save failed: the card is back already.
      if (!g.saved) return;
      const { answer: to } = g;
      // Changed back since, or the change before this one failed.
      if (to === g.stored) return;
      try {
        if (!(await takeBack(services, g.saved))) {
          // Changed somewhere else since: it is no answer of this list any more.
          setGiven(givenRef.current.filter((o) => o !== g));
          toast("Could not change the answer");
          return;
        }
      } catch (err) {
        g.answer = g.stored!;
        setGiven(givenRef.current);
        toast("Could not change the answer", errorText(err));
        return;
      }
      g.saved = undefined;
      try {
        g.saved = await saveAnswer(services, entryOf(g.card, g.before!), to, g.deck);
        g.stored = to;
      } catch (err) {
        failed(g, to, err);
      }
      void qc.invalidateQueries({ queryKey: ["inspect-word", g.card.key] });
    });
  };

  // Leaving the page or hiding the app saves the waiting answer.
  useEffect(() => {
    alive.current = true;
    const flush = () => {
      if (document.visibilityState === "hidden") commitWaiting();
    };
    document.addEventListener("visibilitychange", flush);
    return () => {
      alive.current = false;
      document.removeEventListener("visibilitychange", flush);
      commitWaiting();
    };
  }, [commitWaiting]);

  // The card follows the finger on the shared swipe card (`useSwipeCard`, sideways): past 90 px,
  // or a quick flick a shorter way, it answers at once and a copy of it flies off, so the card is
  // ready for the next word. A short drag springs back. The hook writes the card's transform and
  // its label's lean itself, so a drag does not render the stack on every move.
  /** The next card rises: the answer came by a swipe or a button. */
  const riseNext = useRef(false);
  const swipe = useSwipeCard({
    card: cardRef,
    axes: "x",
    enabled: top !== null && !undoing,
    // The copy is cloned from the card as it is: it does not rise again where it flies.
    copyStrip: ["data-enter"],
    onDecide(dir, via) {
      if (!top || undoing) return;
      riseNext.current = via !== "key";
      // On a computer the buttons go with the last card.
      leaves.current = via === "key" || desk ? "card" : null;
      answer(top, dir === "right" ? "known" : "learn");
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
    if (e.key === "Enter" && e.target === e.currentTarget) {
      e.preventDefault();
      onOpen(top.key);
    }
  };
  // The arrows that the buttons show work wherever the focus is on the page, but not in the row of
  // chips, which they scroll. A held one answers once.
  const onArrow = useEffectEvent((e: KeyboardEvent) => {
    const dir = e.key === "ArrowRight" ? "right" : e.key === "ArrowLeft" ? "left" : null;
    if (!dir || !top || e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const at = e.target instanceof Element ? e.target : null;
    if (!at || isField(at) || at.closest(".word-stack-chips")) return;
    // What lies over the page has the keys, but the card itself can still have the focus.
    if (!cardRef.current?.contains(at) && document.querySelector(OVER)) return;
    e.preventDefault();
    // While an Undo is under way its card is still to come: an answer would go to another one.
    if (undoing || e.repeat) return;
    swipe.decide(dir, "key");
  });
  /** Z, as in Review. */
  const onUndoKey = useEffectEvent((e: KeyboardEvent) => {
    if (!desk || e.key.toLowerCase() !== "z" || e.repeat || e.defaultPrevented) return;
    if (e.altKey || e.ctrlKey || e.metaKey || !canUndo) return;
    const at = e.target instanceof Element ? e.target : null;
    if (!at || isField(at) || document.querySelector(OVER)) return;
    e.preventDefault();
    undo();
  });
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      onArrow(e);
      onUndoKey(e);
    };
    window.addEventListener("keydown", down);
    return () => window.removeEventListener("keydown", down);
  }, []);
  /** A sort button: it throws a copy of the card in 200 ms, once the card has arrived. */
  const button = (dir: Direction) => ({
    onPointerDownCapture: armed.onPointerDownCapture,
    onClick: () => {
      if (!undoing && armed.take()) swipe.decide(dir, "button");
    },
  });

  const own = choice.startsWith("stop:") ? choice.slice("stop:".length) : stop;
  const chips: { id: Pile; label: string }[] = [
    ...(own ? [{ id: `stop:${own}` as Pile, label: own }] : []),
    { id: "reading", label: "Met while reading" },
    { id: "learning", label: "Learning" },
    { id: "new", label: "New" },
    // A computer has the levels in the menu Levels.
    ...((desk ? undefined : index.data?.levels) ?? []).map((l) => ({
      id: `level:${l.level}` as Pile,
      label: bandName(index.data, l.level),
    })),
  ];

  // The chosen chip in view: a level chip sits past the phone's right edge.
  const chipsRef = useRef<HTMLDivElement>(null);
  const chipCount = chips.length;
  const level0 = choice.startsWith("level:") ? choice.slice("level:".length) : undefined;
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
  const lemma = e?.lemma ?? splitMeaningKey(top?.key ?? "").lemma;
  const article = e?.article ?? top?.article;
  const meaning = e?.glosses[0] ?? e?.sentenceGloss ?? top?.gloss;
  const hasCard = e ? e.anki.status !== "absent" : false;
  const level = index.data && top ? levelOf(index.data, splitMeaningKey(top.key).lemma) : null;
  // The end of new words to sort; the other sets are only empty.
  const done = stack.isSuccess && !top && /^(stop|level):/.test(choice);

  const take = (pile: Pile) => {
    setEnter(false);
    setChoice(pile);
    onChoose(pile);
  };
  const chipRow = (
    <div
      ref={chipsRef}
      className="word-stack-chips k-fchips"
      role="radiogroup"
      aria-label="Which words"
    >
      {chips.map((c) => (
        <button
          key={c.id}
          type="button"
          role="radio"
          aria-checked={(picked ?? opened) === c.id}
          className="k-fchip"
          onClick={() => take(c.id)}
        >
          {c.label}
        </button>
      ))}
    </div>
  );
  const failure = (
    <ErrorNotice
      title="The words could not be loaded."
      error={stack.error ?? goal.error}
      onRetry={() => void (goal.isError ? goal.refetch() : stack.refetch())}
    />
  );
  const nothing = (
    <EmptyState
      title="No words here"
      description={
        choice === "reading"
          ? "New words from your reading wait here. Read a text, or choose another set above."
          : "Choose another set above, or find a word in the list."
      }
    />
  );
  const wordCard = top ? (
    <div
      ref={cardRef}
      className="word-stack-card"
      style={{ "--letters": `${article ?? ""} ${lemma}`.length } as CSSProperties}
      data-enter={enter ? "" : undefined}
      role="group"
      aria-roledescription="word card"
      aria-label={`${article ? `${article} ` : ""}${lemma}. Swipe right or press the right arrow for I know it, left for ${left}, Enter for details.`}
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
        {left}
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
      {e?.sentence && desk ? (
        <>
          <p className="word-stack-sentence" lang="nl">
            <Lit text={e.sentence} spans={[[from, to]]} />
          </p>
          {e.sentenceTranslation ? (
            <p className="word-stack-english">{e.sentenceTranslation}</p>
          ) : null}
        </>
      ) : e?.sentence ? (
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
  ) : null;
  const actions = (
    <div className="word-stack-actions">
      {/* Each button carries the arrow of its swipe, on the side the card goes. */}
      <Button
        size="lg"
        {...button("left")}
        aria-keyshortcuts="ArrowLeft"
        aria-disabled={done || undefined}
      >
        <ArrowLeft size={16} className="swipe-arrow" aria-hidden /> {left}
      </Button>
      <Button
        size="lg"
        {...button("right")}
        aria-keyshortcuts="ArrowRight"
        aria-disabled={done || undefined}
      >
        I know it <ArrowRight size={16} className="swipe-arrow" aria-hidden />
      </Button>
    </div>
  );
  const count = (
    <p className="word-stack-count" aria-live="polite">
      <Count value={cards.length} suffix={cards.length === 1 ? " word to go" : " words to go"} />
    </p>
  );
  const said = given.find((g) => g.at === changed) ?? pending;
  const dutch = (key: string) => <span lang="nl">{splitMeaningKey(key).lemma}</span>;
  // The card changes without a word to a screen reader, so the line says which one is on it.
  const spoken =
    said || (returned && returned === top?.key) ? (
      <p className="sr-only" role="status">
        {said ? (
          <>
            {said.answer === "known" ? "Marked as known" : "Kept for learning"}:{" "}
            {dutch(said.card.key)}
            {said === pending && changed === null && top ? <>. {dutch(top.key)}</> : null}
          </>
        ) : (
          dutch(returned!)
        )}
      </p>
    ) : null;

  const end = done ? (
    <p className="word-stack-done" role="status">
      All new words are sorted.
    </p>
  ) : null;
  // It keeps its place with nothing to take back, so the count does not move.
  const undoButton = (
    <button
      ref={undoRef}
      type="button"
      className="k-link word-stack-undo"
      data-idle={!canUndo && (desk || !done) ? "" : undefined}
      disabled={!canUndo}
      aria-keyshortcuts={desk ? "Z" : undefined}
      onClick={undo}
    >
      <Undo2 size={14} aria-hidden /> Undo
      {desk && hasMouse() ? (
        <kbd className="k-key" aria-hidden>
          Z
        </kbd>
      ) : null}
    </button>
  );

  if (desk)
    return (
      <PageSheet
        {...head}
        action={
          <div className="sws-side">
            {stack.isSuccess && (top || done) ? count : null}
            {head.action}
          </div>
        }
        next={
          <section className="sws" aria-label="Your words, one at a time">
            <div className="sws-sets">
              {chipRow}
              <BarMenu
                label="Levels"
                shown={level0 ? bandName(index.data, Number(level0)) : undefined}
                on={level0 !== undefined}
              >
                {(close) => (
                  <WordLevels
                    as="column"
                    bandsOnly
                    native={native}
                    params={level0 ? { level: level0 } : {}}
                    setSearch={({ level }) => {
                      close();
                      if (level) take(`level:${level}` as Pile);
                    }}
                  />
                )}
              </BarMenu>
            </div>
            <div className="sws-stage">
              {stack.isPending && !goal.isError ? (
                <div className="word-stack-wait">
                  <Skeleton className="sws-wait-word" />
                  <Skeleton className="sws-wait-line" />
                </div>
              ) : stack.isError || goal.isError ? (
                failure
              ) : !top && !done ? (
                nothing
              ) : (
                <>
                  <div className="word-stack-deck">
                    {end}
                    {wordCard}
                  </div>
                  {actions}
                </>
              )}
            </div>
            {spoken}
          </section>
        }
      >
        {stack.isSuccess ? (
          <section className="sws-last" aria-labelledby={given.length ? "sws-last" : undefined}>
            <div className="sws-last-head">
              {given.length ? <h2 id="sws-last">Your last answers</h2> : null}
              {undoButton}
            </div>
            {given.length ? (
              <ul className="k-list">
                {given
                  .slice(-LAST)
                  .reverse()
                  .map((g) => (
                    <LastAnswer
                      key={g.card.key}
                      given={g}
                      onChange={g.sent && !native ? undefined : () => change(g)}
                    />
                  ))}
              </ul>
            ) : null}
          </section>
        ) : null}
      </PageSheet>
    );

  return (
    <PageSheet {...head}>
      <section className="word-stack" aria-label="Your words, one at a time">
        <div className="word-stack-top">{chipRow}</div>

        {stack.isPending && !goal.isError ? (
          <div className="word-stack-wait">
            <Skeleton className="word-stack-skeleton" />
          </div>
        ) : stack.isError || goal.isError ? (
          failure
        ) : !top && !done ? (
          nothing
        ) : (
          <>
            <div className="word-stack-deck">
              {end}
              {next ? <div className="word-stack-card word-stack-card--under" aria-hidden /> : null}
              {wordCard}
            </div>
            {actions}
          </>
        )}

        {stack.isSuccess && (top || done || canUndo) ? (
          <div className="word-stack-foot">
            {undoButton}
            {count}
          </div>
        ) : null}
        {spoken}
      </section>
    </PageSheet>
  );
}

/** An answer under the sheet, with the word's state now. The state changes it to the other answer. */
function LastAnswer({ given: g, onChange }: { given: Given; onChange?: (() => void) | undefined }) {
  const { lemma } = splitMeaningKey(g.card.key);
  const article = g.before?.article ?? g.card.article;
  const word = `${article ? `${article} ` : ""}${g.before?.lemma ?? lemma}`;
  const state =
    g.answer === "known"
      ? "known"
      : g.pile === "learning" || g.before?.state === "learning"
        ? "learning"
        : "unknown";
  const chip = <WordStateChip state={state} />;
  return (
    <li className="sws-row">
      <b lang="nl">{word}</b>
      <span>{g.before?.glosses[0] ?? g.card.gloss}</span>
      {onChange ? (
        <button
          type="button"
          className="sws-change"
          aria-label={`${word}: ${WORD_STATE_LABEL[state]}. Change`}
          onClick={onChange}
        >
          {chip}
          <ArrowLeftRight size={14} strokeWidth={1.5} aria-hidden />
        </button>
      ) : (
        chip
      )}
    </li>
  );
}
