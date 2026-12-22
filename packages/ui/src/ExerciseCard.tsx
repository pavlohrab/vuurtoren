/**
 * One practice exercise, rendered by its interaction type (choice, gender, scramble, typed,
 * dictation) with keyboard shortcuts. Pure UI: the caller grades the answer and passes the
 * result back as `feedback`.
 *
 * Keys: 1-9 pick a choice (1 = de, 2 = het for gender) or place a tile, Enter submits /
 * continues, Backspace takes the last tile back, ? reveals a letter or places the next tile.
 * Holding a tile (or right-clicking it) shows what the word means; that counts as help.
 */
import { Mic, Snail, Square, Volume2 } from "lucide-react";
import {
  type FormEvent,
  type ReactNode,
  type SetStateAction,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import type { Exercise } from "@app/core";
import { Button } from "./Button.js";
import { flipFrom as flyFrom } from "./motion.js";
import { WordText } from "./WordText.js";
import { cn } from "./cn.js";
import { usePlayName } from "./usePlayName.js";

/** What the learner did, reported on submit. */
export interface ExerciseSubmit {
  answer: string;
  hintsUsed: number;
}

/** Result shown after answering. */
export interface ExerciseFeedback {
  correct: boolean;
  /** Extra line from the checker, e.g. "Check the accent marks: één". */
  note?: string;
  /** "Use it": the learner's sentence put right, when it wasn't. */
  better?: string;
}

export interface ExerciseCardProps {
  exercise: Exercise;
  /** null while the learner is answering. */
  feedback: ExerciseFeedback | null;
  checking?: boolean;
  /** Said under a typed answer that could not be checked, with what the learner can do. */
  notice?: ReactNode;
  /** The answer that was submitted (kept for colouring the choice buttons). */
  submitted?: string | null;
  onSubmit: (s: ExerciseSubmit) => void;
  onContinue: () => void;
  /** Speak a text (dictation); `rate` below 1 is slower. */
  onSpeak?: (text: string, rate?: number) => void;
  /** Label of the continue button (e.g. "Finish" on the last exercise). */
  continueLabel?: string;
  /**
   * After answering, the Dutch answer and sentence open the word inspector: a word as written
   * and the sentence it stands in.
   */
  onWord?: (form: string, sentence: string | undefined, el: HTMLElement) => void;
  /** The grammar page behind this exercise, linked after a miss. */
  topic?: { title: string; onOpen: () => void };
  /** "Say this sentence": what the language server heard in a recording. */
  onHear?: (recording: Blob) => Promise<string>;
  /** "I can't talk now": skip speaking for the rest of the lesson. */
  onSkipSpeaking?: () => void;
  /** "Say this sentence" was misheard: count it as right. */
  onSaidRight?: () => void;
  /** "Say this sentence" missed: the mic again, for the same sentence. */
  onTryAgain?: () => void;
  /** Say Dutch by itself: the word when it appears, the right answer after answering. */
  sayDutch?: boolean;
  /** A small sound: a tile placed, a pair matched. */
  onTick?: () => void;
  /** The not-quite sound, for a pair that doesn't match. */
  onMiss?: () => void;
  /** After a miss: the word comes back at the end of the lesson (Practice's comeBack). */
  comesBack?: boolean;
  /** Tiles fly between the pool and the sentence (Practice's Movement; never with reduced motion). */
  motion?: boolean;
  /** This is that second go: a word missed earlier in the lesson. */
  again?: boolean;
  /** After answering: one more exercise with this word, in another sentence, next. */
  onAnother?: () => void;
  /** Right answers in a row, this one included: five or more says "5 right in a row". */
  streak?: number;
  /** "Say this sentence" with the device's own recogniser (Android): it listens itself. */
  listenLive?: { start: () => Promise<string>; stop: () => void };
}

/** Elements that mean another layer (dialog, command palette) owns the keyboard. */
const OVERLAY = '[role="dialog"],[role="alertdialog"],[cmdk-root],[data-shortcuts-blocked]';

/**
 * True when a window-level shortcut must not fire for `ev`: it was already handled, it comes
 * from an editable element outside `scope` (e.g. the command palette's search box), or a dialog
 * or palette is open. Register shortcut listeners in the capture phase so a dialog that closes
 * on this very key press is still seen as open.
 */
export function shortcutBlocked(ev: KeyboardEvent, scope?: Element | null): boolean {
  if (ev.defaultPrevented) return true;
  const t = ev.target instanceof Element ? ev.target : null;
  if (t?.closest('input,textarea,select,[contenteditable]:not([contenteditable="false"])')) {
    if (!scope || !scope.contains(t)) return true;
  }
  return document.querySelector(OVERLAY) !== null;
}

/**
 * Whether the learner moved focus with Tab since their last click. A button that only kept
 * focus after a click (a speaker, a tile, an answer) must not take Enter away from Check and
 * Continue; one reached with Tab keeps it.
 */
function useTabbed() {
  const tabbed = useRef(false);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (ev.key === "Tab") tabbed.current = true;
    };
    const point = () => {
      tabbed.current = false;
    };
    window.addEventListener("keydown", key, true);
    window.addEventListener("pointerdown", point, true);
    return () => {
      window.removeEventListener("keydown", key, true);
      window.removeEventListener("pointerdown", point, true);
    };
  }, []);
  /** The focused control handles Enter itself (it was reached with Tab and still works). */
  return (ev: KeyboardEvent): boolean => {
    if (!tabbed.current || !(ev.target instanceof Element)) return false;
    const control = ev.target.closest("button,a,summary,[data-word]");
    return !!control && !(control instanceof HTMLButtonElement && control.disabled);
  };
}

/** Kinds whose prompt text is English (the rest show Dutch in the reading face). */
const ENGLISH_PROMPT = new Set(["word-choice", "scramble", "write"]);

type Mode = "choice" | "gender" | "scramble" | "typed" | "dictation" | "say" | "meet" | "pairs";

/** Which interaction an exercise needs (derived from its data, so new kinds degrade sensibly). */
function exerciseMode(e: Exercise): Mode {
  if (e.kind === "gender") return "gender";
  if (e.kind === "dictation") return "dictation";
  if (e.kind === "say") return "say";
  if (e.kind === "meet") return "meet";
  if (e.kind === "pairs") return "pairs";
  if (e.pieces && e.pieces.length > 0) return "scramble";
  if (e.choices && e.choices.length > 0) return "choice";
  return "typed";
}

