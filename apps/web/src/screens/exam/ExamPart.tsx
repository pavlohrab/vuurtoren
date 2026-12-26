/**
 * /exam/<part>: one part of the exam. Without `mode`: the part's mock exams, practice options
 * (KNM themes, single writing tasks, an AI-written item) and your history. With
 * `mode=practice|exam&set=…` (or `theme=…`): the session itself.
 */
import { useMutation, useQuery } from "@tanstack/react-query";
import { Link, useParams, useRouter, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Sparkles } from "lucide-react";
import {
  type ReactNode,
  useContext,
  useEffect,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  EXAM_PARTS,
  type ExamPart,
  type ExamPartInfo,
  type ListeningFragment,
  type McGroup,
  type ReadingText,
  examBank,
  examPartInfo,
  examSets,
  mcGroups,
} from "@app/content";
import {
  Button,
  ComputerFrameContext,
  EmptyState,
  NoticeLine,
  PageSheet,
  RowLink,
  SectionHead,
  SettingRow,
  Skeleton,
  Switch,
} from "@app/ui";
import { useServices } from "../../services/context.js";
import { rememberPart } from "../../services/todayFacts.js";
import type {
  ExamAttemptRecord,
  ExamItemPart,
  GeneratedExamView,
} from "../../services/examTypes.js";
import { errorText } from "../../services/errors.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { McSession } from "./McSession.js";
import { SpeakingSession } from "./SpeakingSession.js";
import { WritingSession } from "./WritingSession.js";
import { NoDutchVoice, ResultsError, useExamAttempts } from "./Exam.js";
import { useThisDevice } from "../settings/devices/deviceView.js";
import { useDutchVoice } from "../../practice/speech.js";
import { pct, plural, shortDay } from "../../format.js";
import "./exam.css";
import "../lesson/lessonDone.css";
import { UpLink } from "../../shell/UpLink.js";
import { backTransition, previousHref } from "../../shell/viewTransition.js";
import { freshSet, isStarted, nextSet, nextStep, setState } from "./examSets.js";

const MODE_LABEL = { exam: "Mock exam", practice: "Practice" } as const;

/** A generated item as a one-item group (ids prefixed "ai-"). */
export function generatedGroup(part: ExamItemPart, view: GeneratedExamView, id: string): McGroup {
  const questions = view.item.questions.map((q, i) => ({
    ...q,
    id: `${id}-${i}`,
    explain: q.explain || "—",
  }));
  if (part === "lezen") {
    const item: ReadingText = {
      id,
      set: 0,
      kind: "notice",
      title: view.item.title,
      text: view.item.text,
      vocab: view.item.vocab,
      questions,
    };
    return { kind: "text", item };
  }
  const item: ListeningFragment = {
    id,
    set: 0,
    kind: "dialogue",
    context: view.item.text,
    lines: view.item.lines,
    vocab: view.item.vocab,
    questions,
  };
  return { kind: "fragment", item };
}

export function ExamPartRoute() {
  const { part } = useParams({ from: "/exam/$part" });
  const search = useSearch({ from: "/exam/$part" });
  if (!(EXAM_PARTS as readonly string[]).includes(part)) {
    return (
      <div className="page page--list exam" data-look="0.5">
        <PageSheet title="Exam">
          <EmptyState
            title="No such exam part"
            action={
              <UpLink to="/exam" className="k-btn k-btn--secondary">
                Back to Exam
              </UpLink>
            }
          />
        </PageSheet>
      </div>
    );
  }
  return <ExamPartScreen part={part as ExamPart} {...search} />;
}

