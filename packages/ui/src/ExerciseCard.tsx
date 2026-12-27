/**
 * One practice exercise, rendered by its interaction type (choice, gender, scramble, typed,
 * dictation) with keyboard shortcuts. Pure UI: the caller grades the answer and passes the
 * result back as `feedback`.
 *
 * Keys: 1-9 pick a choice (1 = de, 2 = het for gender) or place a tile, Enter submits /
 * continues, Backspace takes the last tile back, ? places the next tile. In a field ? is typed.
 * Holding a tile (or right-clicking it) shows what the word means; that counts as help.
 */
import { Snail, Volume2 } from "lucide-react";
import {
  type CSSProperties,
  type FormEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react";
import { type Exercise, meansTheSame } from "@app/core";
import type { MicPlace } from "./microphone.js";
import { SayIt } from "./SayIt.js";
import { cn } from "./cn.js";
import { Choices } from "./exercise/Choices.js";
import { Meet } from "./exercise/Meet.js";
import { Parts, useParts } from "./exercise/Parts.js";
import { Pairs } from "./exercise/Pairs.js";
import { Result } from "./exercise/Result.js";
import {
  lettersStyle,
  type Mode,
  ResultPlace,
  shortcutBlocked,
  SpeakButton,
} from "./exercise/shared.js";
import { besides, dutchQuestion, sentenceOf, spelledAs } from "./exercise/answered.js";
import { Built, Pool, useTiles } from "./exercise/Tiles.js";
import { Wire } from "./exercise/Wire.js";
import { ARRIVES } from "./ResultSheet.js";
import { useArmed } from "./useArmed.js";
import { type TextPart, WordText } from "./WordText.js";
import { useExerciseKeys } from "./exercise/useExerciseKeys.js";
import { AnswerField, AnswerFoot, HelpLink, SHEET_FIELD, Typed } from "./exercise/Typed.js";

export { shortcutBlocked };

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
  /** A wrong choice: one line with both words and their meanings. */
  line?: string;
  /** The answer moved the word up a rung; `first` when this device says so for the first time. */
  movedUp?: { rung: 2 | 3; first: boolean };
}

export interface ExerciseCardProps {
  /** The answer is being saved: the field and the tiles take no change. */
  saving?: boolean;
  exercise: Exercise;
  /** null while the learner is answering. */
  feedback: ExerciseFeedback | null;
  checking?: boolean;
  /** The answer that was submitted (kept for colouring the choice buttons). */
  submitted?: string | null;
  onSubmit: (s: ExerciseSubmit) => void;
  /** The typed text or the tiles changed. */
  onEdit?: () => void;
  onContinue: () => void;
  /** A new word's card: "I know it" before "Got it". */
  onKnown?: () => void;
  /** That word is marked known: the line, Undo and Continue stand in the buttons' place. */
  known?: { onUndo?: () => void };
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
  /** "Say this sentence": leave out this one, or all speaking of the lesson. */
  onSkip?: () => void;
  onSkipAll?: () => void;
  /** Said when speaking needs a server that is not there. */
  serverLine?: string;
  /** "Say this sentence" missed: the mic again, for the same sentence. */
  onTryAgain?: () => void;
  /** Say Dutch by itself: the word when it appears, the right answer after answering. */
  sayDutch?: boolean;
  /** A small sound: a tile placed, a pair matched. */
  onTick?: () => void;
  /** The not-quite sound, for a pair that doesn't match. */
  onMiss?: () => void;
  /** The sound of a right answer, for the last pair: the pairs send no answer that would play it. */
  onRight?: () => void;
  /** Said after a miss that comes back, for an exercise about a grammar topic. */
  topicBack?: string;
  /** "I said it right" was not saved: the panel says so, and the miss stays. */
  saveError?: string;
  /** Said the first time a word moves up to Write. */
  toWrite?: (word: string) => string;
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
  /** Where the app runs, for the line that says how to allow the microphone. */
  micPlace?: MicPlace;
  /** False: the card's own keys do nothing. Tab, Enter and typing stay as the browser has them. */
  keys?: boolean;
  /**
   * Takes the main button of a kind to the lesson's bottom bar; null when the card goes. It keeps
   * its identity from render to render. Without it the button stands under the answers. With
   * `result` it is the panel after an answer, which stands in the bar's place.
   */
  onFoot?: (foot: ReactNode, result?: boolean) => void;
}

