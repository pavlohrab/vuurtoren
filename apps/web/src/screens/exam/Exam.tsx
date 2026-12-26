/**
 * /exam: the five parts of the A2 inburgeringsexamen with your best mock exam of each. The
 * official facts, the date they were checked and the links are folded under "About the exam". On a
 * computer the sheet offers the next set.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, ChevronRight, ExternalLink } from "lucide-react";
import { A2_EXAM, type ExamPart, examPartInfo } from "@app/content";
import {
  ComputerFrameContext,
  Lit,
  NextUp,
  NoticeLine,
  PageSheet,
  RowLink,
  Skeleton,
} from "@app/ui";
import { useContext, useEffect } from "react";
import { currentDevice } from "../../platform/index.js";
import { NO_VOICE_BROWSER, useDutchVoice } from "../../practice/speech.js";
import { useServices } from "../../services/context.js";
import { rememberPart } from "../../services/todayFacts.js";
import type { ExamAttemptRecord } from "../../services/examTypes.js";
import { errorText } from "../../services/errors.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { pct, plural } from "../../format.js";
import { recordKept } from "../../exam/openExam.js";
import { NextWaits } from "../practice/PracticeNext.js";
import { usePlace } from "../practice/usePlace.js";
import { firstQuestion, freshSet, nextExam, nextStep, setState } from "./examSets.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import "./exam.css";

export function useExamAttempts() {
  const services = useServices();
  return useQuery({
    queryKey: ["exam", "attempts"],
    queryFn: async () => {
      // One handed in as the app closed counts too. If it can't be saved now, it waits.
      await recordKept(services).catch(() => undefined);
      return services.examAttempts();
    },
    staleTime: 30_000,
  });
}

export interface PartProgress {
  attempts: number;
  /** Best mock-exam share, null when no mock exam was taken. */
  bestExam: number | null;
  last: ExamAttemptRecord | null;
}

/** Progress of one part from the attempts list. */
export function partProgress(attempts: readonly ExamAttemptRecord[], part: ExamPart): PartProgress {
  const mine = attempts.filter((a) => a.part === part);
  const exams = mine.filter((a) => a.mode === "exam" && a.total > 0);
  return {
    attempts: mine.length,
    bestExam: exams.length ? Math.max(...exams.map((a) => a.correct / a.total)) : null,
    last: mine.at(-1) ?? null,
  };
}

export const checkedDate = (iso: string) =>
  new Date(`${iso}T12:00:00`).toLocaleDateString("en-GB", {
    day: "numeric",
    month: "long",
    year: "numeric",
  });

/** Listening reads its fragments aloud with the system's Dutch voice. */
export function NoDutchVoice() {
  return (
    <p className="k-hint" role="note">
      Listening needs a Dutch voice. Add one in your system&rsquo;s settings and open Vuurtoren
      again.
    </p>
  );
}

/** The results could not be read: said once, with a way to try again. */
export function ResultsError({ attempts }: { attempts: ReturnType<typeof useExamAttempts> }) {
  const computer = useContext(ComputerFrameContext);
  if (!attempts.isError) return null;
  if (computer)
    return <ErrorNotice error={attempts.error} onRetry={() => void attempts.refetch()} />;
  return (
    <NoticeLine
      tone="problem"
      action={{ label: "Try again", onAct: () => void attempts.refetch() }}
    >
      {errorText(attempts.error)}
    </NoticeLine>
  );
}

/** How a part went: the best mock exam, else how often it was practiced. */
function partState({ bestExam, attempts }: PartProgress): string {
  if (bestExam !== null) return `Best mock ${pct(bestExam)}`;
  return attempts ? `Practiced ${plural(attempts, "time")}` : "Not started";
}

/** The next set, with its first question. `attempts` is undefined when they can't be read. */
function ExamNext({
  attempts,
  noVoice,
}: {
  attempts: readonly ExamAttemptRecord[] | undefined;
  noVoice: boolean;
}) {
  const { part, set, started } = nextExam(attempts ?? [], noVoice ? "luisteren" : null);
  const mine = (attempts ?? []).filter((a) => a.part === part);
  const modes =
    started || nextStep(mine, part).mock
      ? (["practice", "exam"] as const)
      : (["exam", "practice"] as const);
  return (
    <NextUp
      name={
        <span id="exam-next">
          <span lang="nl">{examPartInfo(part).nl}</span>, set {set}
        </span>
      }
      state={attempts || started ? setState(mine, set, started) : undefined}
      line={<Lit {...firstQuestion(part, set)} />}
      action={modes.map((mode, i) => (
        <Link
          key={mode}
          to="/exam/$part"
          params={{ part }}
          search={{ mode, set: String(set) }}
          className={`k-btn k-btn--lg k-btn--${i ? "primary" : "secondary"}`}
          aria-describedby="exam-next"
          onClick={() => freshSet(part, set, mode)}
        >
          {mode === "practice" ? "Practice" : started ? "Continue the mock exam" : "Mock exam"}
        </Link>
      ))}
    />
  );
}