/**
 * What the speaker in the result band says, and whether that is a sentence, which names it. It
 * counts as one when the prompt holds it, when it is built from tiles or when it ends like one;
 * anything else is named by its own words, which is always true.
 */
function resultSpoken(e: Exercise, dutch: string): { text: string; sentence: boolean } {
  const text = e.kind === "word-choice" ? (e.prompt.speak ?? dutch) : dutch;
  const sentence = text === e.prompt.sentence || !!e.pieces?.length || /[.!?…]["'”’)]?$/.test(text);
  return { text, sentence };
}

/** The prompt, with the "____" blank drawn as a hairline gap. */
function PromptText({ text, dutch }: { text: string; dutch: boolean }) {
  const parts = text.split("____");
  return (
    <p className={cn("ex-prompt", dutch && "ex-dutch")} lang={dutch ? "nl" : undefined}>
      {parts.map((p, i) => (
        <span key={i}>
          {p}
          {i < parts.length - 1 ? (
            <span className="ex-blank" role="img" aria-label="blank" />
          ) : null}
        </span>
      ))}
    </p>
  );
}

/** One exercise: instruction, prompt, the answering control and, after answering, feedback. */
export function ExerciseCard({
  exercise: e,
  feedback,
  checking = false,
  notice,
  submitted,
  onSubmit,
  onContinue,
  onSpeak,
  continueLabel = "Continue",
  onWord,
  topic,
  onHear,
  listenLive,
  onSaidRight,
  onSkipSpeaking,
  onTryAgain,
  sayDutch = false,
  onTick,
  onMiss,
  comesBack = false,
  again = false,
  onAnother,
  streak = 0,
  motion = true,
}: ExerciseCardProps) {
  const mode = exerciseMode(e);
  const answered = feedback !== null;
  const [text, setText] = useState("");
  const [hints, setHints] = useState(0);
  // "Use it": the building blocks shown, and Help me start taken.
  const [blocksShown, setBlocksShown] = useState(false);
  const [starterUsed, setStarterUsed] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const poolRef = useRef<HTMLDivElement | null>(null);
  /** Where every tile was just before the learner moved one (the sentence's and the pool's). */
  const tilesFrom = useRef<{
    built: Map<number, DOMRect>;
    pool: Map<number, DOMRect>;
    placed: number[];
  } | null>(null);
  /**
   * Places or takes back tiles. Each tile that moves flies from where it is on screen now, so a
   * tile tapped again mid-flight turns round from there.
   */
  const moveTiles = (next: SetStateAction<number[]>) => {
    if (motion) {
      const boxes = (root: HTMLElement | null, attr: string) =>
        new Map(
          [...(root?.querySelectorAll<HTMLElement>(`[${attr}]`) ?? [])].map((el) => [
            Number(el.getAttribute(attr)),
            el.getBoundingClientRect(),
          ]),
        );
      tilesFrom.current = {
        built: boxes(builtRef.current, "data-piece"),
        pool: boxes(poolRef.current, "data-tile"),
        placed: picked,
      };
    }
    setPicked(next);
  };
  const takeBack = (at: number | "last") =>
    moveTiles((cur) => {
      const n = at === "last" ? cur.length - 1 : at;
      return cur.filter((_, m) => m !== n);
    });
  /** The word for a right answer, a different one now and then. */
  const praise =
    streak >= 5
      ? `${streak} right in a row`
      : PRAISE[(e.id.length + e.id.charCodeAt(e.id.length - 1)) % PRAISE.length]!;
  const missed = !!feedback && !feedback.correct;
  // A typed answer a letter or two off is "Almost".
  const typedMiss =
    missed && (mode === "typed" || mode === "dictation") && !!submitted && e.kind !== "use";
  const off = typedMiss ? editDistance(norm(submitted), norm(e.answer)) : 99;
  const almost = typedMiss && off > 0 && off <= 2;
  /** The speaker pulses while the card says something. */
  const [saying, setSaying] = useState(false);
  const sayTimer = useRef<number | undefined>(undefined);
  const say = (text: string, rate?: number) => {
    if (!onSpeak) return;
    onSpeak(text, rate);
    setSaying(true);
    window.clearTimeout(sayTimer.current);
    sayTimer.current = window.setTimeout(() => setSaying(false), 1200);
  };
  useEffect(() => () => window.clearTimeout(sayTimer.current), []);
  const inputRef = useRef<HTMLInputElement>(null);
  const writingFeedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (e.kind === "use" && answered)
      writingFeedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [e.kind, answered]);
  const cardRef = useRef<HTMLElement>(null);

  const choices = mode === "gender" ? (e.choices ?? ["de", "het"]) : (e.choices ?? []);
  const pieces = e.pieces ?? [];
  // A missed sentence: the tiles in the wrong place flash, then glide into the right order
  //. The same buttons move, so it reads as one motion.
  const builtRef = useRef<HTMLDivElement | null>(null);
  const flipFrom = useRef<Map<number, DOMRect> | null>(null);
  useEffect(() => {
    if (!(missed && mode === "scramble")) return;
    // No glide to play (the tiles don't make the answer word by word, or they're in order):
    // the sentence is still said, once.
    const sayOnly = () => {
      if (!sayDutch) return undefined;
      const t = window.setTimeout(() => say(e.answer), 550);
      return () => window.clearTimeout(t);
    };
    const words = e.answer.split(/\s+/);
    const used = new Set<number>();
    const right: number[] = [];
    for (const w of words) {
      const k = pieces.findIndex((p, j) => !used.has(j) && bare(p) === bare(w));
      if (k < 0) return sayOnly(); // pieces that don't make the answer word by word
      used.add(k);
      right.push(k);
    }
    if (right.join() === picked.join()) return sayOnly();
    const t = window.setTimeout(() => {
      const map = new Map<number, DOMRect>();
      for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? [])
        map.set(Number(el.dataset["piece"]), el.getBoundingClientRect());
      flipFrom.current = map;
      setPicked(right);
    }, 750);
    return () => window.clearTimeout(t);
  }, [missed]);
  useLayoutEffect(() => {
    const from = flipFrom.current;
    if (!from) return;
    flipFrom.current = null;
    for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? []) {
      const a = from.get(Number(el.dataset["piece"]));
      if (!a) continue;
      const b = el.getBoundingClientRect();
      el.animate(
        [
          { transform: `translate(${a.left - b.left}px, ${a.top - b.top}px)` },
          { transform: "none" },
        ],
        { duration: 550, easing: "cubic-bezier(.2,.9,.25,1)" },
      );
      el.classList.add("ex-piece--now-right");
    }
    if (sayDutch) sayTimer.current = window.setTimeout(() => say(e.answer), 450);
  }, [picked]);
  // The learner's own move: a placed tile flies from the pool, a tile taken back flies home, and
  // the tiles left in the sentence close the gap (G3, G4).
  useLayoutEffect(() => {
    const from = tilesFrom.current;
    if (!from) return;
    tilesFrom.current = null;
    const fly = (el: HTMLElement, box: DOMRect | undefined) => {
      if (!box) return;
      // Measure the box it ends in, not where a flight still running holds it.
      for (const a of el.getAnimations?.() ?? []) {
        a.onfinish = a.oncancel = null;
        a.cancel();
      }
      const flight = flyFrom(el, box);
      if (!flight) return;
      // Over the other tiles on the way (the pool comes later in the page).
      el.style.zIndex = "1";
      flight.onfinish = flight.oncancel = () => {
        el.style.zIndex = "";
      };
    };
    for (const el of builtRef.current?.querySelectorAll<HTMLElement>("[data-piece]") ?? []) {
      const i = Number(el.dataset["piece"]);
      fly(el, from.built.get(i) ?? from.pool.get(i));
    }
    for (const el of poolRef.current?.querySelectorAll<HTMLElement>("[data-tile]") ?? []) {
      const i = Number(el.dataset["tile"]);
      if (from.placed.includes(i) && !picked.includes(i)) fly(el, from.built.get(i));
    }
  }, [picked]);

  const submit = (answer: string) => {
    if (answered) return;
    onSubmit({ answer, hintsUsed: hints });
  };
  const scrambleAnswer = () => picked.map((i) => pieces[i]).join(" ");
  /** Hint while building: place the next tile of the right sentence (counts as help). */
  const nextTile = () => {
    if (answered) return;
    const right = e.answer.split(/\s+/).map(fold).filter(Boolean);
    const placed = picked.map((i) => fold(pieces[i]!));
    // Undo a wrong start first, so the hint always builds on a right one.
    if (placed.some((w, n) => w !== right[n])) {
      moveTiles([]);
      setHints((h) => h + 1);
      return;
    }
    const want = right[placed.length];
    const at = pieces.findIndex((p, i) => !picked.includes(i) && fold(p) === want);
    if (at >= 0) {
      moveTiles((cur) => [...cur, at]);
      setHints((h) => h + 1);
    }
  };
  const holdTimer = useRef<number | null>(null);
  const touch = useRef(false);
  const peek = (piece: string, el: HTMLElement) => {
    if (!onWord) return;
    setHints((h) => h + 1);
    onWord(piece, undefined, el);
  };
  // Letters can be revealed up to one short of the whole word; the last step gives up
  // (submitted empty, so it counts as not recalled and the answer is shown).
  const maxHints = Math.max(0, e.answer.length - 1);
  const lastStep = hints >= maxHints;
  const revealHint = () => {
    if (answered || checking || e.kind === "use") return;
    if (lastStep) onSubmit({ answer: "", hintsUsed: hints });
    else {
      setHints((h) => h + 1);
      // Back to typing, so the next key goes into the answer (and Enter checks it).
      inputRef.current?.focus();
    }
  };

  // Speak a dictation or a sentence to build once when it appears (the browser may block it;
  // the button always works).
  useEffect(() => {
    if (mode === "dictation" || e.kind === "listen-build") say(e.prompt.speak ?? e.answer);
    // A Dutch word on its own is said as it appears (Settings → Your words → Practice).
    else if (
      sayDutch &&
      (e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "meet" || e.kind === "say")
    )
      say(e.prompt.text);
  }, [e.id]);

  useEffect(() => {
    if (!answered && (mode === "typed" || mode === "dictation")) inputRef.current?.focus();
  }, [e.id, answered, mode]);

  // A check that ended without a result leaves the learner in the field (sending blurred it).
  const wasChecking = useRef(checking);
  useEffect(() => {
    if (wasChecking.current && !checking && !answered)
      inputRef.current?.focus({ preventScroll: !!notice });
    wasChecking.current = checking;
  }, [checking, answered, notice]);

  const ownsEnter = useTabbed();
  // Keyboard: window-level so it works without focusing a control first.
  useEffect(() => {
    const onKey = (ev: KeyboardEvent) => {
      if (ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat) return;
      if (shortcutBlocked(ev, cardRef.current)) return;
      if (checking) return;
      if (mode === "meet") {
        if (ev.key === "Enter" && !ownsEnter(ev)) {
          ev.preventDefault();
          onContinue();
        }
        return;
      }
      if (mode === "pairs") return;
      const typingNow = ev.target instanceof HTMLInputElement;
      // Space hears the Dutch again: the sentence after answering, the word or sentence before.
      // (A focused button keeps Space as its click.)
      if (ev.key === " " && !typingNow && onSpeak && !(ev.target instanceof HTMLButtonElement)) {
        const before =
          e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "say"
            ? e.prompt.text
            : e.kind === "listen-build" || e.kind === "dictation"
              ? (e.prompt.speak ?? e.answer)
              : null;
        const text = answered ? resultSpeech : before;
        if (text) {
          ev.preventDefault();
          onSpeak(text);
          return;
        }
      }
      if (mode === "say" && !answered && /^s$/i.test(ev.key) && onSkipSpeaking) {
        ev.preventDefault();
        onSkipSpeaking();
        return;
      }
      if (answered) {
        // A button or word reached with Tab handles Enter itself (its click would otherwise
        // fire a second time, or a word would open and the card move on at once). One that
        // only kept focus after a click, or went disabled, leaves Enter to Continue.
        if (ev.key === "Enter" && !ownsEnter(ev)) {
          ev.preventDefault();
          onContinue();
        }
        return;
      }
      // Enter checks a typed answer from anywhere, not only from the field (after Hint, say).
      if (
        (mode === "typed" || mode === "dictation") &&
        ev.key === "Enter" &&
        !(ev.target instanceof HTMLInputElement) &&
        !ownsEnter(ev)
      ) {
        if (text.trim()) {
          ev.preventDefault();
          submit(text.trim());
        }
        return;
      }
      const typing = ev.target instanceof HTMLInputElement;
      if ((mode === "choice" || mode === "gender") && /^[1-9]$/.test(ev.key)) {
        const c = choices[Number(ev.key) - 1];
        if (c !== undefined) {
          ev.preventDefault();
          submit(c);
        }
      } else if (mode === "gender" && !typing && /^[dh]$/i.test(ev.key)) {
        ev.preventDefault();
        submit(ev.key.toLowerCase() === "d" ? "de" : "het");
      } else if (mode === "scramble") {
        if (/^[1-9]$/.test(ev.key)) {
          const i = Number(ev.key) - 1;
          if (i < pieces.length && !picked.includes(i)) {
            ev.preventDefault();
            moveTiles((p) => [...p, i]);
          }
        } else if (ev.key === "?") {
          ev.preventDefault();
          nextTile();
        } else if (ev.key === "Backspace") {
          ev.preventDefault();
          takeBack("last");
        } else if (ev.key === "Enter" && picked.length > 0 && !ownsEnter(ev)) {
          ev.preventDefault();
          submit(scrambleAnswer());
        }
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  });

  const onTypedSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!checking && text.trim()) {
      if (e.kind === "use") inputRef.current?.blur();
      submit(text.trim());
    }
  };

  const dutchPrompt = !ENGLISH_PROMPT.has(e.kind);
  const hintText =
    hints > 0 ? `${e.answer.slice(0, hints)}${hints < e.answer.length ? "…" : ""}` : "";
  const hintLabel = lastStep ? "Show answer" : "Hint";
  // A Dutch word on its own can be heard before answering; a sentence only after (it would
  // give the answer away).
  const sayFirst =
    (e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "say") && onSpeak;
  // The Dutch that is shown after answering: the whole sentence when there is one.
  const resultDutch =
    e.kind === "scramble" || e.kind === "dictation" || e.kind === "listen-build"
      ? e.answer
      : e.kind === "meaning-choice"
        ? e.prompt.text
        : e.kind === "use"
          ? (feedback?.better ?? submitted ?? e.answer)
          : (e.prompt.sentence ?? e.answer);
  const spoken = resultSpoken(e, resultDutch);
  const resultSpeech = spoken.text;
  // "Use it" with something to put right: the word was right, the sentence almost.
  const betterSentence = e.kind === "use" && !!feedback?.better;
  // After answering, the right Dutch is said (Settings → Your words → Practice).
  useEffect(() => {
    if (!(feedback && sayDutch && resultSpeech && e.kind !== "pairs")) return;
    // A missed sentence is said once, as its tiles glide into order (below).
    if (!feedback.correct && mode === "scramble") return;
    // After the right/not-quite notes, not over them.
    const t = window.setTimeout(() => say(resultSpeech), 550);
    return () => window.clearTimeout(t);
  }, [feedback !== null]);

  const englishLine =
    !dutchPrompt || !e.prompt.translation || e.kind === "scramble" || e.kind === "listen-build"
      ? null
      : e.prompt.translation;

  if (mode === "meet")
    return (
      <section
        className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
        aria-label="Exercise"
        ref={cardRef}
      >
        <h2 className="ex-ask ex-tag">{e.instruction}</h2>
        <div className="ex-meet">
          <p className="ex-prompt-row">
            {onSpeak ? (
              <SpeakButton onClick={() => onSpeak(e.prompt.text)} word={e.prompt.text} />
            ) : null}
            <span className="ex-meet-word ex-dutch" lang="nl">
              {e.prompt.text}
            </span>
          </p>
          {e.prompt.hint ? <p className="ex-meet-meaning">{e.prompt.hint}</p> : null}
          {e.prompt.sentence ? (
            <p className="ex-dutch ex-meet-sentence" lang="nl">
              {e.prompt.sentence}
            </p>
          ) : null}
          {e.prompt.translation ? <p className="ex-en">{e.prompt.translation}</p> : null}
        </div>
        <div className="ex-foot">
          <Button variant="primary" className="ex-check" onClick={onContinue}>
            Got it <kbd className="ex-key">Enter</kbd>
          </Button>
        </div>
      </section>
    );
  if (mode === "pairs")
    return (
      <section
        className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
        aria-label="Exercise"
        ref={cardRef}
      >
        <h2 className="ex-ask">{e.instruction}</h2>
        <Pairs
          pairs={e.pairs ?? []}
          onDone={onContinue}
          onSay={sayDutch ? onSpeak : undefined}
          onTick={onTick}
          onMiss={onMiss}
        />
      </section>
    );

  return (
    <section
      className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
      aria-label="Exercise"
      ref={cardRef}
    >
      {again ? <p className="ex-back ex-again">↻ Missed earlier</p> : null}
      <h2 className="ex-ask">{e.instruction}</h2>
      {e.kind === "listen-build" ? (
        <div className="ex-hear">
          <button
            type="button"
            className="ex-say ex-say--big"
            onClick={() => say(e.prompt.speak ?? e.answer)}
            aria-label="Play the sentence"
          >
            <Volume2 size={24} aria-hidden />
          </button>
          <button
            type="button"
            className="ex-say ex-say--slow"
            onClick={() => say(e.prompt.speak ?? e.answer, 0.6)}
            aria-label="Play it slowly"
            title="Slowly"
          >
            <Snail size={18} aria-hidden />
          </button>
          <kbd className="ex-key ex-space-key" aria-hidden>
            Space
          </kbd>
        </div>
      ) : mode !== "dictation" ? (
        <div className="ex-prompt-row">
          {sayFirst ? (
            <SpeakButton
              onClick={() => onSpeak(e.prompt.text)}
              {...(e.kind === "say" ? { label: "Play the sentence" } : { word: e.prompt.text })}
            />
          ) : null}
          <PromptText text={e.prompt.text} dutch={dutchPrompt} />
          {sayFirst ? (
            <kbd className="ex-key ex-space-key" aria-hidden>
              Space
            </kbd>
          ) : null}
        </div>
      ) : null}
      {englishLine ? <p className="ex-en">{englishLine}</p> : null}
      {e.prompt.hint ? <p className="ex-hint">{e.prompt.hint}</p> : null}

      {mode === "dictation" ? (
        <div className="ex-listen">
          <Button
            variant="secondary"
            onClick={() => say(e.prompt.speak ?? e.answer)}
            aria-label="Play audio"
          >
            <Volume2 size={16} aria-hidden /> Play
          </Button>
        </div>
      ) : null}

      {mode === "choice" || mode === "gender" ? (
        <div
          className={cn("ex-choices", mode === "gender" && "ex-choices--gender")}
          role="group"
          aria-label="Answers"
        >
          {choices.map((c, i) => {
            const state = !answered
              ? undefined
              : c === e.answer
                ? "right"
                : c === submitted
                  ? "wrong"
                  : "idle";
            const choice = (
              <button
                key={c}
                type="button"
                className={cn("ex-choice", state && `ex-choice--${state}`)}
                disabled={answered}
                onClick={() => submit(c)}
              >
                <kbd className="ex-key">{i + 1}</kbd>
                <span
                  className={cn(mode === "gender" && "ex-gender", dutchChoice(e) && "ex-dutch")}
                >
                  {c}
                </span>
              </button>
            );
            return e.kind === "word-choice" && onSpeak ? (
              <div key={c} className="ex-choice-with-audio">
                {choice}
                <SpeakButton
                  onClick={() => say(c === e.answer ? (e.prompt.speak ?? c) : c)}
                  word={c}
                />
              </div>
            ) : (
              choice
            );
          })}
        </div>
      ) : null}

      {mode === "scramble" ? (
        <div className="ex-scramble">
          <div
            ref={builtRef}
            className="ex-built ex-dutch"
            lang="nl"
            role="group"
            aria-label="Your sentence"
            aria-live="polite"
          >
            {picked.map((i, n) => (
              <button
                key={i}
                data-piece={i}
                type="button"
                className={cn(
                  "ex-piece ex-piece--placed",
                  missed &&
                    bare(e.answer.split(/\s+/)[n] ?? "") !== bare(pieces[i] ?? "") &&
                    "ex-piece--wrong-place",
                )}
                disabled={answered}
                onClick={() => takeBack(n)}
              >
                {pieces[i]}
              </button>
            ))}
          </div>
          <div
            ref={poolRef}
            className="ex-pieces ex-dutch"
            lang="nl"
            role="group"
            aria-label="Words"
          >
            {pieces.map((p, i) => (
              <button
                key={i}
                data-tile={i}
                type="button"
                className={cn("ex-piece", picked.includes(i) && "ex-piece--gone")}
                disabled={answered || picked.includes(i)}
                onClick={() => {
                  if (holdTimer.current === -1) {
                    holdTimer.current = null;
                    return; // the press was a hold: it showed the meaning
                  }
                  moveTiles((cur) => [...cur, i]);
                  onTick?.();
                  say(p);
                }}
                onContextMenu={(ev) => {
                  ev.preventDefault();
                  // A long press already showed it (phones fire this too).
                  if (holdTimer.current === -1) return;
                  if (holdTimer.current) window.clearTimeout(holdTimer.current);
                  // On a touch screen the release still clicks: swallow that click.
                  holdTimer.current = touch.current ? -1 : null;
                  peek(p, ev.currentTarget);
                }}
                onPointerDown={(ev) => {
                  touch.current = ev.pointerType === "touch";
                  if (ev.button !== 0) return;
                  const el = ev.currentTarget;
                  holdTimer.current = window.setTimeout(() => {
                    holdTimer.current = -1;
                    peek(p, el);
                  }, 500);
                }}
                onPointerUp={() => {
                  if (holdTimer.current && holdTimer.current > 0) {
                    window.clearTimeout(holdTimer.current);
                    holdTimer.current = null;
                  }
                }}
                onPointerLeave={() => {
                  if (holdTimer.current && holdTimer.current > 0) {
                    window.clearTimeout(holdTimer.current);
                    holdTimer.current = null;
                  }
                }}
              >
                {i < 9 ? (
                  <sup className="ex-tile-n" aria-hidden>
                    {i + 1}
                  </sup>
                ) : null}
                {p}
              </button>
            ))}
          </div>
        </div>
      ) : null}

      {mode === "say" && !answered ? (
        <>
          <SayIt onHear={onHear} live={listenLive} onHeard={(heard) => submit(heard)} />
          {onSkipSpeaking ? (
            <div className="ex-foot">
              <Button variant="ghost" onClick={onSkipSpeaking}>
                I can&rsquo;t talk now <kbd className="ex-key">S</kbd>
              </Button>
            </div>
          ) : null}
        </>
      ) : null}

      {mode === "typed" || mode === "dictation" ? (
        <form className="ex-typed" id={`ex-form-${e.id}`} onSubmit={onTypedSubmit}>
          {hintText ? (
            <p className="ex-letters ex-dutch" lang="nl" aria-live="polite">
              {hintText}
            </p>
          ) : null}
          {blocksShown && e.prompt.blocks ? (
            <p className="ex-blocks" aria-live="polite">
              <span className="ex-blocks-k">Words you could use:</span>{" "}
              {e.prompt.blocks.map((b) => (
                <span key={b} className="ex-block ex-dutch" lang="nl">
                  {b}
                </span>
              ))}
            </p>
          ) : null}
          <input
            ref={inputRef}
            className="k-input ex-input ex-dutch"
            lang="nl"
            aria-label="Your answer"
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
            value={text}
            readOnly={answered || checking}
            onChange={(ev) => setText(ev.target.value)}
            onKeyDown={(ev) => {
              if (checking) return;
              if (ev.key === "?") {
                ev.preventDefault();
                revealHint();
              } else if (ev.key === "Enter" && !ev.nativeEvent.isComposing && !answered) {
                // Submit explicitly rather than relying on implicit form submission.
                ev.preventDefault();
                ev.currentTarget.form?.requestSubmit();
              }
            }}
          />
        </form>
      ) : null}
      {!answered ? notice : null}

      {!answered && (mode === "scramble" || mode === "typed" || mode === "dictation") ? (
        <div className="ex-foot">
          {mode === "scramble" ? (
            <Button
              variant="secondary"
              className="ex-hint-btn"
              onClick={nextTile}
              aria-label="Place the next word"
            >
              Hint <kbd className="ex-key">?</kbd>
            </Button>
          ) : e.kind !== "use" ? (
            <Button
              variant="secondary"
              className="ex-hint-btn"
              onClick={revealHint}
              aria-label={lastStep ? "Show the answer" : "Reveal a letter"}
            >
              {hintLabel} <kbd className="ex-key">?</kbd>
            </Button>
          ) : e.prompt.blocks && !blocksShown && !starterUsed ? (
            // The lighter help first: a few words to build with. It counts as help.
            <Button
              variant="secondary"
              className="ex-hint-btn"
              onClick={() => {
                setBlocksShown(true);
                setHints((h) => Math.max(h, 1));
                inputRef.current?.focus();
              }}
            >
              Give me some words
            </Button>
          ) : e.prompt.starter && !starterUsed ? (
            // A step before writing alone: the start of a sentence to finish. Taking it counts as
            // help, so the answer counts less than one written alone.
            <Button
              variant="secondary"
              className="ex-hint-btn"
              onClick={() => {
                setText(`${e.prompt.starter} `);
                setStarterUsed(true);
                setHints((h) => h + 1);
                inputRef.current?.focus();
              }}
            >
              Help me start
            </Button>
          ) : null}
          {mode === "scramble" ? (
            // On a computer the band says how the tiles work.
            <p className="ex-foot-keys k-keyhint">
              Click a tile or press its number. <kbd className="ex-key">⌫</kbd> takes one back.
            </p>
          ) : null}
          {mode === "scramble" ? (
            <Button
              variant="primary"
              className="ex-check"
              disabled={picked.length === 0}
              onClick={() => submit(scrambleAnswer())}
            >
              Check{" "}
              <kbd className="ex-key" aria-hidden>
                Enter
              </kbd>
            </Button>
          ) : (
            <Button
              variant="primary"
              className="ex-check"
              type="submit"
              form={`ex-form-${e.id}`}
              disabled={checking || !text.trim()}
            >
              {checking ? <span role="status">Checking your sentence…</span> : "Check"}{" "}
              <kbd className="ex-key" aria-hidden>
                Enter
              </kbd>
            </Button>
          )}
        </div>
      ) : null}

      {feedback ? (
        <div
          className={cn("ex-strip", feedback.correct ? "ex-strip--right" : "ex-strip--wrong")}
          data-writing-feedback={e.kind === "use" ? "" : undefined}
          role="status"
          aria-live="polite"
          ref={e.kind === "use" ? writingFeedback : undefined}
        >
          <p className="ex-verdict">
            {feedback.correct ? (
              // A tick that pops and draws itself.
              <svg className="ex-tick" viewBox="0 0 40 40" aria-hidden>
                <circle cx="20" cy="20" r="20" />
                <path d="M12 21 l6 6 l11 -13" />
              </svg>
            ) : (
              // A soft × that wobbles in, never a buzzer.
              <svg className="ex-x" viewBox="0 0 28 28" aria-hidden>
                <circle cx="14" cy="14" r="12.5" />
                <path d="M10 10 l8 8 M18 10 l-8 8" />
              </svg>
            )}
            {feedback.correct && !betterSentence
              ? praise
              : almost || (feedback.correct && betterSentence)
                ? "Almost"
                : "Not quite"}
          </p>
          <p className="ex-strip-dutch ex-dutch" lang="nl">
            {onSpeak ? (
              <SpeakButton
                onClick={() => say(resultSpeech)}
                {...(spoken.sentence ? { label: "Play the sentence" } : { word: resultSpeech })}
              />
            ) : null}
            <span>
              {typedMiss && resultDutch === e.answer ? (
                // The answer is the whole line: show it once, letter by letter.
                <LetterDiff answer={e.answer} given={submitted ?? ""} />
              ) : submitted &&
                ((!feedback.correct &&
                  (mode === "scramble" || mode === "dictation" || mode === "say")) ||
                  betterSentence) ? (
                <MarkedSentence answer={resultDutch} given={submitted} />
              ) : onWord ? (
                <WordText
                  text={resultDutch}
                  onWord={(form, el) => onWord(form, e.prompt.sentence ?? e.answer, el)}
                />
              ) : (
                resultDutch
              )}
            </span>
            {onSpeak ? (
              <kbd className="ex-key ex-space-key" aria-hidden>
                Space
              </kbd>
            ) : null}
          </p>
          {typedMiss && resultDutch !== e.answer ? (
            <p className="ex-dutch" lang="nl">
              <LetterDiff answer={e.answer} given={submitted ?? ""} />
            </p>
          ) : !typedMiss && resultDutch !== e.answer && !feedback.correct && e.kind !== "use" ? (
            <p>
              Answer:{" "}
              <strong className="ex-dutch" lang="nl">
                {e.answer}
              </strong>
            </p>
          ) : null}
          {missed && comesBack ? (
            <p className="ex-back">↻ It comes back at the end of the lesson</p>
          ) : null}
          {e.prompt.translation ? <p className="ex-translation">{e.prompt.translation}</p> : null}
          {feedback.note ? <p>{feedback.note}</p> : null}
          {e.explanation ? (
            <p className="ex-explanation">
              {e.explanation}
              {topic && !feedback.correct ? (
                <>
                  {" "}
                  <button type="button" className="ex-topic" onClick={topic.onOpen}>
                    More about {topic.title}
                  </button>
                </>
              ) : null}
            </p>
          ) : null}
          {e.metIn ? (
            <p className="ex-metin">
              Where you met it:{" "}
              <span className="ex-dutch" lang="nl">
                {e.metIn.text}
              </span>
            </p>
          ) : null}
          {e.kind === "say" && !feedback.correct && (onTryAgain || onSaidRight) ? (
            <div className="ex-actions">
              {onTryAgain ? (
                <Button variant="secondary" onClick={onTryAgain}>
                  Try again
                </Button>
              ) : null}
              {onSaidRight ? (
                <Button variant="ghost" onClick={onSaidRight}>
                  I said it right
                </Button>
              ) : null}
            </div>
          ) : null}
          {feedback.correct ? (
            <span className="ex-sparks" aria-hidden>
              {Array.from({ length: 10 }, (_, i) => (
                <i
                  key={i}
                  style={
                    {
                      "--x": `${Math.round(Math.cos((i / 9) * Math.PI + Math.PI) * 110)}px`,
                      "--y": `${-50 - ((i * 37) % 80)}px`,
                      "--d": `${0.12 + ((i * 7) % 5) * 0.04}s`,
                    } as React.CSSProperties
                  }
                />
              ))}
            </span>
          ) : null}
          {onAnother ? (
            <Button variant="ghost" className="ex-another" onClick={onAnother}>
              Another example
            </Button>
          ) : null}
          <Button variant="primary" className="ex-continue" onClick={onContinue}>
            {missed && continueLabel === "Continue" ? "Got it" : continueLabel}{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
          </Button>
        </div>
      ) : null}
    </section>
  );
}

