/**
 * A multiple-choice session (Lezen, Luisteren, KNM). Exam mode: timed, free navigation, no
 * feedback until you hand in, and you can leave it and go on later (exam/openExam.ts). Practice mode: instant feedback with an explanation.
 */
import { useBlocker } from "@tanstack/react-router";
import { ArrowLeft, ChevronLeft, ChevronRight, Pause, Play, RotateCcw } from "lucide-react";
import { type ReactNode, useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import {
  type ListeningFragment,
  type McGroup,
  type McQuestion,
  groupQuestions,
  missedVocab,
  optionOrder,
  scoreMc,
} from "@app/content";
import { normalizeKey } from "@app/core";
import { Button, Chip, Dialog, LessonFrame, LessonLine, cn, useMotion } from "@app/ui";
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
import { dutchVoiceAvailable } from "../../practice/speech.js";
import { useBackClose } from "../../shell/backStack.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { useNoMenus } from "../../shell/pages.js";
import {
  ExamClock,
  ScoreCard,
  TimeSaid,
  WordsToLearn,
  useRecordAttempt,
  useRecordKept,
} from "./shared.js";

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
  title: string;
  /** The session's name for a screen reader, "Lezen, set 2, mock exam". */
  label: string;
  limitMs: number;
  /** False: the learner took the mock exam without the timer. An open exam keeps its own choice. */
  timed: boolean;
  onExit: () => void;
  /** The result is on the screen, or a new round took its place. */
  onResult?: (shown: boolean) => void;
  /** Over the result, for a page without a way back of its own. */
  above?: ReactNode;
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

/** Under 5 seconds with the clock's own tick, so a closed app loses no more than that. */
const SAVE_EVERY = 4500;

function Round({
  part,
  mode,
  groups,
  setId,
  title,
  label,
  limitMs,
  timed,
  onExit,
  onResult,
  above,
  open,
  startMs,
  onRestart,
}: McSessionProps & {
  open: OpenExam | null;
  startMs: number;
  onRestart: () => void;
}) {
  const exam = mode === "exam";
  const screens = useMemo(() => screensOf(groups), [groups]);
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
      durationMs: clock.elapsed,
      missed: s.wrong,
      words: missedVocab(groups, s.wrong).map((w) => normalizeKey(w.lemma)),
    };
    if (exam) {
      // Kept first, then no longer open: an app that closes in between records it later.
      if (!keepAttempt(seed, attempt)) return taken();
      clearOpenExam(part, setId);
      recordExam.mutate();
    } else recordAttempt.mutate(attempt);
    over.current = true;
    leave.reset?.();
    onResult?.(true);
    setFinished(true);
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
      <div className="page page--narrow exam">
        {above}
        <McResults
          part={part}
          mode={mode}
          groups={groups}
          answers={at.answers}
          seed={seed}
          title={title}
          onRestart={() => {
            onResult?.(false);
            onRestart();
          }}
          onExit={onExit}
        />
      </div>
    );
  }
  const { index, answers, plays } = at;
  const screen = screens[index];
  if (!screen) return null;
  const answered = Object.keys(answers).length;
  const screenDone = screen.questions.every((q) => answers[q.id] !== undefined);
  const last = index === screens.length - 1;
  const unit = part === "knm" ? "Question" : part === "lezen" ? "Text" : "Fragment";
  // Play is the filled button of a fragment.
  const filled = part === "luisteren" ? "secondary" : "primary";

  return (
    <>
      <Frame
        label={label}
        place={`${unit} ${index + 1} of ${screens.length}`}
        screenKey={screen.key}
        share={index / screens.length}
        onClose={close}
        onEsc={guarded ? close : undefined}
        clock={{ ...clock, minutes: exam && !timed }}
        handIn={exam ? `Hand in (${answered}/${questions.length})` : "Finish"}
        onHandIn={finish}
      >
        {screen.group.kind === "text" ? (
          <article className="exam-paper" aria-label={screen.group.item.title} lang="nl">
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
          />
        ) : (
          <p className="exam-theme">
            <Chip>{screen.group.theme.title}</Chip>
          </p>
        )}

        <div className="exam-questions">
          {screen.questions.map((q, i) => (
            <QuestionBlock
              key={q.id}
              n={part === "knm" ? index + 1 : i + 1}
              question={q}
              order={optionOrder(q, seed)}
              chosen={answers[q.id]}
              reveal={!exam && answers[q.id] !== undefined}
              onChoose={(opt) => {
                if (!exam && now.current.answers[q.id] !== undefined) return;
                change({ answers: { ...now.current.answers, [q.id]: opt } });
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
            <Button variant={filled} onClick={finish}>
              {exam ? "Hand in" : "See results"}
            </Button>
          ) : (
            <Button
              variant={exam ? "ghost" : screenDone ? filled : "secondary"}
              onClick={() => change({ index: index + 1 })}
            >
              Next <ChevronRight size={16} aria-hidden />
            </Button>
          )}
        </div>
      </Frame>

      <Dialog
        open={asking || leave.status === "blocked"}
        onOpenChange={(isOpen) => {
          if (!isOpen) stay();
        }}
        alert
        look="0.5"
        title={timed ? "Leave the timed exam?" : "Leave the mock exam?"}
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

/** The session's own page, without the menus: a lesson's frame with the time and Hand in. */
function Frame({
  label,
  place,
  screenKey,
  share,
  onClose,
  onEsc,
  clock,
  handIn,
  onHandIn,
  children,
}: {
  label: string;
  /** "Text 2 of 8". */
  place: string;
  screenKey: string;
  share: number;
  onClose: () => void;
  onEsc: (() => void) | undefined;
  clock: { remaining: number | null; elapsed: number; minutes: boolean };
  handIn: string;
  onHandIn: () => void;
  children: ReactNode;
}) {
  useNoMenus();
  const moves = useMotion();
  const computer = useIsComputer(false);
  // A new text starts at its top, for the keyboard and a screen reader too.
  const content = useRef<HTMLDivElement>(null);
  useEffect(() => content.current?.focus({ preventScroll: true }), [screenKey]);
  const time = (
    <ExamClock
      remaining={clock.remaining}
      elapsed={clock.elapsed}
      minutes={clock.minutes && !computer}
    />
  );
  return (
    <LessonFrame
      label={label}
      contentKey={screenKey}
      onLeave={() => onEsc?.()}
      top={
        <>
          <h1 className="k-sr">{label}</h1>
          <LessonLine
            close="Close"
            onClose={onClose}
            bar={label}
            share={share}
            barText={place}
            moves={moves}
          >
            <span className="exam-place">{place}</span>
            {computer ? time : null}
            <button type="button" className="k-link k-link--sm exam-hand" onClick={onHandIn}>
              {handIn}
            </button>
          </LessonLine>
          {computer ? null : <div className="exam-time">{time}</div>}
          {clock.remaining === null ? null : <TimeSaid remaining={clock.remaining} />}
        </>
      }
    >
      <div className="exam-screen" ref={content} tabIndex={-1} role="group" aria-label={place}>
        {children}
      </div>
    </LessonFrame>
  );
}

function QuestionBlock({
  n,
  question,
  order,
  chosen,
  reveal,
  onChoose,
}: {
  n: number;
  question: McQuestion;
  order: number[];
  chosen: number | undefined;
  reveal: boolean;
  onChoose: (option: number) => void;
}) {
  const name = `q-${question.id}`;
  return (
    <fieldset className="exam-q">
      <legend className="exam-q-text" lang="nl">
        {n}. {question.q}
      </legend>
      <div className="ex-choices" role="radiogroup" aria-label={question.q}>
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
              disabled={reveal}
            />
            <span className="exam-letter" aria-hidden>
              {"ABCD"[k]}
            </span>
            <span lang="nl">{question.options[opt]}</span>
          </label>
        ))}
      </div>
      {reveal ? (
        <p className="exam-explain" role="status">
          <strong>{chosen === question.answer ? "Right." : "Not quite."}</strong> {question.explain}
        </p>
      ) : null}
    </fieldset>
  );
}

/** Plays a fragment with the Dutch voice; exam mode allows `limit` plays. */
function ListeningPlayer({
  fragment,
  limit,
  played,
  onPlayed,
  showTranscript,
}: {
  fragment: ListeningFragment;
  limit: number | null;
  /** Plays before this one was on the screen. */
  played: number;
  onPlayed: (plays: number) => void;
  showTranscript: boolean;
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
    <section className="exam-listen" aria-label="Listening fragment">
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
            variant="primary"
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

function McResults({
  part,
  mode,
  groups,
  answers,
  seed,
  title,
  onRestart,
  onExit,
}: {
  part: McSessionProps["part"];
  mode: "exam" | "practice";
  groups: McGroup[];
  answers: Record<string, number>;
  seed: string;
  title: string;
  onRestart: () => void;
  onExit: () => void;
}) {
  const questions = groupQuestions(groups);
  const score = scoreMc(part, questions, answers);
  const wrong = new Set(score.wrong);
  const words = missedVocab(groups, score.wrong);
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
    <div className="exam-results">
      <header className="exam-results-head">
        <p className="exam-eyebrow">{title}</p>
        <h2>Your result</h2>
      </header>
      <ScoreCard part={part} score={score} mode={mode} unit="questions" />

      {themes.length > 1 ? (
        <section aria-labelledby="exam-themes-h">
          <h2 id="exam-themes-h">By theme</h2>
          <ul className="exam-theme-list">
            {themes.map((t) => (
              <li key={t.id} data-weak={t.right / t.total < 0.6 || undefined}>
                <span>{t.title}</span>
                <span className="exam-muted">
                  {t.right} / {t.total}
                </span>
              </li>
            ))}
          </ul>
        </section>
      ) : null}

      <WordsToLearn words={words} />

      <section aria-labelledby="exam-review-h">
        <h2 id="exam-review-h">Review</h2>
        <ol className="exam-review">
          {groups.map((g) => {
            const qs = g.kind === "knm" ? g.questions : g.item.questions;
            return (
              <li key={g.kind === "knm" ? g.theme.id : g.item.id} className="exam-review-group">
                <details open={qs.some((q) => wrong.has(q.id))}>
                  <summary>
                    {g.kind === "knm"
                      ? g.theme.title
                      : g.kind === "text"
                        ? g.item.title
                        : g.item.context}{" "}
                    <span className="exam-muted">
                      {qs.filter((q) => !wrong.has(q.id)).length} / {qs.length}
                    </span>
                  </summary>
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
                          <span lang="nl">
                            {answers[q.id] === undefined ? "—" : q.options[answers[q.id]!]}
                          </span>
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
                </details>
              </li>
            );
          })}
        </ol>
      </section>

      <div className="exam-nav">
        <Button variant="ghost" onClick={onExit}>
          <ArrowLeft size={16} aria-hidden /> Back
        </Button>
        <Button variant="primary" onClick={onRestart} data-seed={seed}>
          <RotateCcw size={16} aria-hidden /> Try again
        </Button>
      </div>
    </div>
  );
}
