/**
 * A multiple-choice session (Lezen, Luisteren, KNM). Exam mode: timed, free navigation, no
 * feedback until you hand in, and you can leave it and go on later (exam/openExam.ts). Practice mode: instant feedback with an explanation.
 */
import { useBlocker } from "@tanstack/react-router";
import { ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { type KeyboardEvent, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  type ListeningFragment,
  type McGroup,
  type McQuestion,
  examPartInfo,
  groupQuestions,
  missedVocab,
  optionOrder,
  scoreMc,
} from "@app/content";
import { normalizeKey } from "@app/core";
import { Button, Chip, Dialog, Mark, PhoneSheet, SectionHead, cn } from "@app/ui";
import {
  type McPart,
  type OpenExam,
  clearOpenExam,
  isHandedIn,
  keepAttempt,
  onTaken,
  openedBy,
  readOpenExam,
  saveOpenExam,
} from "../../exam/openExam.js";
import { useExamClock } from "../../exam/timer.js";
import { RATES, speakLines } from "../../exam/tts.js";
import { buzz, play as playSound, useSoundUnlock } from "../../practice/feel.js";
import { dutchVoiceAvailable } from "../../practice/speech.js";
import { useBackClose } from "../../shell/backStack.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { useNoMenus } from "../../shell/pages.js";
import { pct } from "../../format.js";
import { SessionFrame } from "./SessionFrame.js";
import { Fold, WordsToLearn, useRecordAttempt, useRecordKept } from "./shared.js";

/** Plays allowed per fragment in exam mode (practice: unlimited). */
const EXAM_PLAYS = 2;

interface Screen {
  key: string;
  group: McGroup;
  questions: McQuestion[];
}

/** One screen per text or fragment; KNM shows one question per screen. */
function screensOf(groups: readonly McGroup[]): Screen[] {
  return groups.flatMap((group): Screen[] =>
    group.kind === "knm"
      ? group.questions.map((q) => ({ key: q.id, group, questions: [q] }))
      : [{ key: group.item.id, group, questions: group.item.questions }],
  );
}

interface McSessionProps {
  part: McPart;
  mode: "exam" | "practice";
  groups: McGroup[];
  setId: string;
  /** The session's name for a screen reader, "Lezen, set 2, mock exam". */
  label: string;
  limitMs: number;
  /** False: the learner took the mock exam without the timer. An open exam keeps its own choice. */
  timed: boolean;
  onExit: () => void;
  /** The result is on the screen, or a new round took its place. */
  onResult?: (shown: boolean) => void;
}

const newId = () => `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

/** A session, from its start or from where a mock exam was left, and again after its result. */
export function McSession(p: McSessionProps) {
  const [open] = useState(() => (p.mode === "exam" ? readOpenExam(p.part, p.setId) : null));
  const [round, setRound] = useState(0);
  return (
    <Round
      key={round}
      {...p}
      timed={open?.timed ?? p.timed}
      open={round === 0 ? open : null}
      startMs={round === 0 ? (open?.elapsedMs ?? 0) : 0}
      onRestart={() => setRound(round + 1)}
    />
  );
}

/**
 * The text and the questions each scroll by themselves on a computer (exam.css). `data-more` says
 * that there is more under the edge, for the fade that shows it.
 */
function marksMore(el: HTMLElement | null) {
  if (!el || typeof ResizeObserver === "undefined") return;
  const mark = () =>
    el.toggleAttribute("data-more", el.scrollHeight - el.clientHeight - el.scrollTop > 6);
  const size = new ResizeObserver(mark);
  size.observe(el);
  const words = new MutationObserver(mark);
  words.observe(el, { childList: true, subtree: true });
  el.addEventListener("scroll", mark, { passive: true });
  return () => {
    size.disconnect();
    words.disconnect();
    el.removeEventListener("scroll", mark);
  };
}

/** A text has nothing in it to focus, so the keyboard scrolls the text itself where it is cut off. */
function scrollsByKey(el: HTMLElement | null) {
  if (!el || typeof ResizeObserver === "undefined") return;
  const stop = marksMore(el);
  const size = new ResizeObserver(() => {
    const cut =
      el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== "visible";
    if (cut) el.tabIndex = 0;
    else if (el !== document.activeElement) el.removeAttribute("tabindex");
  });
  size.observe(el);
  return () => {
    stop?.();
    size.disconnect();
  };
}

/** Under 5 seconds with the clock's own tick, so a closed app loses no more than that. */
const SAVE_EVERY = 4500;

function Round({
  part,
  mode,
  groups,
  setId,
  label,
  limitMs,
  timed,
  onExit,
  onResult,
  open,
  startMs,
  onRestart,
}: McSessionProps & {
  open: OpenExam | null;
  startMs: number;
  onRestart: () => void;
}) {
  const exam = mode === "exam";
  const computer = useIsComputer(false);
  // Practice sounds like a lesson. A mock exam says nothing before its end, so it has no sounds.
  useSoundUnlock(!exam);
  const screens = useMemo(() => screensOf(groups), [groups]);
  // In the order of the screens, so a question's place here is its number in the set.
  const questions = useMemo(() => groupQuestions(groups), [groups]);
  const [seed] = useState(() => open?.seed ?? newId());
  const [at, setAt] = useState({
    index: open?.index ?? 0,
    answers: open?.answers ?? {},
    plays: open?.plays ?? {},
    // Something was answered, played or stepped. Until then leaving keeps nothing.
    touched: open !== null && open.touched !== false,
  });
  // What is saved and handed in: also what was chosen since the last draw.
  const now = useRef(at);
  const [finished, setFinished] = useState(false);
  /** Handed in, left, or taken by another window: nothing is saved or recorded after it. */
  const over = useRef(false);
  const recordAttempt = useRecordAttempt();
  const recordExam = useRecordKept();
  const clock = useExamClock(exam && timed ? limitMs : null, !finished, undefined, 250, startMs);

  // One window has the exam: the one that opened it last.
  const [me] = useState(newId);
  const mine = useRef(false);
  const taken = () => {
    if (over.current) return;
    over.current = true;
    onExit();
  };
  const save = () => {
    if (!exam || over.current) return;
    const by = openedBy(part, setId);
    if (isHandedIn(seed) || (mine.current && by !== null && by !== me)) return taken();
    const { index, answers, plays, touched } = now.current;
    const elapsedMs = clock.elapsed;
    saveOpenExam(
      {
        ...{ part, setId, timed, seed, index, answers, plays, elapsedMs, savedAt: Date.now() },
        ...(touched ? {} : { touched }),
      },
      me,
    );
    // A storage that keeps nothing says nothing about other windows.
    mine.current = openedBy(part, setId) === me;
  };
  const change = (next: Partial<typeof at>) => {
    now.current = { ...now.current, ...next, touched: true };
    setAt(now.current);
    save();
  };
  const onSave = useEffectEvent(save);
  const onTakenNow = useEffectEvent(taken);
  const saves = Math.floor(clock.elapsed / SAVE_EVERY);
  useEffect(() => onSave(), [saves]);
  useEffect(() => {
    if (!exam) return;
    const listen = () => onSave();
    window.addEventListener("pagehide", listen);
    document.addEventListener("visibilitychange", listen);
    const stop = onTaken(part, setId, me, () => onTakenNow());
    return () => {
      window.removeEventListener("pagehide", listen);
      document.removeEventListener("visibilitychange", listen);
      stop();
    };
  }, [exam, part, setId, me]);

  // Leaving a mock exam asks: Close, Esc, Android's Back and the browser's.
  const guarded = exam && !finished && at.touched;
  const [asking, setAsking] = useState(false);
  // Questions with no answer, while Hand in asks about them.
  const [unanswered, setUnanswered] = useState<number | null>(null);
  const leave = useBlocker({
    shouldBlockFn: () => {
      if (!exam || finished || over.current) return false;
      if (now.current.touched) return true;
      // Nothing was done: it goes without a question, and nothing is left to continue.
      over.current = true;
      clearOpenExam(part, setId);
      return false;
    },
    enableBeforeUnload: false,
    withResolver: true,
  });

  function finish() {
    if (over.current) return;
    const { answers } = now.current;
    const s = scoreMc(part, questions, answers);
    const attempt = {
      part,
      mode,
      setId,
      correct: s.correct,
      total: s.total,
      passMark: s.passMark,
      // The time can run out while the device sleeps.
      durationMs: exam && timed ? Math.min(clock.elapsed, limitMs) : clock.elapsed,
      at: Date.now(),
      missed: s.wrong,
      words: missedVocab(groups, s.wrong).map((w) => normalizeKey(w.lemma)),
    };
    if (exam) {
      // Kept first, then no longer open: an app that closes in between records it later.
      if (!keepAttempt(seed, attempt)) return taken();
      clearOpenExam(part, setId);
      recordExam.mutate();
    } else {
      recordAttempt.mutate(attempt);
      if (Object.keys(answers).length > 0) playSound("done");
    }
    over.current = true;
    leave.reset?.();
    onResult?.(true);
    setFinished(true);
  }

  /** A mock exam with open questions asks first. When the time is up it does not. */
  function handIn() {
    const { answers } = now.current;
    const open = questions.filter((q) => answers[q.id] === undefined).length;
    if (exam && open > 0) setUnanswered(open);
    else finish();
  }

  const onTimeUp = useEffectEvent(finish);
  const timeUp = clock.remaining === 0;
  useEffect(() => {
    if (timeUp) onTimeUp();
  }, [timeUp]);

  const close = () => {
    if (guarded) setAsking(true);
    else onExit();
  };
  useBackClose(!finished, close);
  const stay = () => {
    setAsking(false);
    leave.reset?.();
  };
  const go = () => {
    save();
    if (over.current) return;
    over.current = true;
    if (leave.status === "blocked") leave.proceed?.();
    else onExit();
  };

  if (finished) {
    return (
      <McResults
        part={part}
        mode={mode}
        groups={groups}
        answers={at.answers}
        label={label}
        onRestart={() => {
          onResult?.(false);
          onRestart();
        }}
        onExit={onExit}
      />
    );
  }
  const { index, answers, plays } = at;
  const screen = screens[index];
  if (!screen) return null;
  const answered = Object.keys(answers).length;
  const screenDone = screen.questions.every((q) => answers[q.id] !== undefined);
  const last = index === screens.length - 1;
  const unit = part === "knm" ? "Question" : part === "lezen" ? "Text" : "Fragment";
  // Play is the filled button of a fragment. On a computer it stands beside the questions, and
  // Next is the filled one on every screen.
  const filled = part === "luisteren" && !computer ? "secondary" : "primary";

  return (
    <>
      <SessionFrame
        label={label}
        place={`${unit} ${index + 1} of ${screens.length}`}
        screenKey={screen.key}
        share={index / screens.length}
        onClose={close}
        onEsc={guarded ? close : undefined}
        clock={{ ...clock, minutes: exam && !timed }}
        handIn={
          exam
            ? `Hand in (${answered}${computer ? " of " : "/"}${questions.length})`
            : "See results"
        }
        onHandIn={handIn}
      >
        {screen.group.kind === "text" ? (
          <article
            key={screen.key}
            ref={scrollsByKey}
            className="exam-paper"
            aria-label={screen.group.item.title}
            lang="nl"
          >
            <h2 className="exam-paper-title">{screen.group.item.title}</h2>
            <div className="exam-paper-body">{screen.group.item.text}</div>
          </article>
        ) : screen.group.kind === "fragment" ? (
          <ListeningPlayer
            key={screen.key}
            fragment={screen.group.item}
            limit={exam ? EXAM_PLAYS : null}
            played={exam ? (plays[screen.key] ?? 0) : 0}
            onPlayed={(n) => {
              if (exam) change({ plays: { ...now.current.plays, [screen.key]: n } });
            }}
            showTranscript={!exam && screenDone}
            computer={computer}
          />
        ) : computer ? (
          <h2 className="exam-theme k-section-title" lang="nl">
            {screen.group.theme.title}
          </h2>
        ) : (
          <p className="exam-theme">
            <Chip>{screen.group.theme.title}</Chip>
          </p>
        )}

        <div className="exam-questions" key={`q-${screen.key}`} ref={marksMore}>
          {screen.questions.map((q) => (
            <QuestionBlock
              key={q.id}
              n={questions.indexOf(q) + 1}
              question={q}
              order={optionOrder(q, seed)}
              chosen={answers[q.id]}
              reveal={!exam && answers[q.id] !== undefined}
              practice={!exam}
              computer={computer}
              onChoose={(opt) => {
                if (!exam && now.current.answers[q.id] !== undefined) return;
                change({ answers: { ...now.current.answers, [q.id]: opt } });
                if (exam) return;
                const right = opt === q.answer;
                playSound(right ? "right" : "wrong");
                if (!right) buzz();
              }}
            />
          ))}
        </div>

        <div className="exam-nav">
          <Button
            variant="ghost"
            disabled={index === 0}
            onClick={() => change({ index: index - 1 })}
          >
            <ChevronLeft size={16} aria-hidden /> Previous
          </Button>
          {last ? (
            <Button variant={filled} onClick={handIn}>
              {exam ? "Hand in" : "See results"}
            </Button>
          ) : (
            <Button
              variant={computer ? "primary" : exam ? "ghost" : screenDone ? filled : "secondary"}
              onClick={() => change({ index: index + 1 })}
            >
              Next <ChevronRight size={16} aria-hidden />
            </Button>
          )}
        </div>
      </SessionFrame>

      <Dialog
        open={unanswered !== null}
        onOpenChange={(isOpen) => {
          if (!isOpen) setUnanswered(null);
        }}
        alert
        look="0.5"
        title="Hand in your answers?"
        description={
          unanswered === 1
            ? "1 question has no answer yet."
            : `${unanswered} questions have no answer yet.`
        }
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setUnanswered(null)}>
            Keep answering
          </Button>
          <Button variant="secondary" onClick={finish}>
            Hand in
          </Button>
        </div>
      </Dialog>

      <Dialog
        open={asking || leave.status === "blocked"}
        onOpenChange={(isOpen) => {
          if (!isOpen) stay();
        }}
        alert
        look="0.5"
        title="Leave the mock exam?"
        description={`Your answers so far are kept${timed ? ", and the time stops" : ""}. You can go on later.`}
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={stay}>
            Stay
          </Button>
          <Button variant="secondary" onClick={go}>
            Leave
          </Button>
        </div>
      </Dialog>
    </>
  );
}

function QuestionBlock({
  n,
  question,
  order,
  chosen,
  reveal,
  practice,
  computer,
  onChoose,
}: {
  n: number;
  question: McQuestion;
  order: number[];
  chosen: number | undefined;
  reveal: boolean;
  /** An answer is final at once. */
  practice: boolean;
  computer: boolean;
  onChoose: (option: number) => void;
}) {
  const name = `q-${question.id}`;
  // The questions scroll by themselves on a computer: the explanation of this answer comes into view.
  const why = useRef<HTMLParagraphElement>(null);
  const shown = useRef(reveal);
  useEffect(() => {
    if (reveal && !shown.current && computer) why.current?.scrollIntoView?.({ block: "nearest" });
    shown.current = reveal;
  }, [reveal, computer]);
  return (
    <fieldset className="exam-q">
      <legend className="exam-q-text" lang="nl">
        {n}. {question.q}
      </legend>
      <div
        className="ex-choices"
        role="radiogroup"
        aria-label={question.q}
        onKeyDown={practice ? walkOptions : undefined}
      >
        {order.map((opt, k) => (
          <label
            key={opt}
            className={cn(
              "ex-choice exam-option",
              reveal && opt === question.answer && "ex-choice--right",
              reveal && opt !== question.answer && opt === chosen && "ex-choice--wrong",
            )}
            data-chosen={chosen === opt || undefined}
          >
            <input
              type="radio"
              name={name}
              checked={chosen === opt}
              onChange={() => onChoose(opt)}
              // Not `disabled`: the focus stays where the answer was given.
              aria-disabled={reveal || undefined}
            />
            <span className="exam-letter" aria-hidden>
              {"ABCD"[k]}
            </span>
            <span lang="nl">{question.options[opt]}</span>
            {reveal && (opt === question.answer || opt === chosen) ? (
              <>
                <span className="k-sr">, {opt === question.answer ? "right" : "wrong"} answer</span>
                {computer ? <Mark right={opt === question.answer} /> : null}
              </>
            ) : null}
          </label>
        ))}
      </div>
      {reveal ? (
        <p className="exam-explain" role="status" ref={why}>
          <strong>{chosen === question.answer ? "Right." : "Not quite."}</strong> {question.explain}
        </p>
      ) : null}
    </fieldset>
  );
}

const STEPS: Record<string, number> = { ArrowDown: 1, ArrowRight: 1, ArrowUp: -1, ArrowLeft: -1 };

/**
 * A radio group answers on an arrow key, and an answer in practice is final. Here the arrows only
 * move between the options, and Space, Enter or a click answers.
 */
function walkOptions(e: KeyboardEvent<HTMLDivElement>) {
  const radios = [...e.currentTarget.querySelectorAll("input")];
  const at = radios.indexOf(e.target as HTMLInputElement);
  if (at < 0 || e.altKey || e.ctrlKey || e.metaKey) return;
  const step = STEPS[e.key];
  if (step === undefined && e.key !== "Enter") return;
  e.preventDefault();
  if (step === undefined) radios[at]!.click();
  else radios[(at + step + radios.length) % radios.length]!.focus();
}

/** Plays a fragment with the Dutch voice; exam mode allows `limit` plays. */
function ListeningPlayer({
  fragment,
  limit,
  played,
  onPlayed,
  showTranscript,
  computer,
}: {
  fragment: ListeningFragment;
  limit: number | null;
  /** Plays before this one was on the screen. */
  played: number;
  onPlayed: (plays: number) => void;
  showTranscript: boolean;
  computer: boolean;
}) {
  const [plays, setPlays] = useState(played);
  const [playing, setPlaying] = useState(false);
  const [line, setLine] = useState(-1);
  const [rate, setRate] = useState<number>(0.9);
  const [voice, setVoice] = useState<boolean | null>(null);
  const cancel = useRef<(() => void) | null>(null);

  useEffect(() => {
    let live = true;
    void dutchVoiceAvailable(1500).then((ok) => live && setVoice(ok));
    return () => {
      live = false;
      cancel.current?.();
    };
  }, []);

  const left = limit === null ? null : limit - plays;
  const play = () => {
    if (playing) {
      cancel.current?.();
      return;
    }
    if (left !== null && left <= 0) return;
    setPlays(plays + 1);
    onPlayed(plays + 1);
    setPlaying(true);
    const run = speakLines(fragment.lines, { rate, onLine: setLine });
    cancel.current = run.cancel;
    void run.done
      .catch(() => setVoice(false))
      .finally(() => {
        setPlaying(false);
        setLine(-1);
      });
  };

  return (
    <section className="exam-listen" ref={marksMore} aria-label="Listening fragment">
      <p className="exam-listen-context" lang="nl">
        {fragment.context}
      </p>
      {voice === false ? (
        <p className="exam-muted" role="status">
          This browser has no Dutch voice, so the fragment is shown as text.
        </p>
      ) : (
        <div className="exam-listen-controls">
          <Button
            variant={computer ? "secondary" : "primary"}
            onClick={play}
            disabled={voice === null || (!playing && left !== null && left <= 0)}
            aria-label={playing ? "Stop" : plays ? "Play again" : "Play"}
          >
            {playing ? (
              <Pause size={16} aria-hidden />
            ) : plays ? (
              <RotateCcw size={16} aria-hidden />
            ) : (
              <Play size={16} aria-hidden />
            )}
            {playing ? "Stop" : plays ? "Play again" : "Play"}
          </Button>
          <div className="exam-rates" role="group" aria-label="Speed">
            {RATES.map((r) => (
              <button
                key={r}
                type="button"
                className="exam-rate"
                aria-pressed={rate === r}
                onClick={() => setRate(r)}
                disabled={playing}
              >
                {r === 1 ? "1×" : `${r}×`}
              </button>
            ))}
          </div>
          <span className="exam-muted">
            {left === null ? `Played ${plays}×` : `${left} of ${limit} plays left`}
            {playing && line >= 0 ? `, ${fragment.lines[line]?.who ?? ""}` : ""}
          </span>
        </div>
      )}
      {showTranscript || voice === false ? <Transcript fragment={fragment} /> : null}
    </section>
  );
}

function Transcript({ fragment }: { fragment: ListeningFragment }) {
  return (
    <dl className="exam-transcript" lang="nl" aria-label="Transcript">
      {fragment.lines.map((l, i) => (
        <div key={i} className="exam-transcript-line">
          <dt>{l.who}</dt>
          <dd>{l.text}</dd>
        </div>
      ))}
    </dl>
  );
}

/** The result: the verdict, the score beside the pass mark, then what there is to look at. */
function McResults({
  part,
  mode,
  groups,
  answers,
  label,
  onRestart,
  onExit,
}: {
  part: McSessionProps["part"];
  mode: "exam" | "practice";
  groups: McGroup[];
  answers: Record<string, number>;
  label: string;
  onRestart: () => void;
  onExit: () => void;
}) {
  const questions = groupQuestions(groups);
  const score = scoreMc(part, questions, answers);
  const wrong = new Set(score.wrong);
  const words = missedVocab(groups, score.wrong);
  const { nl } = examPartInfo(part);
  const head = useRef<HTMLHeadingElement>(null);
  useEffect(() => head.current?.focus(), []);
  useNoMenus();
  const themes =
    part === "knm"
      ? groups.flatMap((g) =>
          g.kind === "knm"
            ? [
                {
                  id: g.theme.id,
                  title: g.theme.title,
                  total: g.questions.length,
                  right: g.questions.filter((q) => !wrong.has(q.id)).length,
                },
              ]
            : [],
        )
      : [];
  return (
    <div className="page page--narrow exam" data-look="0.5" data-end="">
      <div className="ld ld--sheet exam-results">
        <PhoneSheet>
          <div className="ld-top">
            <h1 className="page-title" tabIndex={-1} ref={head}>
              {score.passed ? "Likely pass" : "Not there yet"}
            </h1>
            <p className="exam-line">
              {label.startsWith(nl) ? (
                <>
                  <span lang="nl">{nl}</span>
                  {label.slice(nl.length)}
                </>
              ) : (
                label
              )}
            </p>
            <div className="ld-nums">
              <div>
                <b>{pct(score.ratio)}</b>
                <span>
                  your score, {score.correct} of {score.total} right
                </span>
              </div>
              <div>
                <b>{pct(score.total ? score.passMark / score.total : 0)}</b>
                <span>
                  the pass mark, about{" "}
                  <span className="exam-nw">
                    {score.passMark} of {score.total}
                  </span>
                </span>
              </div>
            </div>
            <p className="ld-small">
              The pass mark is an estimate. The official pass marks are not published.
              {mode === "practice" ? " Practice rounds are easier than the timed exam." : ""}
            </p>
          </div>
          <div className="ld-acts">
            <Button size="lg" onClick={onExit}>
              <span>
                Back to <span lang="nl">{nl}</span>
              </span>
            </Button>
            <Button size="lg" variant="primary" onClick={onRestart}>
              Try again
            </Button>
          </div>
        </PhoneSheet>

        <div className="ld-under">
          {themes.length > 1 ? (
            <section aria-labelledby="exam-themes-h" className="exam-section">
              <SectionHead id="exam-themes-h" title="By theme" />
              <ul className="exam-theme-list">
                {themes.map((t) => (
                  <li key={t.id} data-weak={t.right / t.total < 0.6 || undefined}>
                    <span lang="nl">{t.title}</span>
                    <span className="exam-muted">
                      {t.right} / {t.total}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ) : null}

          <Fold title="Your answers" line="Each question with the right answer">
            <ol className="exam-review">
              {groups.map((g) => {
                const qs = g.kind === "knm" ? g.questions : g.item.questions;
                return (
                  <li key={g.kind === "knm" ? g.theme.id : g.item.id} className="exam-review-group">
                    <Fold
                      open={qs.some((q) => wrong.has(q.id))}
                      title={
                        <span lang="nl">
                          {g.kind === "knm"
                            ? g.theme.title
                            : g.kind === "text"
                              ? g.item.title
                              : g.item.context}
                        </span>
                      }
                      line={`${qs.filter((q) => !wrong.has(q.id)).length} / ${qs.length}`}
                    >
                      {g.kind === "fragment" ? <Transcript fragment={g.item} /> : null}
                      {g.kind === "text" ? (
                        <div className="exam-paper-body exam-review-text" lang="nl">
                          {g.item.text}
                        </div>
                      ) : null}
                      <ul className="exam-review-qs">
                        {qs.map((q) => (
                          <li key={q.id} data-wrong={wrong.has(q.id) || undefined}>
                            <p lang="nl">{q.q}</p>
                            <p>
                              <span className="exam-muted">Your answer: </span>
                              {answers[q.id] === undefined ? (
                                "No answer"
                              ) : (
                                <span lang="nl">{q.options[answers[q.id]!]}</span>
                              )}
                            </p>
                            {wrong.has(q.id) ? (
                              <p>
                                <span className="exam-muted">Right answer: </span>
                                <span lang="nl">{q.options[q.answer]}</span>
                              </p>
                            ) : null}
                            <p className="exam-muted">{q.explain}</p>
                          </li>
                        ))}
                      </ul>
                    </Fold>
                  </li>
                );
              })}
            </ol>
          </Fold>

          <WordsToLearn words={words} />
        </div>
      </div>
    </div>
  );
}