/** Match pairs: tap a Dutch word, then its meaning. A warm-up, so misses only flash. */
function Pairs({
  pairs,
  onDone,
  onSay,
  onTick,
  onMiss,
}: {
  pairs: readonly { nl: string; en: string }[];
  onDone: () => void;
  /** Say a Dutch word when it's tapped. */
  onSay?: ((text: string) => void) | undefined;
  /** A small sound on a match. */
  onTick?: (() => void) | undefined;
  /** The not-quite sound on a pair that doesn't match. */
  onMiss?: (() => void) | undefined;
}) {
  // The meanings in a fixed shuffled order (by length, then text), so they don't line up.
  const [meanings] = useState(() =>
    [...pairs].sort((a, b) => a.en.length - b.en.length || a.en.localeCompare(b.en)),
  );
  const [picked, setPicked] = useState<string | null>(null);
  const [done, setDone] = useState<Set<string>>(new Set());
  const [miss, setMiss] = useState<string | null>(null);
  const [missNl, setMissNl] = useState<string | null>(null);
  const all = done.size === pairs.length;
  const boxRef = useRef<HTMLDivElement | null>(null);
  // Enter goes on once every pair is matched, like Continue anywhere else.
  const ownsEnter = useTabbed();
  useEffect(() => {
    if (!all) return;
    const key = (ev: KeyboardEvent) => {
      if (ev.key !== "Enter" || ev.metaKey || ev.ctrlKey || ev.altKey || ev.repeat) return;
      if (shortcutBlocked(ev) || ownsEnter(ev)) return;
      ev.preventDefault();
      onDone();
    };
    window.addEventListener("keydown", key, true);
    return () => window.removeEventListener("keydown", key, true);
  });
  const linkTimer = useRef<number | undefined>(undefined);
  useEffect(() => () => window.clearTimeout(linkTimer.current), []);
  /** A match being shown: a thin line joins the two, then they pop away. */
  const [link, setLink] = useState<{ nl: string; line: [number, number, number, number] } | null>(
    null,
  );
  const tryMeaning = (en: string, enEl?: HTMLElement) => {
    if (!picked) return;
    const right = pairs.find((p) => p.nl === picked)?.en === en;
    if (right) {
      const box = boxRef.current?.getBoundingClientRect();
      const nlEl = boxRef.current?.querySelector<HTMLElement>(`[data-nl="${CSS.escape(picked)}"]`);
      const a = nlEl?.getBoundingClientRect();
      const b = enEl?.getBoundingClientRect();
      const nl = picked;
      setPicked(null);
      onTick?.();
      // The match counts at once (the next tap is never held up); the line plays over it.
      setDone((d) => new Set(d).add(nl));
      if (box && a && b) {
        setLink({
          nl,
          line: [
            a.right - box.left,
            a.top + a.height / 2 - box.top,
            b.left - box.left,
            b.top + b.height / 2 - box.top,
          ],
        });
        window.clearTimeout(linkTimer.current);
        linkTimer.current = window.setTimeout(() => setLink(null), 420);
      }
    } else {
      setMiss(en);
      setMissNl(picked);
      onMiss?.();
      window.setTimeout(() => {
        setMiss(null);
        setMissNl(null);
      }, 500);
    }
  };
  return (
    <>
      <div className="ex-pairs" ref={boxRef}>
        {link ? (
          <svg className="ex-pair-link" aria-hidden>
            <line x1={link.line[0]} y1={link.line[1]} x2={link.line[2]} y2={link.line[3]} />
          </svg>
        ) : null}
        <div role="group" aria-label="Dutch">
          {pairs.map((p) => (
            <button
              key={p.nl}
              data-nl={p.nl}
              type="button"
              lang="nl"
              className={cn(
                "ex-pair ex-dutch",
                picked === p.nl && "ex-pair--on",
                link?.nl === p.nl && "ex-pair--match",
                done.has(p.nl) && "ex-pair--done",
                missNl === p.nl && "ex-pair--miss",
              )}
              disabled={done.has(p.nl)}
              aria-pressed={picked === p.nl}
              onClick={() => {
                setPicked(p.nl);
                onSay?.(p.nl);
              }}
            >
              {p.nl}
            </button>
          ))}
        </div>
        <div role="group" aria-label="Meanings">
          {meanings.map((p) => (
            <button
              key={p.en}
              type="button"
              className={cn(
                "ex-pair",
                done.has(p.nl) && "ex-pair--done",
                miss === p.en && "ex-pair--miss",
                link && pairs.find((q) => q.nl === link.nl)?.en === p.en && "ex-pair--match",
              )}
              disabled={done.has(p.nl) || !picked}
              onClick={(ev) => tryMeaning(p.en, ev.currentTarget)}
            >
              {p.en}
            </button>
          ))}
        </div>
      </div>
      <div className="ex-foot">
        <Button variant="primary" className="ex-check" disabled={!all} onClick={onDone}>
          Continue{" "}
          <kbd className="ex-key" aria-hidden>
            Enter
          </kbd>
        </Button>
      </div>
    </>
  );
}

