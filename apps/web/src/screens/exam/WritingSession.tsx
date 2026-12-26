/**
 * Schrijven: write first (exam mode: all tasks of a set against one clock, like the paper exam),
 * then check each answer with the checklist and the model answer. Optional AI feedback when a
 * provider is configured; the score is what you tick (AI verdicts tick task points for you).
 */
import { SettingsButton } from "../../shell/SettingsButton.js";
import { SETTINGS_PLACES } from "../../services/errors.js";
import { plural } from "../../format.js";
import { useMutation, useQuery } from "@tanstack/react-query";
import { ChevronLeft, ChevronRight, Sparkles } from "lucide-react";
import { useLayoutEffect, useRef, useState } from "react";
import { type WritingTask, countAnswerWords, examBank, scoreRubric } from "@app/content";
import { Button, Checkbox, Dialog, Input, PhoneSheet, Textarea } from "@app/ui";
import { readLocalJSON, writeLocalJSON } from "../../storage/local.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { useServices } from "../../services/context.js";
import type { ExamFeedback } from "../../services/examTypes.js";
import { errorText } from "../../services/errors.js";
import { useExamClock } from "../../exam/timer.js";
import { SessionFrame } from "./SessionFrame.js";
import {
  CheckEnd,
  CheckHead,
  Fold,
  GrammarLinks,
  LeaveDialog,
  ScoreCard,
  TimeUp,
  useLeaveQuestion,
  useRecordAttempt,
} from "./shared.js";

type Answer = { text: string; fields: string[] };

/** Checklist of one task: its own points, then the general rubric of its kind. */
function checklist(task: WritingTask): string[] {
  const rubric = examBank().schrijven.rubric;
  return [...task.points, ...(task.kind === "form" ? rubric.form : rubric.message)];
}

const hasWords = (a: Answer) => !!a.text.trim() || a.fields.some((f) => f.trim());

/** A form is answered once every field is filled. */
const isAnswered = (task: WritingTask, a: Answer) =>
  task.kind === "form" ? a.fields.every((f) => f.trim()) : hasWords(a);

/** What the question before Hand in says about the tasks that are not done. */
function openTasks(tasks: WritingTask[], answers: Record<string, Answer>): string {
  const open = tasks
    .map((t, i) => ({ n: i + 1, a: answers[t.id]!, done: isAnswered(t, answers[t.id]!) }))
    .filter((t) => !t.done);
  const line = (some: typeof open, one: string, more: string) =>
    some.length === 0
      ? []
      : [some.length === 1 ? `Task ${some[0]!.n} ${one}.` : `${some.length} tasks ${more}.`];
  return [
    ...line(
      open.filter((t) => hasWords(t.a)),
      "still has empty fields",
      "still have empty fields",
    ),
    ...line(
      open.filter((t) => !hasWords(t.a)),
      "has no answer yet",
      "have no answer yet",
    ),
  ].join(" ");
}

/** The answer as plain text (forms: "Label: value" lines), for AI feedback. */
function answerText(task: WritingTask, a: Answer): string {
  if (task.kind !== "form") return a.text;
  return (task.fields ?? []).map((f, i) => `${f.label}: ${a.fields[i] ?? ""}`).join("\n");
}