export function Exam() {
  usePageHeader("Exam");
  useEffect(() => rememberPart({ kind: "exam", part: null }), []);
  const attempts = useExamAttempts();
  const computer = useContext(ComputerFrameContext);
  const voice = useDutchVoice();
  const noVoice = voice === false;
  const inBrowser = currentDevice().kind === "browser";
  // Without a voice another part comes next, so Luisteren waits until that is known.
  const waiting =
    attempts.isPending ||
    (voice === undefined && nextExam(attempts.data ?? []).part === "luisteren");
  const [ref, height] = usePlace("exam", 74, !waiting);
  const stateOf = (part: ExamPart) =>
    attempts.isPending ? (
      <Skeleton style={{ height: 14, width: 72 }} />
    ) : attempts.data ? (
      partState(partProgress(attempts.data, part))
    ) : null;
  return (
    <div className="page page--list exam" data-look="0.5">
      <PageSheet
        title="Exam"
        line="Practice for the A2 civic integration exam (inburgeringsexamen) with questions like the official ones."
        notice={<ResultsError attempts={attempts} />}
        waiting={waiting ? <NextWaits height={height} /> : null}
        next={
          <div ref={ref}>
            <ExamNext attempts={attempts.data} noVoice={noVoice} />
          </div>
        }
      >
        <ul className="k-list exam-parts">
          {A2_EXAM.parts.map((p) => {
            const facts = `${p.minutes} minutes, ${p.items}`;
            const voiceLine =
              noVoice && p.part === "luisteren" ? (
                <span className="exam-voice">
                  {inBrowser ? NO_VOICE_BROWSER : "Needs a Dutch voice"}
                </span>
              ) : null;
            return (
              <li key={p.part}>
                <RowLink
                  link={<Link to="/exam/$part" params={{ part: p.part }} />}
                  label={
                    <span lang="nl">
                      {p.part === "knm" ? "Kennis van de Nederlandse Maatschappij" : p.nl}
                    </span>
                  }
                  {...(computer
                    ? {
                        line: voiceLine,
                        cols: [
                          facts,
                          <span key="state" className="k-row-quiet">
                            {stateOf(p.part)}
                          </span>,
                        ],
                      }
                    : {
                        line: (
                          <>
                            {facts}
                            {voiceLine}
                          </>
                        ),
                        end: (
                          <span className="exam-state">
                            {stateOf(p.part)}
                            <ArrowRight size={16} className="k-row-go" aria-hidden />
                          </span>
                        ),
                      })}
                />
              </li>
            );
          })}
        </ul>

        <details className="k-disclosure exam-about">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            About the exam
          </summary>
          <ul className="exam-facts">
            {A2_EXAM.facts.map((f) => (
              <li key={f}>{f}</li>
            ))}
          </ul>
          <p>
            <a className="k-press" href={A2_EXAM.practiceUrl} target="_blank" rel="noreferrer">
              Official practice exams <ExternalLink size={12} aria-hidden />
            </a>
          </p>
          <p className="exam-muted">
            Vuurtoren's practice items are original, written in the official formats; they are not
            official exam items. Pass marks are estimates. Always check{" "}
            <a href="https://www.inburgeren.nl/" target="_blank" rel="noreferrer">
              inburgeren.nl <ExternalLink size={12} aria-hidden />
            </a>{" "}
            before you book.
          </p>
          <p className="exam-checked">Last checked {checkedDate(A2_EXAM.lastChecked)}. Sources:</p>
          <ul className="exam-sources">
            {A2_EXAM.sources.map((s) => (
              <li key={s.url}>
                <a href={s.url} target="_blank" rel="noreferrer">
                  {s.label} <ExternalLink size={12} aria-hidden />
                </a>
              </li>
            ))}
          </ul>
        </details>
      </PageSheet>
    </div>
  );
}