/** The mic for "Say this sentence": tap to talk, tap to stop; then what was heard is sent. */
function SayIt({
  onHear,
  live,
  onHeard,
}: {
  onHear: ((recording: Blob) => Promise<string>) | undefined;
  live: { start: () => Promise<string>; stop: () => void } | undefined;
  onHeard: (heard: string) => void;
}) {
  const [state, setState] = useState<"idle" | "on" | "listening">("idle");
  const [why, setWhy] = useState<string | null>(null);
  const rec = useRef<{ stop: () => Promise<Blob>; cancel: () => void } | null>(null);
  const alive = useRef(true);
  // Only on leaving: a new `live` object on a re-render must not stop the listening.
  const liveRef = useRef(live);
  liveRef.current = live;
  const listeningLive = useRef(false);
  useEffect(
    () => () => {
      alive.current = false;
      rec.current?.cancel();
      if (listeningLive.current) liveRef.current?.stop();
    },
    [],
  );
  // M starts and stops the mic, like a tap.
  const toggle = useRef<() => void>(() => undefined);
  useEffect(() => {
    const key = (ev: KeyboardEvent) => {
      if (!/^m$/i.test(ev.key) || ev.metaKey || ev.ctrlKey || ev.altKey) return;
      // Not while typing, or while a dialog (the word card) owns the keys.
      if (shortcutBlocked(ev)) return;
      ev.preventDefault();
      toggle.current();
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  if (!onHear && !live)
    return <p className="ex-hint">Speaking needs the server that prepares texts.</p>;
  /** The phone listens itself and stops after a pause, or on the second tap. */
  const startLive = async (l: NonNullable<typeof live>) => {
    setState("on");
    listeningLive.current = true;
    try {
      const heard = await l.start().finally(() => (listeningLive.current = false));
      if (!alive.current) return;
      if (heard.trim()) onHeard(heard);
      else {
        setWhy("Nothing heard. Try again.");
        setState("idle");
      }
    } catch (err) {
      if (!alive.current) return;
      setWhy(err instanceof Error ? err.message : "Speech recognition didn't work. Try again.");
      setState("idle");
    }
  };
  const start = async () => {
    setWhy(null);
    if (live) return startLive(live);
    let stream: MediaStream | null = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      const mr = new MediaRecorder(stream);
      const parts: Blob[] = [];
      mr.ondataavailable = (ev) => parts.push(ev.data);
      mr.start();
      const open = stream;
      const done = () => open.getTracks().forEach((t) => t.stop());
      rec.current = {
        stop: () =>
          new Promise<Blob>((ok) => {
            mr.onstop = () => {
              done();
              ok(new Blob(parts, { type: mr.mimeType }));
            };
            mr.stop();
          }),
        cancel: () => {
          if (mr.state !== "inactive") mr.stop();
          done();
        },
      };
      setState("on");
    } catch (err) {
      // The mic opened but recording didn't start: close it again.
      stream?.getTracks().forEach((t) => t.stop());
      const name = err instanceof DOMException ? err.name : "";
      setWhy(
        name === "NotAllowedError"
          ? "The microphone isn't allowed."
          : name === "NotFoundError"
            ? "No microphone found."
            : "The microphone didn't start.",
      );
    }
  };
  const stop = async () => {
    if (live) {
      setState("listening");
      live.stop();
      return;
    }
    const r = rec.current;
    rec.current = null;
    if (!r) return;
    setState("listening");
    try {
      const heard = await onHear!(await r.stop());
      // Gone meanwhile (the lesson ended): the answer belongs to no exercise now.
      if (alive.current) onHeard(heard);
    } catch {
      if (!alive.current) return;
      setWhy("Couldn't hear that. Try again.");
      setState("idle");
    }
  };
  toggle.current = () => {
    if (state === "listening") return;
    void (state === "on" ? stop() : start());
  };
  return (
    <div className="ex-say-it">
      <button
        type="button"
        className={cn("ex-mic", state === "on" && "on")}
        disabled={state === "listening"}
        onClick={() => void (state === "on" ? stop() : start())}
        aria-label={state === "on" ? "Stop and check" : "Start talking"}
      >
        {state === "on" ? <Square size={22} aria-hidden /> : <Mic size={26} aria-hidden />}
      </button>
      <span className="ex-hint" role="status">
        {why ??
          (state === "on"
            ? "Talking… tap to stop."
            : state === "listening"
              ? "Listening…"
              : "Tap and say it.")}
      </span>
    </div>
  );
}

/** Fold a word for comparing: lower case, no punctuation at the edges. */
const fold = (w: string) => w.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, "");

/** The right sentence with the words that differ from the learner's underlined, place by place. */
function MarkedSentence({ answer, given }: { answer: string; given: string }) {
  const theirs = given.split(/\s+/).filter(Boolean).map(fold);
  const words = answer.split(/(\s+)/);
  let n = -1;
  return (
    <>
      {words.map((w, i) => {
        if (/^\s+$/.test(w) || !w) return w;
        n++;
        return fold(w) === theirs[n] ? (
          <span key={i}>{w}</span>
        ) : (
          <u key={i} className="ex-diff">
            {w}
          </u>
        );
      })}
    </>
  );
}

/** The right word letter by letter: green where it was right, red where it wasn't. */
function LetterDiff({ answer, given }: { answer: string; given: string }) {
  return (
    <span className="ex-diff ex-letter-diff" aria-label={`Answer: ${answer}`}>
      {[...answer].map((ch, k) => (
        <span
          key={k}
          className={given[k]?.toLowerCase() === ch.toLowerCase() ? "ok" : "no"}
          style={{ animationDelay: `${0.3 + k * 0.05}s` }}
        >
          {/* Each letter is its own box when it moves: a plain space would collapse. */}
          {ch === " " ? " " : ch}
        </span>
      ))}
    </span>
  );
}

/** A tile's word without its punctuation, for comparing with the answer ("rood." is "rood"). */
const bare = (w: string) => w.replace(/[.,!?;:"'«»]/g, "").toLowerCase();

/** Lower case, no spaces at the ends: for "how far off" a typed answer is. */
const norm = (x: string | null | undefined) => (x ?? "").trim().toLowerCase();

/** Letters to add, drop, change or swap to get from `a` to `b` (a swap counts once). */
function editDistance(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++)
    for (let j = 1; j <= b.length; j++) {
      const c = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + c);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
    }
  return d[a.length]![b.length]!;
}

const PRAISE = ["Nice", "Good", "Well done", "Yes", "Right"] as const;

/** The round speaker button next to Dutch text. */
function SpeakButton({
  onClick,
  label,
  word,
}: {
  onClick: () => void;
  label?: string;
  /** The Dutch word it says, which names it. */
  word?: string;
}) {
  const name = usePlayName(word);
  return (
    <button type="button" className="ex-say" onClick={onClick} aria-label={label} {...name.props}>
      <Volume2 size={15} aria-hidden />
      {name.parts}
    </button>
  );
}

/** Choices are Dutch words for the reverse and cloze exercises; English meanings otherwise. */
function dutchChoice(e: Exercise): boolean {
  return e.kind !== "meaning-choice";
}

export interface ExerciseProgressProps {
  done: number;
  /** The exercise the learner is on, from 1, as the count beside the bar says it. */
  at: number;
  total: number;
}

/** Thin session progress bar with an accessible label. */
export function ExerciseProgress({ done, at, total }: ExerciseProgressProps) {
  const share = total > 0 ? Math.min(1, done / total) : 0;
  return (
    <div
      className="ex-progress"
      role="progressbar"
      aria-label="Session progress"
      aria-valuemin={0}
      aria-valuemax={total}
      aria-valuenow={done}
      aria-valuetext={`${at} of ${total}`}
    >
      {/* The bar is drawn by scale (--p, 0 to 1), so it moves without laying out the page. */}
      <div className="ex-progress-bar" style={{ "--p": String(share) } as React.CSSProperties} />
    </div>
  );
}