function ExamPartScreen({
  part,
  mode,
  set,
  theme,
}: {
  part: ExamPart;
  mode?: string;
  set?: string;
  theme?: string;
}) {
  const info = examPartInfo(part);
  const router = useRouter();
  const [timed, setTimed] = useState(true);
  usePageHeader(info.nl, { parent: { label: "Exam", to: "/exam" } });
  useEffect(() => rememberPart({ kind: "exam", part: info.nl }), [info.nl]);
  const [generated, setGenerated] = useState<{ group: McGroup } | null>(null);
  const exit = () => {
    setGenerated(null);
    // As a link up does: back when the part is the page before, else it takes this page's place.
    const to = { to: "/exam/$part", params: { part }, search: {} } as const;
    if (previousHref(router.history) === router.buildLocation(to).href) router.history.back();
    else void router.navigate({ ...to, replace: true, viewTransition: backTransition() });
  };
  const m = mode === "exam" || mode === "practice" ? mode : null;
  const setN = Number(set ?? "1") || 1;
  const bank = examBank();
  const limitMs = info.minutes * 60_000;

  if (generated && (part === "lezen" || part === "luisteren")) {
    return (
      <McSession
        part={part}
        mode="practice"
        groups={[generated.group]}
        setId="ai"
        label="AI practice text"
        limitMs={limitMs}
        timed
        onExit={exit}
      />
    );
  }

  if (m) {
    const what = theme ? (bank.knm.find((t) => t.id === theme)?.title ?? theme) : `set ${setN}`;
    let body: ReactNode = null;
    const setId = theme ? `theme:${theme}` : `set:${setN}`;
    // Kept with the page in the browser's history, so a reload finds it.
    const onResult = (shown: boolean) => {
      const { href, state } = router.history.location;
      router.history.replace(href, { ...state, examResult: shown }, { ignoreBlocker: true });
    };
    if (part === "lezen" || part === "luisteren" || part === "knm") {
      const groups = mcGroups(part, theme ? { theme } : { set: setN });
      if (groups.length)
        return (
          <UnlessSeen key={setId + m} onSeen={exit}>
            <McSession
              onResult={onResult}
              part={part}
              mode={m}
              groups={groups}
              setId={setId}
              label={`${info.nl}, ${what}, ${MODE_LABEL[m].toLowerCase()}`}
              limitMs={limitMs}
              timed={timed}
              onExit={exit}
            />
          </UnlessSeen>
        );
    } else if (part === "schrijven") {
      const tasks = theme
        ? bank.schrijven.tasks.filter((t) => t.id === theme)
        : bank.schrijven.tasks.filter((t) => t.set === setN);
      body = tasks.length ? (
        <WritingSession
          key={setId + m}
          onResult={onResult}
          mode={m}
          tasks={tasks}
          setId={theme ? `task:${theme}` : setId}
          label={`${info.nl}, ${theme ? tasks[0]!.title : what}, ${MODE_LABEL[m].toLowerCase()}`}
          limitMs={limitMs}
          onExit={exit}
        />
      ) : null;
    } else {
      const prompts = bank.spreken.prompts.filter((p) => p.set === setN);
      body = prompts.length ? (
        <SpeakingSession
          key={setId + m}
          onResult={onResult}
          mode={m}
          prompts={prompts}
          setId={setId}
          label={`${info.nl}, ${what}, ${MODE_LABEL[m].toLowerCase()}`}
          onExit={exit}
        />
      ) : null;
    }
    if (!body)
      return (
        <div className="page page--list exam" data-look="0.5">
          <PageSheet title={<span lang="nl">{info.nl}</span>}>
            <EmptyState
              title="This practice set does not exist"
              action={
                <Button onClick={exit}>
                  <ArrowLeft size={16} aria-hidden /> Back
                </Button>
              }
            />
          </PageSheet>
        </div>
      );
    return (
      <UnlessSeen key={setId + m} onSeen={exit}>
        {body}
      </UnlessSeen>
    );
  }

  return (
    <PartPage info={info} onStart={setTimed} onGenerated={(group) => setGenerated({ group })} />
  );
}

/** A page whose result was shown, and is loaded again, leads to the part: no new exam starts. */
function UnlessSeen({ onSeen, children }: { onSeen: () => void; children: ReactNode }) {
  const router = useRouter();
  const [seen] = useState(
    () => (router.history.location.state as { examResult?: boolean }).examResult === true,
  );
  const left = useRef(false);
  useEffect(() => {
    if (!seen || left.current) return;
    left.current = true;
    onSeen();
  }, [seen, onSeen]);
  return seen ? null : children;
}

/** The sentence under a part's name: how long it takes, what it has and the pass mark. */
function partLine(info: ExamPartInfo): string {
  const name = info.part === "knm" ? info.nl : info.en.toLowerCase();
  const pass = info.passRule.replace(" (estimate)", "");
  return `The ${name} part takes ${info.minutes} minutes and has ${info.items}. ${
    pass.startsWith("not published")
      ? "The pass mark is not published. We estimate that it is about two thirds of the points."
      : `We estimate that you pass at ${pass.replace("rubric points", "points")}.`
  }`;
}

/** The mock's shorter words for Lezen; the other parts say what the official format is. */
const FORMAT: Partial<Record<ExamPart, string>> = {
  lezen:
    "You take this part on a computer. It has short everyday texts, such as letters, signs, ads and timetables.",
};

const onlineChange = (changed: () => void) => {
  window.addEventListener("online", changed);
  window.addEventListener("offline", changed);
  return () => {
    window.removeEventListener("online", changed);
    window.removeEventListener("offline", changed);
  };
};

/**
 * A part's sets and your results. The switch lives here, so it is off again on every visit; a
 * link to a set says whether its session is timed. On a computer the sheet has what the part is and
 * the next set, and the rest stands in two columns.
 */