export function WritingSession({
  mode,
  tasks,
  setId,
  label,
  limitMs,
  onExit,
  onResult,
}: {
  mode: "exam" | "practice";
  tasks: WritingTask[];
  setId: string;
  /** The session's name for a screen reader, "Schrijven, set 1, mock exam". */
  label: string;
  limitMs: number;
  onExit: () => void;
  onResult: (shown: boolean) => void;
}) {
  // Answers are kept as a draft on this device (per set and mode) until the result is saved,
  // so Back, another tab or a closed app never loses them.
  const draftKey = `vuurtoren.exam.schrijven.${mode}.${setId}`;
  const [answers, setAnswersState] = useState<Record<string, Answer>>(() => {
    const kept = readLocalJSON(draftKey) as Record<string, Answer> | undefined;
    return Object.fromEntries(
      tasks.map((t) => {
        const a = kept?.[t.id];
        const blank = { text: "", fields: (t.fields ?? []).map(() => "") };
        return [t.id, a && typeof a.text === "string" && Array.isArray(a.fields) ? a : blank];
      }),
    );
  });
  const setAnswers = (update: (all: Record<string, Answer>) => Record<string, Answer>) =>
    setAnswersState((all) => {
      const next = update(all);
      writeLocalJSON(draftKey, next);
      return next;
    });
  // On a computer one task shows at a time, beside its answer. The others stay on the page, hidden,
  // so a window that changes size keeps what was typed and where. A phone shows them all.
  const computer = useIsComputer(false);
  const paged = computer && tasks.length > 1;
  // The task the learner is in. On a phone it is the one with the focus, and nothing moves.
  const [index, setIndex] = useState(0);
  // Previous and Next start a new screen. A window that changes size does not.
  const [turns, setTurns] = useState(0);
  const turnTo = (n: number) => {
    setIndex(n);
    setTurns(turns + 1);
  };
  // Hand in asks about the tasks that are not done.
  const [askingHand, setAskingHand] = useState(false);
  const [phase, setPhase] = useState<"write" | "check">("write");
  const [ticks, setTicks] = useState<Record<string, boolean[]>>({});
  const clock = useExamClock(mode === "exam" ? limitMs : null, phase === "write", () => {
    setTimeUp(true);
    handIn();
  });
  const [timeUp, setTimeUp] = useState(false);
  const [took, setTook] = useState(0);
  const recordAttempt = useRecordAttempt();
  /** The learner ticked a point, or the AI did. */
  const [checked, setChecked] = useState(false);
  const writing = phase === "write";
  const did = tasks.filter((t) => isAnswered(t, answers[t.id]!)).length;
  const written = tasks.some((t) => hasWords(answers[t.id]!));
  // Leaving asks first in a timed attempt with something written, and in the check until its score
  // is saved. The answers stay in the draft either way.
  const guarded = writing
    ? mode === "exam" && written
    : !recordAttempt.isSuccess && (checked || (mode === "exam" && written));
  const leave = useLeaveQuestion(guarded, onExit);

  // A window that changes size keeps the task, and the field with the focus, in sight.
  const wasPaged = useRef(paged);
  useLayoutEffect(() => {
    if (wasPaged.current === paged) return;
    wasPaged.current = paged;
    if (!writing) return;
    const task = document.getElementById(`${tasks[index]!.id}-h`)?.closest("section");
    const field = document.activeElement;
    if (task?.contains(field)) field!.scrollIntoView({ block: paged ? "nearest" : "center" });
    else if (!paged && index > 0) task?.scrollIntoView({ block: "start" });
  }, [paged, writing, tasks, index]);

  function handIn() {
    leave.stay();
    setAskingHand(false);
    setTook(clock.elapsed);
    // Pre-tick what can be checked automatically: every field filled, enough words.
    setTicks(
      Object.fromEntries(
        tasks.map((t) => {
          const a = answers[t.id]!;
          const list = checklist(t);
          return [
            t.id,
            list.map((item) =>
              t.kind === "form"
                ? /alle vakjes/i.test(item) && a.fields.every((f) => f.trim())
                : /genoeg woorden/i.test(item) && countAnswerWords(a.text) >= (t.minWords ?? 0),
            ),
          ];
        }),
      ),
    );
    onResult(true);
    setPhase("check");
  }

  const total = tasks.reduce((n, t) => n + checklist(t).length, 0);
  const ticked = Object.values(ticks).reduce((n, l) => n + l.filter(Boolean).length, 0);
  const score = scoreRubric("schrijven", ticked, total);

  // Saving or saved: the checklist is locked, so the stored score is the one on screen.
  const scoreLocked = recordAttempt.isPending || recordAttempt.isSuccess;
  const save = () => {
    recordAttempt.mutate(
      {
        part: "schrijven",
        mode,
        setId,
        correct: score.correct,
        total: score.total,
        passMark: score.passMark,
        durationMs: took,
        missed: tasks.flatMap((t) =>
          checklist(t)
            .map((_, i) => (ticks[t.id]?.[i] ? null : `${t.id}#${i}`))
            .filter((x): x is string => x !== null),
        ),
      },
      // Stored: the draft has done its work.
      { onSuccess: () => writeLocalJSON(draftKey, null) },
    );
  };

  const hand = mode === "exam" ? "Hand in" : paged ? "Check my answers" : "Check my answer";
  /** One task shows at a time, so this says when another one is not done. */
  const askHandIn = () => {
    if (paged && did < tasks.length) setAskingHand(true);
    else handIn();
  };

  return (
    <>
      <SessionFrame
        label={label}
        place={
          !writing && computer
            ? "Check your answers"
            : paged
              ? `Task ${index + 1} of ${tasks.length}`
              : plural(tasks.length, "task")
        }
        screenKey={`${phase}-${turns}`}
        share={writing ? (paged ? index / tasks.length : 0) : 1}
        onClose={leave.close}
        onEsc={guarded ? leave.close : undefined}
        clock={writing ? clock : undefined}
        handIn={
          !writing
            ? undefined
            : paged && mode === "exam"
              ? `${hand} (${did} of ${tasks.length})`
              : hand
        }
        onHandIn={askHandIn}
        checking={!writing}
      >
        {writing ? null : computer ? (
          <CheckHead label={label} timeUp={timeUp} />
        ) : (
          <>
            <PhoneSheet>
              <ScoreCard
                part="schrijven"
                score={score}
                mode={mode}
                unit="checklist points"
                timeUp={timeUp}
              />
            </PhoneSheet>
            {timeUp ? <TimeUp /> : null}
          </>
        )}

        {tasks.map((t, n) => (
          <TaskBlock
            key={t.id}
            n={n + 1}
            hidden={writing && computer && n !== index}
            computer={computer}
            task={t}
            answer={answers[t.id]!}
            phase={phase}
            ticks={ticks[t.id] ?? []}
            onEnter={() => {
              if (writing) setIndex(n);
            }}
            onAnswer={(a) => setAnswers((all) => ({ ...all, [t.id]: a }))}
            checklistLocked={scoreLocked}
            onTicks={(l) => {
              if (scoreLocked) return;
              setChecked(true);
              setTicks((all) => ({ ...all, [t.id]: l }));
            }}
          />
        ))}

        {writing ? (
          <div className={paged ? "exam-nav" : "exam-nav exam-nav--end"}>
            {paged ? (
              <Button variant="ghost" disabled={index === 0} onClick={() => turnTo(index - 1)}>
                <ChevronLeft size={16} aria-hidden /> Previous
              </Button>
            ) : null}
            {paged && index < tasks.length - 1 ? (
              <Button variant="primary" onClick={() => turnTo(index + 1)}>
                Next <ChevronRight size={16} aria-hidden />
              </Button>
            ) : (
              <Button variant="primary" onClick={askHandIn}>
                {hand}
              </Button>
            )}
          </div>
        ) : (
          <CheckEnd
            part="schrijven"
            attempt={recordAttempt}
            score={score}
            mode={mode}
            onSave={save}
            onExit={onExit}
            computer={computer}
          />
        )}
      </SessionFrame>

      <Dialog
        open={askingHand}
        onOpenChange={setAskingHand}
        alert
        look="0.5"
        title={mode === "exam" ? "Hand in your answers?" : "Check all tasks now?"}
        description={openTasks(tasks, answers)}
      >
        <div className="k-dialog-actions">
          <Button variant="ghost" data-dialog-cancel="" onClick={() => setAskingHand(false)}>
            Keep writing
          </Button>
          <Button variant="secondary" onClick={handIn}>
            {hand}
          </Button>
        </div>
      </Dialog>

      <LeaveDialog
        leave={leave}
        mode={mode}
        stay={writing ? "Keep writing" : "Stay"}
        description={
          writing
            ? "The clock stops and this attempt ends without a score. Your answers stay here as a draft for next time."
            : "Your score is not saved yet. Your answers stay here as a draft for next time."
        }
      />
    </>
  );
}