/** After another word with the shown English, which is neither right nor wrong. */
const TRY_ANOTHER = "That word can mean the same. Try another one.";

/** From here on a sentence stands smaller on the sheet, so that it takes three lines at most. */
const LONG_SENTENCE = 110;
const LONG_ON_PHONE = 70;

/** The same for a sentence that is typed whole. */
const LONG_TYPED = 80;

/** And in a narrow lesson (parts.css). */
const MID_TYPED = 50;

/** Kinds whose prompt text is English (the rest show Dutch in the reading face). */
const ENGLISH_PROMPT = new Set(["word-choice", "scramble", "write"]);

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

/**
 * The prompt, with its "____" as a line. The line is as wide as the longest choice, so the picked
 * word that fills it moves nothing.
 */
function PromptText({
  id,
  text,
  dutch,
  word,
  choices = [],
  filled,
  article = false,
  field,
  lit,
  long = false,
  place,
  onWord,
  waits = false,
}: {
  id?: string | undefined;
  /** Answered, its words open their card. `alone`: the word is not in the sentence. */
  onWord?: ((form: string, el: HTMLElement, alone: boolean) => void) | undefined;
  /** They will, once it is answered. */
  waits?: boolean;
  /** On the sheet the right article comes in the place that the word keeps for it. */
  place?: { said: string | undefined; s: "right" | "wrong" | undefined } | undefined;
  /** A long sentence on the sheet. */
  long?: boolean;
  /** One word on the sheet is lit, and colored by its answer. */
  lit?: { s: "right" | "wrong" | undefined } | undefined;
  /** The answer's field, which stands for the blank, and its right answer. */
  field?: { answer: TextPart; draw: (words: ReactNode) => ReactNode } | undefined;
  /** de or het is asked: "…" stands where the article goes. */
  article?: boolean;
  text: string;
  dutch: boolean;
  /** The prompt is one word, which is set larger than a sentence. */
  word: boolean;
  choices?: readonly string[] | undefined;
  filled?: { word: string; right: boolean; form: (written: string) => string } | undefined;
}) {
  const wide = Math.max(0, ...choices.map((c) => c.length));
  const { sentence, verb, english } = besides(text);
  const blank = (word: ReactNode) => (
    <span
      className="ex-blank"
      style={wide ? ({ "--blank": `${wide}ch` } as CSSProperties) : undefined}
      {...(filled
        ? { "data-s": filled.right ? "right" : "wrong" }
        : { role: "img", "aria-label": "blank" })}
    >
      {filled ? <span className="ex-filled">{word}</span> : null}
    </span>
  );
  const span = (words: ReactNode) => <span>{words}</span>;
  const parts: TextPart[] = lit
    ? [
        {
          text,
          draw: (words) => (
            <mark className="k-lit" data-s={lit.s}>
              {words}
            </mark>
          ),
        },
      ]
    : [
        ...sentence.split("____").flatMap((t, i): TextPart[] => [
          ...(i === 0
            ? []
            : field
              ? [{ ...field.answer, draw: field.draw }]
              : [
                  {
                    text: filled?.word ?? "",
                    plain: !filled?.right,
                    form: filled?.form,
                    draw: blank,
                  },
                ]),
          { text: t, draw: span },
        ]),
        ...(verb ? [{ text: verb, draw: span }] : []),
        ...(english ? [{ text: english, plain: true, draw: span }] : []),
      ];
  return (
    <p
      id={id}
      className={cn("ex-prompt", word && "ex-prompt--word", dutch && "ex-dutch")}
      data-long={long || undefined}
      // Its words are buttons now: a name keeps them together for a screen reader.
      {...(onWord && !word ? { role: "group", "aria-label": "Sentence" } : {})}
      style={word ? lettersStyle(text) : undefined}
      lang={dutch ? "nl" : undefined}
    >
      {article && place ? (
        <span className="ex-article" aria-hidden>
          {place.said ? (
            <mark className="k-lit" data-s={place.s}>
              {place.said}
            </mark>
          ) : (
            "…"
          )}
        </span>
      ) : article ? (
        <span aria-hidden>… </span>
      ) : null}
      <WordText
        text={parts}
        waits={waits}
        onWord={onWord && ((form, el, part) => onWord(form, el, !!verb && part.text === verb))}
      />
    </p>
  );
}