function PartPage({
  info,
  onStart,
  onGenerated,
}: {
  info: ExamPartInfo;
  onStart: (timed: boolean) => void;
  onGenerated: (group: McGroup) => void;
}) {
  const part = info.part;
  const services = useServices();
  const computer = useContext(ComputerFrameContext);
  const attempts = useExamAttempts();
  const noVoice = useDutchVoice() === false && part === "luisteren";
  const online = useSyncExternalStore(onlineChange, () => navigator.onLine);
  const device = useThisDevice();
  const [untimed, setUntimed] = useState(false);
  const ai = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  // An AI on this computer writes without a connection.
  const waits = !online && !ai.data?.local;
  const newTextPart = part === "lezen" || part === "luisteren" ? part : null;
  const newText = ai.data?.configured ? newTextPart : null;
  const mine = (attempts.data ?? []).filter((a) => a.part === part);
  const sets = examSets(part);
  const step = nextStep(mine, part);
  const mock = computer && step.mock;
  const next = computer ? step.set : nextSet(mine, part);
  const bank = examBank();
  const start = () => onStart(!untimed);
  const clocked = part === "lezen" || part === "luisteren" || part === "knm";

  const offline =
    newText && waits ? (
      <NoticeLine>
        A new practice {newThing(newText)} needs a connection to your AI provider. Your sets and
        results are saved on {device}.
      </NoticeLine>
    ) : null;
  const twice =
    part === "luisteren" ? (
      <p className="k-hint exam-twice">You can play each fragment twice.</p>
    ) : null;
  const about = (
    <>
      <p className="exam-format">
        {FORMAT[part] ?? info.format} {info.marking}
      </p>
      {attempts.isPending ? (
        <Skeleton style={computer ? { height: 48, width: 170 } : { height: 44, width: 160 }} />
      ) : (
        <Link
          to="/exam/$part"
          params={{ part }}
          search={{ mode: mock ? "exam" : "practice", set: String(next) }}
          className={`k-btn k-btn--primary${computer ? " k-btn--lg" : ""}`}
          onClick={() => {
            if (mock) freshSet(part, next, "exam");
            start();
          }}
        >
          {!mock
            ? `Practice set ${next}`
            : isStarted(part, next)
              ? "Continue the mock exam"
              : `Take the mock exam of set ${next}`}
        </Link>
      )}
    </>
  );
  // What comes late stands last, so that nothing under it moves.
  const settled = !newTextPart || !ai.isPending || ai.failureCount > 0;

  return (
    <div className="page page--list exam" data-look="0.5">
      <PageSheet
        back={
          <UpLink to="/exam">
            <ArrowLeft size={16} aria-hidden /> Exam
          </UpLink>
        }
        title={<span lang="nl">{info.nl}</span>}
        line={partLine(info)}
        notice={
          <>
            {computer ? null : offline}
            {!computer && noVoice ? <NoDutchVoice /> : null}
            <ResultsError attempts={attempts} />
          </>
        }
        next={
          <>
            {about}
            {twice ? (
              <div className="exam-hints">
                {twice}
                {noVoice ? <NoDutchVoice /> : null}
              </div>
            ) : null}
          </>
        }
        phone={
          <>
            {about}
            {twice}
          </>
        }
      >
        <div className="exam-cols">
          <div className="exam-col">
            <section aria-labelledby="exam-sets-h" className="exam-section">
              <SectionHead id="exam-sets-h" title="Sets" />
              <ul className="k-list">
                {sets.map((n) => (
                  <li key={n} className="k-row exam-set">
                    <span className="k-row-main">
                      <span className="k-row-title" id={`exam-set-${n}`}>
                        Set {n}
                      </span>{" "}
                      <span className="k-row-hint">
                        {attempts.data ? (
                          setState(mine, n, computer && isStarted(part, n))
                        ) : (
                          <Skeleton style={{ height: 14 }} />
                        )}
                      </span>
                    </span>
                    <span className="exam-set-links">
                      {(["practice", "exam"] as const).map((mode) => (
                        <Link
                          key={mode}
                          to="/exam/$part"
                          params={{ part }}
                          search={{ mode, set: String(n) }}
                          className="k-link k-link--sm"
                          aria-describedby={`exam-set-${n}`}
                          onClick={() => {
                            // Nothing was done in it: this press starts afresh, with the switch as it is.
                            freshSet(part, n, mode);
                            start();
                          }}
                        >
                          {mode === "exam" && isStarted(part, n)
                            ? "Continue the mock exam"
                            : MODE_LABEL[mode]}
                        </Link>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
              {clocked ? (
                <SettingRow
                  label="Without the timer"
                  htmlFor="exam-untimed"
                  line="A mock exam is timed, like the real one."
                  control={
                    <Switch
                      id="exam-untimed"
                      aria-describedby="exam-untimed-line"
                      checked={untimed}
                      onCheckedChange={setUntimed}
                    />
                  }
                />
              ) : null}
            </section>
          </div>
          <div className="exam-col">
            {part === "knm" ? (
              <section aria-labelledby="exam-themes-h" className="exam-section">
                <SectionHead id="exam-themes-h" title="Practice by theme" />
                <ul className="k-list">
                  {bank.knm.map((t) => (
                    <li key={t.id}>
                      <RowLink
                        link={
                          <Link
                            to="/exam/$part"
                            params={{ part }}
                            search={{ mode: "practice", theme: t.id }}
                            onClick={start}
                          />
                        }
                        label={<span lang="nl">{t.title}</span>}
                        line={plural(t.questions.length, "question")}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {part === "schrijven" ? (
              <section aria-labelledby="exam-tasks-h" className="exam-section">
                <SectionHead id="exam-tasks-h" title="Practice one task" />
                <ul className="k-list">
                  {bank.schrijven.tasks.map((t) => (
                    <li key={t.id}>
                      <RowLink
                        link={
                          <Link
                            to="/exam/$part"
                            params={{ part }}
                            search={{ mode: "practice", theme: t.id }}
                          />
                        }
                        label={<span lang="nl">{t.title}</span>}
                      />
                    </li>
                  ))}
                </ul>
              </section>
            ) : null}

            {newText ? (
              <GenerateItem part={newText} waits={waits} onReady={onGenerated}>
                {computer ? offline : null}
              </GenerateItem>
            ) : null}

            {computer && !settled ? null : <History attempts={mine} />}
            {computer && settled && attempts.data && mine.length === 0 ? (
              <section aria-labelledby="exam-history-h" className="exam-section">
                <SectionHead id="exam-history-h" title="Your results" />
                <p className="k-hint">Your results show here after your first set.</p>
              </section>
            ) : null}
          </div>
        </div>
      </PageSheet>
    </div>
  );
}

/** What the AI writes for a part: Lezen has texts and Luisteren has fragments. */
const newThing = (part: ExamItemPart) => (part === "lezen" ? "text" : "fragment");

/** "Generate a new practice text": only with an AI provider, and it waits for a connection. */
function GenerateItem({
  part,
  waits,
  onReady,
  children,
}: {
  part: ExamItemPart;
  waits: boolean;
  /** Why it waits. */
  children?: ReactNode;
  onReady: (g: McGroup) => void;
}) {
  const services = useServices();
  const gen = useMutation({
    mutationFn: () => services.generateExamItem(part),
    onSuccess: (view) => onReady(generatedGroup(part, view, `ai-${Date.now()}`)),
  });
  return (
    <section aria-labelledby="exam-ai-h" className="exam-section">
      <SectionHead id="exam-ai-h" title={`A new practice ${newThing(part)}`} />
      <p className="k-hint">Written by your AI at A2, with words you know.</p>
      {children}
      <Button
        onClick={() => {
          if (!waits) gen.mutate();
        }}
        busy={gen.isPending}
        aria-disabled={waits || undefined}
      >
        <Sparkles size={16} aria-hidden />{" "}
        {gen.isPending ? "Writing…" : `Generate a new practice ${newThing(part)}`}
      </Button>
      {gen.isError ? (
        <p className="exam-error" role="alert">
          {errorText(gen.error)}
        </p>
      ) : null}
    </section>
  );
}

/** The last 12 results of a part, the newest first. */
function History({ attempts }: { attempts: readonly ExamAttemptRecord[] }) {
  if (attempts.length === 0) return null;
  return (
    <section aria-labelledby="exam-history-h" className="exam-section">
      <SectionHead id="exam-history-h" title="Your results" />
      <ul className="k-list">
        {attempts
          .slice(-12)
          .reverse()
          .map((a) => (
            <li key={a.id} className="k-row">
              <span className="k-row-main">
                <span className="k-row-title">
                  {labelOf(a.setId)}, {MODE_LABEL[a.mode].toLowerCase()}
                </span>{" "}
                <span className="k-row-hint">{shortDay(a.at)}</span>
              </span>{" "}
              <span className="k-row-end">
                {a.correct} of {a.total} ({pct(a.total ? a.correct / a.total : 0)})
              </span>
            </li>
          ))}
      </ul>
    </section>
  );
}

function labelOf(setId: string): string {
  const [kind, value] = setId.split(":");
  if (kind === "set") return `Set ${value}`;
  if (kind === "theme") return examBank().knm.find((t) => t.id === value)?.title ?? value ?? "";
  if (kind === "task") return examBank().schrijven.tasks.find((t) => t.id === value)?.title ?? "";
  return setId === "ai" ? "AI text" : setId;
}