function TaskBlock({
  n,
  hidden,
  computer,
  task,
  answer,
  phase,
  ticks,
  checklistLocked,
  onEnter,
  onAnswer,
  onTicks,
}: {
  n: number;
  /** Another task is on the screen. */
  hidden: boolean;
  computer: boolean;
  task: WritingTask;
  answer: Answer;
  phase: "write" | "check";
  ticks: boolean[];
  checklistLocked: boolean;
  /** The focus came into the task. */
  onEnter: () => void;
  onAnswer: (a: Answer) => void;
  onTicks: (t: boolean[]) => void;
}) {
  const services = useServices();
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const [feedback, setFeedback] = useState<ExamFeedback | null>(null);
  const list = checklist(task);
  const words = countAnswerWords(answer.text);
  const ai = useMutation({
    mutationFn: () =>
      services.examFeedback({
        part: "schrijven",
        task: `${task.title}. ${task.situation}`,
        points: task.points,
        answer: answerText(task, answer),
        ...(task.minWords ? { minWords: task.minWords } : {}),
      }),
    onSuccess: (f) => {
      setFeedback(f);
      onTicks(
        list.map((_, i) =>
          i < task.points.length ? (f.points[i]?.ok ?? false) : (ticks[i] ?? false),
        ),
      );
    },
  });
  const locked = phase === "check";
  const points = (
    <fieldset key="points" className="exam-checklist">
      <legend>Check your answer</legend>
      {list.map((item, i) => (
        <Checkbox
          key={i}
          checked={ticks[i] ?? false}
          disabled={checklistLocked}
          onCheckedChange={(on) => {
            const next = list.map((_, k) => ticks[k] ?? false);
            next[i] = on;
            onTicks(next);
          }}
        >
          <span lang="nl">{item}</span>
        </Checkbox>
      ))}
    </fieldset>
  );
  const model = (
    <Fold key="model" className="exam-model" title="Model answer" open>
      {task.kind === "form" ? (
        <dl className="exam-model-form" lang="nl">
          {(task.fields ?? []).map((f) => (
            <div key={f.label}>
              <dt>{f.label}</dt>
              <dd>{f.model}</dd>
            </div>
          ))}
        </dl>
      ) : (
        <p className="exam-paper-body" lang="nl">
          {task.model}
        </p>
      )}
    </Fold>
  );

  return (
    <section
      className="exam-task"
      aria-labelledby={`${task.id}-h`}
      hidden={hidden}
      onFocus={onEnter}
    >
      <div className="exam-ask">
        <p className="exam-eyebrow">Task {n}</p>
        <h2 id={`${task.id}-h`} lang="nl">
          {task.title}
        </h2>
        <p className="exam-task-situation" lang="nl">
          {task.situation}
        </p>
        {task.kind !== "form" ? (
          <ul className="exam-task-points" lang="nl">
            {task.points.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : null}
      </div>

      <div className="exam-answer">
        {task.kind === "form" ? (
          <div className="exam-form" lang="nl">
            {(task.fields ?? []).map((f, i) =>
              f.sentence ? (
                <Textarea
                  key={f.label}
                  label={f.label}
                  rows={3}
                  value={answer.fields[i] ?? ""}
                  readOnly={locked}
                  onChange={(e) => {
                    const fields = [...answer.fields];
                    fields[i] = e.target.value;
                    onAnswer({ ...answer, fields });
                  }}
                />
              ) : (
                <Input
                  key={f.label}
                  label={f.label}
                  value={answer.fields[i] ?? ""}
                  readOnly={locked}
                  onChange={(e) => {
                    const fields = [...answer.fields];
                    fields[i] = e.target.value;
                    onAnswer({ ...answer, fields });
                  }}
                />
              ),
            )}
          </div>
        ) : (
          <>
            <Textarea
              label="Your text"
              rows={7}
              lang="nl"
              spellCheck={false}
              value={answer.text}
              readOnly={locked}
              onChange={(e) => onAnswer({ ...answer, text: e.target.value })}
            />
            <p
              className="exam-muted exam-wordcount"
              data-short={words < (task.minWords ?? 0) || undefined}
            >
              {plural(words, "word")}
              {task.minWords ? `, at least ${task.minWords}` : ""}
            </p>
          </>
        )}
      </div>

      {locked ? (
        <div className="exam-check">
          {/* On a computer the model answer stands beside the answer, before the points. */}
          {computer ? [model, points] : [points, model]}

          <GrammarLinks ids={task.grammar} />

          {status.data?.configured ? (
            <div className="exam-ai">
              <Button size="sm" onClick={() => ai.mutate()} busy={ai.isPending}>
                <Sparkles size={14} aria-hidden />{" "}
                {ai.isPending ? "Asking…" : feedback ? "Ask again" : "Get AI feedback"}
              </Button>
              {ai.isError ? (
                <p className="exam-error" role="alert">
                  {errorText(ai.error)}
                </p>
              ) : null}
              {feedback ? <FeedbackView feedback={feedback} /> : null}
            </div>
          ) : (
            <p className="exam-muted">
              With your AI key you also get feedback like an examiner's.{" "}
              <SettingsButton go={SETTINGS_PLACES.ai} />
            </p>
          )}
        </div>
      ) : null}
    </section>
  );
}

export function FeedbackView({ feedback }: { feedback: ExamFeedback }) {
  return (
    <div className="exam-feedback" aria-label="AI feedback">
      <p>{feedback.summary}</p>
      {feedback.points.length ? (
        <ul className="exam-feedback-points">
          {feedback.points.map((p) => (
            <li key={p.point} data-ok={p.ok || undefined}>
              <span lang="nl">{p.point}</span>: {p.ok ? "done" : "missing"}
              {p.note ? <span className="exam-muted">. {p.note}</span> : null}
            </li>
          ))}
        </ul>
      ) : null}
      {feedback.corrections.length ? (
        <ul className="exam-corrections">
          {feedback.corrections.map((c, i) => (
            <li key={i}>
              <s lang="nl">{c.wrong}</s> → <strong lang="nl">{c.right}</strong>{" "}
              <span className="exam-muted">{c.why}</span>
            </li>
          ))}
        </ul>
      ) : null}
      {feedback.improved ? (
        <Fold title="Corrected version">
          <p className="exam-paper-body" lang="nl">
            {feedback.improved}
          </p>
        </Fold>
      ) : null}
    </div>
  );
}