/** One exercise: instruction, prompt, the answering control and, after answering, feedback. */
export function ExerciseCard({
  exercise: e,
  feedback,
  checking = false,
  saving = false,
  topicBack,
  saveError,
  onEdit,
  submitted,
  onSubmit,
  onContinue,
  onKnown,
  known,
  onSpeak,
  continueLabel = "Continue",
  onWord,
  topic,
  onHear,
  listenLive,
  micPlace = "browser",
  onSaidRight,
  onSkipSpeaking,
  onTryAgain,
  onSkip,
  onSkipAll,
  serverLine,
  sayDutch = false,
  onTick,
  onMiss,
  onRight,
  toWrite,
  comesBack = false,
  again = false,
  onAnother,
  streak = 0,
  motion = true,
  keys = true,
  onFoot,
}: ExerciseCardProps) {
  const mode = exerciseMode(e);
  const parts = useParts();
  const two = parts === "computer";
  const answered = feedback !== null;
  const [text, setText] = useState("");
  const [hints, setHints] = useState(0);
  // "Use it": the building blocks shown, and Help me start taken.
  const [blocksShown, setBlocksShown] = useState(false);
  const [starterUsed, setStarterUsed] = useState(false);
  const [picked, setPicked] = useState<number[]>([]);
  const missed = !!feedback && !feedback.correct;
  /** The speaker pulses while the card says something. */
  const [sounding, setSounding] = useState<{ text: string; slow: boolean } | null>(null);
  const saying = sounding !== null;
  const sayTimer = useRef<number | undefined>(undefined);
  const say = (text: string, rate?: number) => {
    if (!onSpeak) return;
    onSpeak(text, rate);
    setSounding({ text, slow: rate !== undefined });
    window.clearTimeout(sayTimer.current);
    sayTimer.current = window.setTimeout(() => setSounding(null), 1200);
  };
  useEffect(() => () => window.clearTimeout(sayTimer.current), []);
  const inputRef = useRef<HTMLInputElement & HTMLTextAreaElement>(null);
  const writingFeedback = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (e.kind === "use" && answered)
      writingFeedback.current?.scrollIntoView?.({ block: "nearest" });
  }, [e.kind, answered]);
  const cardRef = useRef<HTMLElement>(null);
  // The words come under the finger that answered: like the result, they take no press at first.
  const wordsFrom = useRef(Infinity);
  useLayoutEffect(() => {
    wordsFrom.current = answered ? performance.now() + ARRIVES : Infinity;
  }, [e.id, answered]);
  const armed = useArmed(wordsFrom);

  const choices = mode === "gender" ? (e.choices ?? ["de", "het"]) : (e.choices ?? []);
  const pieces = e.pieces ?? [];
  const {
    poolRef,
    builtRef,
    placeTile,
    takeBack,
    scrambleAnswer,
    nextTile,
    holdTimer,
    touch,
    peek,
  } = useTiles({
    e,
    mode,
    pieces,
    picked,
    setPicked,
    missed,
    answered,
    saving,
    motion,
    sayDutch,
    say,
    sayTimer,
    setHints,
    onWord,
    onTick,
  });
  // The other words with the shown English that were typed: each gets one more try, unsent.
  const [tried, setTried] = useState<readonly string[]>([]);
  const submit = (answer: string) => {
    if (answered) return;
    const other = meansTheSame(e, answer);
    if (other !== undefined && !tried.includes(other)) {
      setTried([...tried, other]);
      inputRef.current?.focus();
      inputRef.current?.select();
      return;
    }
    onSubmit({ answer, hintsUsed: hints });
  };
  // Letters can be revealed up to one short of the whole word; the last step gives up
  // (submitted empty, so it counts as not recalled and the answer is shown).
  const maxHints = Math.max(0, e.answer.length - 1);
  const lastStep = hints >= maxHints;
  const revealHint = () => {
    if (answered || checking || saving || e.kind === "use") return;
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
    // A Dutch word on its own is said as it appears (Settings → Cards and new words → Sound and
    // movement).
    else if (
      sayDutch &&
      (e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "meet" || e.kind === "say")
    )
      say(e.prompt.text);
  }, [e.id]);

  useEffect(() => {
    if (!answered && (mode === "typed" || mode === "dictation")) inputRef.current?.focus();
  }, [e.id, answered, mode]);

  const edited = useEffectEvent(() => onEdit?.());
  useEffect(() => edited(), [text, picked]);

  // A check that ended without a result leaves the learner in the field (sending blurred it).
  const wasChecking = useRef(checking);
  useEffect(() => {
    if (wasChecking.current && !checking && !answered)
      inputRef.current?.focus({ preventScroll: true });
    wasChecking.current = checking;
  }, [checking, answered]);

  // The Dutch that is shown after answering: the whole sentence when there is one.
  const resultDutch =
    e.kind === "scramble" || e.kind === "dictation" || e.kind === "listen-build"
      ? e.answer
      : e.kind === "meaning-choice"
        ? e.prompt.text
        : e.kind === "use"
          ? (feedback?.better ?? submitted ?? e.answer)
          : e.kind === "gender"
            ? `${e.answer} ${e.prompt.text}`
            : // On a computer its sentence opens with a link in the panel.
              two && e.kind === "word-choice"
              ? e.answer
              : (e.prompt.sentence ?? e.answer);
  const spoken = resultSpoken(e, resultDutch);
  const resultSpeech = spoken.text;
  useExerciseKeys({
    on: keys,
    e,
    mode,
    answered,
    right: !!feedback?.correct,
    checking,
    cardRef,
    onContinue,
    onSpeak,
    onSkipSpeaking,
    resultSpeech,
    text,
    submit,
    choices,
    pieces,
    picked,
    placeTile,
    nextTile,
    takeBack,
    scrambleAnswer,
  });

  const onTypedSubmit = (ev: FormEvent) => {
    ev.preventDefault();
    if (!checking && text.trim()) {
      if (e.kind === "use") inputRef.current?.blur();
      submit(text.trim());
    }
  };

  const said = feedback ? (feedback.correct ? "right" : "wrong") : undefined;
  // A blank that was filled wrong shows the wrong word, which is not joined to the right answer.
  const wire = two && (!missed || mode === "gender" || e.kind === "meaning-choice");
  const dutchPrompt = !ENGLISH_PROMPT.has(e.kind);
  // One blank takes the field. Two words (the perfect tense) are typed in one field under them.
  // Outside a lesson's frame it stands under the sentence: its look there is the frame's.
  const inSentence =
    !!onFoot && mode === "typed" && e.kind !== "use" && e.prompt.text.split("____").length === 2;
  // On a computer the answer is made on the sheet, and what it is about stands under the line.
  const onSheet = two && (mode === "scramble" || mode === "dictation" || mode === "typed");
  const ownSentence = onSheet && e.kind === "use";
  const aboutId = useId();
  const askId = useId();
  const questionId = useId();
  const englishId = useId();
  const hintId = useId();
  /** Opens a word of the answered question, with the sentence that it stands in. */
  const opensIn = (sentence: string) =>
    answered && onWord ? (form: string, el: HTMLElement) => onWord(form, sentence, el) : undefined;
  const given = submitted ?? text;
  const answerIn = sentenceOf(e, feedback?.correct && mode === "typed" ? given : undefined);
  /** The sentence of the question: a word that stands alone in it may have one of its own. */
  const askedIn =
    e.kind === "meaning-choice" || mode === "gender"
      ? (e.prompt.sentence ?? resultDutch)
      : e.kind === "separable" || e.kind === "use"
        ? e.prompt.text
        : answerIn;
  /** The typed answer, when it is right. Your own sentence is one too, until a better one comes. */
  const typedRight =
    onWord && feedback && !feedback.better && (feedback.correct || e.kind === "use");
  const typedWords: TextPart = {
    text: typedRight ? text : "",
    plain: !typedRight,
    form: e.kind === "use" ? undefined : spelledAs(e.answer),
  };
  const fieldProps = {
    inputRef,
    text,
    setText,
    answered,
    checking,
    saving,
    words:
      typedWords.text && !inSentence ? (
        <WordText text={[typedWords]} onWord={opensIn(e.kind === "use" ? given : answerIn)} />
      ) : undefined,
  };
  // The helps of your own sentence are words, and no letters of the one that is asked.
  const hintText =
    hints > 0 && e.kind !== "use"
      ? `${e.answer.slice(0, hints)}${hints < e.answer.length ? "…" : ""}`
      : "";
  // A Dutch word on its own can be heard before answering; a sentence only after (it would
  // give the answer away).
  const sayFirst =
    (e.kind === "meaning-choice" || e.kind === "gender" || e.kind === "say") && onSpeak;
  /** What that says. On a computer it has the article once that stands before the noun. */
  const onSheetWord = two && answered && e.kind === "gender" ? resultSpeech : e.prompt.text;
  // After answering, the right Dutch is said (Settings → Cards and new words → Sound and movement).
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

  const hears = e.kind === "listen-build" || mode === "dictation";
  const speaker = (
    <button
      type="button"
      className="ex-say"
      data-quiet={sounding?.slow || undefined}
      onClick={() => say(e.prompt.speak ?? e.answer)}
      aria-label="Play the sentence"
    >
      <Volume2 size={18} aria-hidden />
    </button>
  );
  const spaceKey = (
    <kbd className="ex-key ex-space-key" aria-hidden>
      Space
    </kbd>
  );
  /**
   * Under the line: the word to use, the English that the answer is made from or that the sentence
   * to say means, and the hint in words.
   */
  const under = onSheet || (two && mode === "say");
  const english = !under
    ? null
    : e.kind === "write" || e.kind === "scramble"
      ? e.prompt.text
      : englishLine;
  const about =
    ownSentence || english || (under && e.prompt.hint) ? (
      <div className="ex-about" id={aboutId}>
        {ownSentence ? (
          <div className="ex-about-word">
            <b className="ex-dutch" lang="nl">
              <WordText text={e.prompt.text} onWord={opensIn(e.prompt.text)} />
            </b>
            {onSpeak ? (
              <SpeakButton onClick={() => say(e.prompt.text)} word={e.prompt.text} />
            ) : null}
          </div>
        ) : null}
        {english ? <p className="ex-en">{english}</p> : null}
        {e.prompt.hint ? <p className="ex-hint">{e.prompt.hint}</p> : null}
      </div>
    ) : null;
  // What describes the field: the task, the question and the hint. What is written from hearing has
  // the task alone. A sentence with a blank stands once more, hidden, with the blank as a word: its
  // line is not read, and a field that stands in it can't be described by it.
  const blank = e.prompt.text.includes("____");
  const promptShown = mode === "typed" && !(onSheet && (e.kind === "write" || ownSentence));
  const describedBy = [
    askId,
    promptShown && questionId,
    about && aboutId,
    !under && englishLine && englishId,
    !under && e.prompt.hint && hintId,
  ]
    .filter(Boolean)
    .join(" ");
  const sheetField =
    onSheet && mode !== "scramble" && !inSentence ? (
      <AnswerField
        {...fieldProps}
        form={`ex-form-${e.id}`}
        className={SHEET_FIELD}
        // Your own sentence can be better, and is not colored as a mistake.
        state={ownSentence && said === "wrong" ? undefined : said}
        describedBy={describedBy}
        // One size from the start, so nothing changes as it gets longer.
        {...(ownSentence ? { tall: true, long: true } : {})}
        {...(mode === "dictation" || e.kind === "write"
          ? {
              tall: true,
              ...(mode === "dictation" ? { label: "The Dutch sentence" } : {}),
              long: e.answer.length > LONG_TYPED,
              mid: e.answer.length > MID_TYPED && e.answer.length <= LONG_TYPED,
            }
          : {})}
      />
    ) : null;
  const built =
    mode === "scramble" ? (
      <Built
        e={e}
        builtRef={builtRef}
        picked={picked}
        pieces={pieces}
        missed={missed}
        answered={answered}
        motion={motion}
        takeBack={takeBack}
        sheet={onSheet}
        onWord={onWord}
      />
    ) : null;
  const pool =
    mode === "scramble" ? (
      <Pool
        poolRef={poolRef}
        picked={picked}
        pieces={pieces}
        answered={answered}
        placeTile={placeTile}
        holdTimer={holdTimer}
        touch={touch}
        peek={peek}
      />
    ) : null;

  const help = (
    <HelpLink
      e={e}
      mode={mode}
      nextTile={nextTile}
      revealHint={revealHint}
      lastStep={lastStep}
      blocksShown={blocksShown}
      starterUsed={starterUsed}
      setBlocksShown={setBlocksShown}
      setStarterUsed={setStarterUsed}
      setHints={setHints}
      setText={setText}
      inputRef={inputRef}
      saving={saving}
    />
  );

  if (mode === "meet")
    return (
      <Meet
        e={e}
        saying={saying}
        missed={missed}
        cardRef={cardRef}
        onSpeak={onSpeak}
        known={known}
        checking={checking}
        onKnown={onKnown}
        onContinue={onContinue}
        onFoot={onFoot}
        parts={parts}
      />
    );
  if (mode === "pairs")
    return (
      <section
        className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
        aria-label="Exercise"
        ref={cardRef}
      >
        <Pairs
          ask={<h2 className="ex-ask">{e.instruction}</h2>}
          parts={parts}
          pairs={e.pairs ?? []}
          onDone={onContinue}
          onSay={sayDutch ? onSpeak : undefined}
          onTick={onTick}
          onMiss={onMiss}
          onRight={onRight}
          onFoot={onFoot}
        />
      </section>
    );

  return (
    <section
      className={cn("ex-card", saying && "ex-card--saying", missed && "ex-card--missed")}
      aria-label="Exercise"
      ref={cardRef}
      onPointerDownCapture={armed.onPointerDownCapture}
      onClickCapture={(ev) => {
        const took = armed.take();
        if (took || !answered || !(ev.target as Element).closest("[data-word]")) return;
        ev.preventDefault();
        ev.stopPropagation();
      }}
    >
      <Parts
        parts={parts}
        ask={
          <>
            {again ? <p className="ex-back ex-again">↻ Missed earlier</p> : null}
            <h2 className="ex-ask" id={askId}>
              {e.instruction === "de or het?" ? (
                <>
                  <span lang="nl">de</span> or <span lang="nl">het</span>?
                </>
              ) : (
                e.instruction
              )}
            </h2>
          </>
        }
        question={
          <>
            {onSheet && mode === "scramble" ? (
              built
            ) : onSheet && mode === "dictation" ? (
              <div className="ex-hear">
                {speaker}
                {sheetField}
              </div>
            ) : onSheet && (e.kind === "write" || ownSentence) ? (
              sheetField
            ) : hears ? (
              <div className="ex-hear">
                {speaker}
                {mode === "dictation" ? (
                  <span className="ex-hear-line">Press the speaker to hear it again.</span>
                ) : null}
                <button
                  type="button"
                  className="ex-say ex-say--slow"
                  data-quiet={(sounding && !sounding.slow) || undefined}
                  onClick={() => say(e.prompt.speak ?? e.answer, 0.6)}
                  aria-label="Play it slowly"
                  title="Slowly"
                >
                  <Snail size={18} aria-hidden />
                </button>
                {spaceKey}
              </div>
            ) : e.kind === "scramble" ? (
              // The English to build from, as small as under any other question.
              e.prompt.text ? (
                <p className="ex-en">{e.prompt.text}</p>
              ) : null
            ) : (
              <div className="ex-prompt-row">
                {sayFirst ? (
                  <SpeakButton
                    onClick={() => onSpeak(onSheetWord)}
                    {...(e.kind === "say" ? { label: "Play the sentence" } : { word: onSheetWord })}
                  />
                ) : null}
                <PromptText
                  id={promptShown && !blank ? questionId : undefined}
                  text={e.prompt.text}
                  dutch={dutchPrompt}
                  article={mode === "gender"}
                  field={
                    inSentence
                      ? {
                          answer: typedWords,
                          draw: (words) => (
                            <AnswerField
                              {...fieldProps}
                              form={`ex-form-${e.id}`}
                              className="ex-blank-field"
                              label="The missing word"
                              state={said}
                              describedBy={describedBy}
                              words={words}
                            />
                          ),
                        }
                      : undefined
                  }
                  word={
                    e.kind === "meaning-choice" ||
                    e.kind === "gender" ||
                    e.kind === "word-choice" ||
                    (parts === "phone" && e.kind === "use")
                  }
                  choices={e.choices}
                  waits={!!onWord && (blank || e.kind === "say")}
                  onWord={
                    answered && onWord && dutchPrompt && dutchQuestion(e)
                      ? (form, el, alone) => onWord(form, alone ? form : askedIn, el)
                      : undefined
                  }
                  lit={two && e.kind === "meaning-choice" ? { s: said } : undefined}
                  place={two ? { said: answered ? e.answer : undefined, s: said } : undefined}
                  long={!!parts && e.prompt.text.length > (two ? LONG_SENTENCE : LONG_ON_PHONE)}
                  filled={
                    mode === "choice" && feedback && submitted
                      ? {
                          word: submitted,
                          right: feedback.correct,
                          form: spelledAs(e.answer),
                        }
                      : undefined
                  }
                />
                {sayFirst ? spaceKey : null}
              </div>
            )}
            {onSheet && mode === "typed" && e.kind !== "write" && !ownSentence ? sheetField : null}
            {englishLine && !under ? (
              <p className="ex-en" id={englishId}>
                {englishLine}
              </p>
            ) : null}
            {e.prompt.hint && !under ? (
              <p className="ex-hint" id={hintId}>
                {e.prompt.hint}
              </p>
            ) : null}
            {promptShown && blank ? (
              <span id={questionId} hidden>
                {e.prompt.text.replaceAll("____", "blank")}
              </span>
            ) : null}
          </>
        }
        answers={
          <>
            {mode === "choice" || mode === "gender" ? (
              <>
                <Choices
                  e={e}
                  mode={mode}
                  choices={choices}
                  answered={answered}
                  submitted={submitted}
                  submit={submit}
                  onSpeak={onSpeak}
                  say={say}
                  saying={sounding?.text}
                  motion={motion}
                  two={two}
                  onWord={onWord}
                />
                {wire && feedback ? (
                  <Wire from=".ex-q :is(.k-lit, .ex-blank)" to=".ex-choice--right" tone="right" />
                ) : null}
              </>
            ) : null}

            {about}
            {onSheet && hears ? (
              <div className="ex-hear">
                {e.kind === "listen-build" ? speaker : null}
                <button
                  type="button"
                  className="k-link ex-slow"
                  onClick={() => say(e.prompt.speak ?? e.answer, 0.6)}
                >
                  Play slowly
                </button>
                {e.kind === "listen-build" ? spaceKey : null}
              </div>
            ) : null}
            {onSheet ? (
              pool
            ) : mode === "scramble" ? (
              <div className="ex-scramble">
                {built}
                {pool}
              </div>
            ) : null}

            {mode === "say" && !answered ? (
              <SayIt
                onHear={onHear}
                live={listenLive}
                onHeard={(heard) => submit(heard)}
                micPlace={micPlace}
                {...(onSkip ? { onSkip } : {})}
                {...((onSkipAll ?? onSkipSpeaking)
                  ? { onSkipAll: onSkipAll ?? onSkipSpeaking! }
                  : {})}
                {...(serverLine ? { serverLine } : {})}
                {...(onFoot ? { onFoot } : {})}
              />
            ) : null}

            {mode === "typed" || mode === "dictation" ? (
              <Typed
                {...fieldProps}
                describedBy={describedBy}
                e={e}
                onTypedSubmit={onTypedSubmit}
                // The result shows the whole answer.
                hintText={onSheet && answered ? "" : hintText}
                // On a computer the result stands there, so the question keeps its place.
                blocksShown={blocksShown && !(two && answered)}
                inQuestion={inSentence || onSheet}
              />
            ) : null}
            {e.kind === "cloze-typed" && !answered ? (
              <>
                {tried.length ? (
                  <p className="ex-note" aria-hidden>
                    {TRY_ANOTHER}
                  </p>
                ) : null}
                {/* There from the start, so a screen reader hears each line that comes in it. */}
                <span className="k-sr" role="status">
                  {tried.length ? <span key={tried.length}>{TRY_ANOTHER}</span> : null}
                </span>
              </>
            ) : null}
            {!answered && (mode === "scramble" || mode === "typed" || mode === "dictation") ? (
              <>
                {two ? null : help}
                <AnswerFoot
                  e={e}
                  mode={mode}
                  picked={picked}
                  submit={submit}
                  scrambleAnswer={scrambleAnswer}
                  checking={checking}
                  text={text}
                  onFoot={onFoot}
                  help={two ? help : undefined}
                  two={two}
                />
              </>
            ) : null}

            {feedback ? (
              <ResultPlace onFoot={onFoot}>
                <Result
                  e={e}
                  feedback={feedback}
                  mode={mode}
                  streak={streak}
                  submitted={submitted}
                  writingFeedback={writingFeedback}
                  onSpeak={onSpeak}
                  say={say}
                  spoken={spoken}
                  resultDutch={resultDutch}
                  onWord={onWord}
                  comesBack={comesBack}
                  topic={topic}
                  topicBack={topicBack}
                  toWrite={toWrite}
                  saveError={saveError}
                  onTryAgain={onTryAgain}
                  onSaidRight={onSaidRight}
                  onAnother={onAnother}
                  onContinue={onContinue}
                  continueLabel={continueLabel}
                  motion={motion}
                  keys={keys}
                  two={two}
                  englishShown={two && e.prompt.translation === (under ? english : englishLine)}
                />
              </ResultPlace>
            ) : null}
          </>
        }
      />
    </section>
  );
}
