import { useBrowserAppState } from "../platform/canAddTexts.js";
import { LadderBlock } from "./PracticeLadder.js";
import { plural } from "../format.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import {
  ArrowRight,
  BookOpen,
  Check,
  ChevronRight,
  Dumbbell,
  ListChecks,
  MessagesSquare,
  X,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { nextStudyDayStart, type Exercise, type ExerciseKind, type Skill } from "@app/core";
import { grammarTopic } from "@app/content";
import {
  clearLesson,
  liveLesson,
  rememberLesson,
  rememberPracticeReturn,
} from "./practiceReturn.js";
import {
  Button,
  EmptyState,
  ExerciseCard,
  ExerciseProgress,
  type ExerciseFeedback,
  type ExerciseSubmit,
  Skeleton,
  shortcutBlocked,
  useNativeMode,
} from "@app/ui";
import { dutchVoiceAvailable, speakDutch, useDutchVoice } from "../practice/speech.js";
import { toWav16k } from "../practice/wav.js";
import { useSay } from "../audio/useSay.js";
import { claimSay, stopSaying } from "../audio/play.js";
import { buzz, moving, play as playSound, useFeel, useSoundUnlock } from "../practice/feel.js";
import { PracticeFeelSettings } from "./settings/PracticeFeelSettings.js";
import { clipId } from "@app/anki";
import {
  androidListen,
  androidListenAvailable,
  androidStopListening,
} from "../platform/androidListen.js";
import { useServices } from "../services/context.js";
import type { AnswerResult, PracticeOverview } from "../services/types.js";
import { usePageHeader } from "../shell/ShellContext.js";
import { useBackClose } from "../shell/backStack.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { useHoldFreshness } from "../services/freshness.js";
import { errorText } from "../services/errors.js";
import { useAIReady } from "./StoryForm.js";
import { PageHeader } from "../shell/PageHeader.js";
import { writePracticeAgain } from "../lastPractice.js";
import { readLastText } from "../lastText.js";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";
import { countLessonToday, readToday } from "./lessonToday.js";
import { readStartLevel, storyToStart } from "../services/stories.js";
import { useOpenStory, useStoryShelf } from "./library/StoriesShelf.js";

import { type WordInspectorHandle, useWordInspector } from "./useWordInspector.js";
import { pickContinue } from "../textPages.js";
import { useToday } from "../today.js";
import { useWideDesk } from "./words/WordsHome.js";

export { countLessonToday };

export const SKILLS: { skill: Skill; label: string; long: string }[] = [
  { skill: "recognition", label: "Recognition", long: "Recognise a word" },
  { skill: "recall", label: "Recall", long: "Recall a word" },
  { skill: "form", label: "Forms", long: "Verb and word forms" },
  { skill: "gender", label: "Gender", long: "de or het" },
  { skill: "listening", label: "Listening", long: "Listening" },
];
/** Words in a lesson: Short, Normal, Long (algorithms.md 4.7.6). */
const SIZES = [5, 10, 15];
/** How long the old exercise takes to leave; the card's CSS reads it too (review 3 Dec, M8). */
export const LEAVE_MS = 120;

function dueFor(overview: PracticeOverview | undefined, skills: Skill[]): number {
  const bySkill = overview?.dueBySkill;
  return bySkill ? skills.reduce((n, skill) => n + (bySkill[skill] ?? 0), 0) : (overview?.due ?? 0);
}

function practiceForecast(overview: PracticeOverview, head?: string): string {
  const today =
    head ?? (overview.due ? `${plural(overview.due, "exercise")} ready` : "No exercises ready");
  const only = head === "";
  const later = overview.laterToday
    ? ` · ${plural(overview.laterToday, "exercise")} later today`
    : "";
  const tomorrow =
    overview.tomorrow === undefined ? "" : ` · ${plural(overview.tomorrow, "exercise")} tomorrow`;
  return only ? `${later}${tomorrow}`.replace(/^ · /, "") : `${today}${later}${tomorrow}`;
}

/** Before starting: the day's line (as on Read and Words), what comes later, the daily limit. */
function PracticeToday({ overview }: { overview: PracticeOverview }) {
  const today = useToday();
  return (
    <p className="k-hint practice-note">
      {practiceForecast(overview, today.ready ? today.line : undefined)}
      {today.limit ? (
        <>
          <br />
          {today.limit}
        </>
      ) : null}
    </p>
  );
}

/** One answered exercise of the running session. */
interface Answered {
  exercise: Exercise;
  result: AnswerResult;
}

function usePracticeOverview() {
  const services = useServices();
  return useQuery({
    queryKey: ["practice", "overview"],
    queryFn: () => services.practiceOverview(),
    refetchInterval: ({ state }) => {
      if (!state.data) return false;
      const now = Date.now();
      const next = Math.min(state.data.nextDueAt ?? Infinity, nextStudyDayStart(now));
      return Math.max(1000, next - now + 100);
    },
  });
}

type Phase =
  | { name: "start" }
  | { name: "loading" }
  | {
      name: "session";
      exercises: Exercise[];
      listening: boolean;
      /** Back from a grammar page: where the lesson was (P4). */
      resume?: { index: number; answered: Answered[]; skipped: number };
    }
  | {
      name: "summary";
      answered: Answered[];
      skipped: number;
      empty: boolean;
      ms?: number;
      /** Exercises still open when the lesson was ended early (JR6). */
      left?: number;
    };

/** Practice: start view, one exercise per screen, then a quiet summary. */
export function Practice() {
  const params: { words?: string; start?: string; from?: string } = useSearch({
    from: "/practice",
  });
  // "Practise these words" from Words, Words from this text or a summary: only these words.
  const focus = params.words
    ? [
        ...new Set(
          params.words
            .split(",")
            .map((w) => w.trim())
            .filter(Boolean),
        ),
      ]
    : null;
  return (
    <PracticeSession
      key={params.words ?? ""}
      focus={focus}
      autoStart={params.start === "1"}
      origin={params.from}
    />
  );
}

/** Exercises that need the Dutch voice. */
const isListening = (e: Exercise) => e.kind === "dictation" || e.kind === "listen-build";

function PracticeSession({
  focus,
  autoStart,
  origin,
}: {
  focus: string[] | null;
  autoStart: boolean;
  /** Where the lesson began (`from`): its end leads back there (PR4). */
  origin?: string | undefined;
}) {
  // P4: a lesson left for a grammar page goes on where it was.
  const focusKey = focus?.join(",") ?? "";
  const [phase, setPhase] = useState<Phase>(() => {
    const live = liveLesson<Exercise, Answered>(focusKey);
    return live
      ? {
          name: "session",
          exercises: live.exercises,
          listening: live.listening,
          resume: { index: live.index, answered: live.answered, skipped: live.skipped },
        }
      : { name: "start" };
  });
  const [error, setError] = useState<unknown>(null);
  const services = useServices();
  const client = useQueryClient();
  const navigate = useNavigate();
  const inspector = useWordInspector("reading");
  // The first tap or key here wakes the sounds, so the first right answer is heard.
  useSoundUnlock();

  const startedAt = useRef(0);
  const [lastOptions, setLastOptions] = useState(readStartOptions);
  const [reviewOnly, setReviewOnly] = useState(false);
  const start = async (size: number, skills: Skill[], aiSentences: boolean, dueOnly = false) => {
    setError(null);
    setReviewOnly(dueOnly);
    setLastOptions({ size, skills, ai: aiSentences });
    setPhase({ name: "loading" });
    try {
      const exercises = await services.startPractice({
        size,
        skills,
        ...(dueOnly ? { dueOnly: true } : {}),
        ...(focus ? { keys: focus } : {}),
        ...(aiSentences ? { aiSentences } : {}),
      });
      if (exercises.length === 0) {
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
        return;
      }
      // The Dutch voice check is cached from the start screen: no wait here (PR1). Still
      // unknown, the lesson starts at once with an exercise that needs no voice, and the
      // answer arrives before a listening one comes up.
      const needsVoice = exercises.some(isListening);
      const known = client.getQueryData<boolean>(["dutch-voice"]);
      startedAt.current = Date.now();
      if (!needsVoice || known !== undefined) {
        setPhase({ name: "session", exercises, listening: known ?? true });
        return;
      }
      const first = exercises.findIndex((e) => !isListening(e));
      const ordered =
        first > 0 ? [exercises[first]!, ...exercises.filter((_, i) => i !== first)] : exercises;
      setPhase({ name: "session", exercises: ordered, listening: true });
      void dutchVoiceAvailable().then((ok) => {
        client.setQueryData(["dutch-voice"], ok);
        setPhase((p) => (p.name === "session" ? { ...p, listening: ok } : p));
      });
    } catch (e) {
      setError(e ?? new Error("The session could not be prepared."));
      setPhase({ name: "start" });
    }
  };

  const finish = (answered: Answered[], skipped: number, left = 0) => {
    clearLesson();
    void client.invalidateQueries({ queryKey: ["practice"] });
    void client.invalidateQueries({ queryKey: ["review"] });
    void client.invalidateQueries({ queryKey: ["activity"] });
    writePracticeAgain(answered.filter((a) => !a.result.correct).map((a) => a.exercise.key));
    if (answered.length > 0) countLessonToday();
    setPhase({
      name: "summary",
      answered,
      skipped,
      empty: false,
      ms: Date.now() - startedAt.current,
      left,
    });
  };

  return (
    <div className="page page--list practice">
      {phase.name === "start" || phase.name === "loading" ? (
        <StartView
          loading={phase.name === "loading"}
          error={error}
          onStart={start}
          focus={focus}
          autoStart={autoStart}
        />
      ) : phase.name === "session" ? (
        <div className="practice-session">
          <Session
            exercises={phase.exercises}
            listening={phase.listening}
            onFinish={finish}
            inspector={inspector}
            resume={phase.resume}
            focusKey={focusKey}
          />
        </div>
      ) : (
        // On a computer the end of a lesson stays in the lesson's column.
        <div className="practice-done">
          <Summary
            inspector={inspector}
            answered={phase.answered}
            skipped={phase.skipped}
            left={phase.left ?? 0}
            empty={phase.empty}
            origin={origin}
            {...(phase.ms !== undefined ? { ms: phase.ms } : {})}
            onAgain={() => {
              if (focus) void navigate({ to: "/practice", search: {} });
              else setPhase({ name: "start" });
            }}
            reviewSkills={lastOptions.skills}
            onContinueDue={() => {
              if (focus) void navigate({ to: "/practice", search: { start: "1" } });
              else {
                const { size, skills, ai } = lastOptions;
                void start(size, skills, ai, true);
              }
            }}
            {...(focus
              ? {
                  emptyTitle: "Nothing to practise for these words",
                  emptyText:
                    "Vuurtoren has no example sentences for them yet. Read a text that uses them, or practise the words that are due.",
                }
              : reviewOnly
                ? {
                    emptyText:
                      "The other due words have no exercise right now. They stay for later.",
                  }
                : {})}
          />
        </div>
      )}
      {inspector.portal}
    </div>
  );
}

/** A toggle chip: selected is filled with a check, disabled is muted and announced as such. */
function OptionChip({
  pressed,
  disabled = false,
  title,
  onClick,
  children,
}: {
  pressed: boolean;
  disabled?: boolean;
  title?: string | undefined;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      className="k-toggle"
      aria-pressed={pressed}
      aria-disabled={disabled || undefined}
      title={title}
      onClick={disabled ? undefined : onClick}
    >
      {pressed ? <Check size={14} aria-hidden /> : null}
      {children}
    </button>
  );
}

/** What Practice is for, in one quiet line (both modes). Without `keys` the keys are shown
 * elsewhere (the side column on a computer). */
function PracticeNote({ native, keys = true }: { native: boolean; keys?: boolean }) {
  return (
    <p className="k-hint practice-about">
      {native
        ? "Practice trains what flashcards don’t: forms, gender, word order and listening."
        : "Practice trains what Anki doesn’t: forms, gender, word order and listening. Your Anki cards stay in Anki."}{" "}
      {keys ? (
        <span className="k-keyhint">
          Keys: 1–4 to choose, Enter to check and go on, Esc to end.
        </span>
      ) : null}
      <span className="k-touchhint">Tap an answer, then Check.</span>
    </p>
  );
}

const OPTIONS_KEY = "vuurtoren.practice.options";

interface StartOptions {
  skills: Skill[];
  size: number;
  ai: boolean;
}

/** The options last used on this device (all skills, 20 exercises, AI sentences on). */
export function readStartOptions(): StartOptions {
  const fallback: StartOptions = { skills: SKILLS.map((s) => s.skill), size: 10, ai: true };
  const raw = readLocalJSON(OPTIONS_KEY);
  if (!raw || typeof raw !== "object") return fallback;
  const r = raw as Partial<Record<keyof StartOptions, unknown>>;
  const known = new Set<string>(SKILLS.map((s) => s.skill));
  const skills = Array.isArray(r.skills)
    ? r.skills.filter((x): x is Skill => typeof x === "string" && known.has(x))
    : [];
  return {
    skills: skills.length ? skills : fallback.skills,
    size: typeof r.size === "number" && SIZES.includes(r.size) ? r.size : fallback.size,
    ai: typeof r.ai === "boolean" ? r.ai : fallback.ai,
  };
}

/** One line on the chosen options, shown next to the closed "Options". */
function optionsSummary(skills: Skill[], size: number, ai: boolean): string {
  const names =
    skills.length === SKILLS.length
      ? "All skills"
      : SKILLS.filter((s) => skills.includes(s.skill))
          .map((s) => s.label)
          .join(", ");
  return [names, `${size} words`, ...(ai ? ["AI sentences"] : [])].join(" · ");
}

function StartView({
  loading,
  error,
  onStart,
  focus,
  autoStart,
}: {
  loading: boolean;
  error: unknown;
  onStart: (size: number, skills: Skill[], aiSentences: boolean, dueOnly?: boolean) => void;
  /** Practise only these words. */
  focus: string[] | null;
  /** Start with the remembered options as soon as there is something to practise (?start=1). */
  autoStart: boolean;
}) {
  const services = useServices();
  const appState = useBrowserAppState();
  const quiet = appState === "alone" || appState === "unknown";
  const wide = useWideDesk();
  const navigate = useNavigate();
  const aiReady = useAIReady();
  const [initial] = useState(readStartOptions);
  const [aiFill, setAIFill] = useState(initial.ai);
  const overview = usePracticeOverview();
  const review = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    staleTime: 60_000,
  });
  const voice = useDutchVoice();
  const sources = useQuery({
    queryKey: ["practice", "sources"],
    queryFn: () => services.lessonSources?.(readLastText()) ?? null,
    enabled: !focus,
  });
  const [skills, setSkills] = useState<Skill[]>(initial.skills);
  const [size, setSize] = useState(initial.size);
  useEffect(() => {
    writeLocalJSON(OPTIONS_KEY, { skills, size, ai: aiFill });
  }, [skills, size, aiFill]);
  const o = overview.data;
  const stories = useStoryShelf();
  const openStory = useOpenStory();
  const story = stories.data ? storyToStart(stories.data, readStartLevel()) : null;
  // Listening needs a Dutch voice; while the check runs it stays available.
  const noVoice = voice === false;
  const effective = skills.filter((s) => !(s === "listening" && noVoice));
  const due = dueFor(o, effective);
  const startReviews = !focus && due > 0;

  // ?start=1 (the command palette's "Start practice"): start once, then drop the flag so
  // "Practise again" from the summary shows this view instead of starting by itself.
  const canStart = !!o && (due > 0 || o.newAvailable > 0);
  const ready = voice !== undefined && (canStart || !!focus);
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart || autoStarted.current || !ready || loading || effective.length === 0) return;
    autoStarted.current = true;
    // The way back stays (from), only the start flag goes.
    void navigate({
      to: "/practice",
      search: (prev: { from?: string }) => ({
        ...(focus ? { words: focus.join(",") } : {}),
        ...(prev.from ? { from: prev.from } : {}),
      }),
      replace: true,
    });
    onStart(size, effective, aiReady && aiFill, startReviews);
  });

  const toggle = (s: Skill) =>
    setSkills((cur) =>
      cur.includes(s) ? (cur.length > 1 ? cur.filter((x) => x !== s) : cur) : [...cur, s],
    );

  const src = sources.data;
  const practise = (keys: string[]) =>
    void navigate({ to: "/practice", search: { words: keys.join(","), start: "1" } });
  // Enter starts the first lesson (the main card), as the mock shows on a computer.
  useEffect(() => {
    if (focus) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || shortcutBlocked(e)) return;
      if (e.target instanceof HTMLElement && e.target.closest("button,a,input,summary")) return;
      e.preventDefault();
      if (src?.page && !startReviews) practise(src.page.keys);
      else if (canStart && !loading && effective.length > 0)
        onStart(size, effective, aiReady && aiFill, startReviews);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  });
  // Nothing due, nothing new and no lesson to offer: no Start, one next step instead.
  // (Wait for the lesson list, so a page lesson doesn't flash "All caught up" first.)
  const sourcesKnown = sources.isSuccess || !services.lessonSources;
  if (
    o &&
    o.due === 0 &&
    o.newAvailable === 0 &&
    !focus &&
    sourcesKnown &&
    !src?.page &&
    !src?.mistakes.length
  ) {
    const fresh = o.learned === 0 && o.lastSession === null;
    return (
      <>
        <PageHeader title="Practice" />
        {!fresh ? <PracticeToday overview={o} /> : null}
        <EmptyState
          icon={<Dumbbell size={20} />}
          title={fresh ? "Nothing to practise yet" : "All caught up"}
          description={
            fresh
              ? "Exercises start with the words you choose Study first on while you read."
              : "You’re done with today’s exercises."
          }
          action={
            stories.isPending ? undefined : fresh && story ? (
              <Button
                variant="primary"
                disabled={openStory.isPending}
                onClick={() => openStory.mutate(story.slug)}
              >
                Read {story.title}
              </Button>
            ) : (
              <Link to="/" className="k-btn k-btn--primary">
                Find something to read
              </Link>
            )
          }
        />
      </>
    );
  }

  const go = () => onStart(size, effective, aiReady && aiFill, startReviews);
  const options = (
    <details className="k-disclosure practice-more" open={wide || undefined}>
      <summary>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
        Practice options
        <span className="k-disclosure-hint">
          {optionsSummary(effective, size, aiReady && aiFill)}
        </span>
      </summary>
      <div className="k-disclosure-body practice-form">
        <fieldset className="practice-group">
          <legend className="k-label">Exercises</legend>
          <div className="practice-options">
            {SKILLS.map(({ skill, long }) => {
              const blocked = skill === "listening" && noVoice;
              return (
                <OptionChip
                  key={skill}
                  pressed={!blocked && skills.includes(skill)}
                  disabled={blocked}
                  title={blocked ? "No Dutch voice is available in this browser" : undefined}
                  onClick={() => toggle(skill)}
                >
                  {long}
                </OptionChip>
              );
            })}
          </div>
          {/* Why Listening is off, right beside it (PR6). */}
          {noVoice ? (
            <p className="k-hint practice-note" role="note">
              Listening needs a Dutch voice. Add one in your system&rsquo;s settings.
            </p>
          ) : null}
        </fieldset>

        <fieldset className="practice-group">
          <legend className="k-label">Session length</legend>
          <div className="practice-options">
            {SIZES.map((n) => (
              <OptionChip key={n} pressed={size === n} onClick={() => setSize(n)}>
                {n} words
              </OptionChip>
            ))}
          </div>
        </fieldset>

        {aiReady ? (
          <fieldset className="practice-group">
            <legend className="k-label">Extra sentences</legend>
            <label className="row" style={{ gap: 8 }}>
              <input
                type="checkbox"
                checked={aiFill}
                onChange={(e) => setAIFill(e.target.checked)}
              />
              Use AI for extra practice sentences
            </label>
            <p className="k-hint practice-note">
              When there aren&rsquo;t enough examples, AI makes new sentences for the words
              you&rsquo;re practising.
            </p>
          </fieldset>
        ) : null}
        {/* How Practice reacts: the same switches as Settings → Your words → Practice (M6). */}
        <PracticeFeelSettings title="Sound and animation" />
      </div>
    </details>
  );
  const startLabel = loading
    ? "Preparing…"
    : focus
      ? `Start · ${plural(focus.length, "word")}`
      : due === 0 && o && o.newAvailable > 0
        ? `Start · ${o.newAvailable} new`
        : "Start";

  if (!focus)
    return (
      <>
        <PageHeader title="Practice" />
        {o ? <PracticeToday overview={o} /> : null}
        <div className="practice-start">
          <div className="practice-form practice-main">
            {o?.degraded && !quiet ? (
              <p className="k-hint practice-note">
                The language server doesn&rsquo;t answer, so there are fewer kinds of exercise
                today.
              </p>
            ) : null}
            {o && o.due > due ? (
              <p className="k-hint practice-note">
                {plural(o.due - due, "more exercise")} {o.due - due === 1 ? "needs" : "need"} a
                skill that’s off or a Dutch voice.
              </p>
            ) : null}
            {error ? (
              <ErrorNotice error={error} title="The lesson could not be prepared." onRetry={go} />
            ) : null}
            {/* Today's lesson big on top, then what else waits (mock-practice-words A). */}
            {src?.page && !startReviews ? (
              <LessonHero
                title={src.page.title}
                sub={`${plural(src.page.keys.length, "word")} you tapped`}
                label="Start"
                onClick={() => practise(src.page!.keys)}
              />
            ) : o && due === 0 && readToday() > 0 ? (
              // P1: a lesson done today and nothing due: done, and when the exercises come back.
              // New words stay offered below, under Also, not as today's work.
              <section className="lesson-hero" aria-labelledby="lesson-hero-h">
                <h2 id="lesson-hero-h" className="lesson-hero-title">
                  Done for today
                </h2>
                <span className="lesson-hero-sub">
                  {o.tomorrow
                    ? `${plural(o.tomorrow, "exercise")} tomorrow`
                    : "Nothing due tomorrow"}
                </span>
              </section>
            ) : o && (o.due > 0 || o.newAvailable > 0) ? (
              <LessonHero
                title={startReviews ? "Today’s exercises" : "Your new words"}
                sub={
                  loading
                    ? "Preparing…"
                    : startReviews
                      ? plural(due, "exercise")
                      : `${plural(o.newAvailable, "word")} you haven’t practised yet`
                }
                label={startLabel}
                disabled={loading || !canStart || effective.length === 0}
                onClick={go}
              />
            ) : null}
            {(src?.page && o && (o.due > 0 || o.newAvailable > 0)) ||
            (!src?.page && o && due === 0 && readToday() > 0 && o.newAvailable > 0) ||
            src?.mistakes.length ||
            (src?.weak && grammarTopic(src.weak.topic)) ? (
              <div className="lessons" role="group" aria-labelledby="lessons-also-h">
                <h2 id="lessons-also-h" className="lessons-h">
                  Also
                </h2>
                {src?.page && startReviews ? (
                  <LessonCard
                    icon={<BookOpen size={18} aria-hidden />}
                    title={src.page.title}
                    sub={`${plural(src.page.keys.length, "word")} you tapped`}
                    onClick={() => practise(src.page!.keys)}
                  />
                ) : !src?.page && o && due === 0 && readToday() > 0 && o.newAvailable > 0 ? (
                  <LessonCard
                    icon={<Dumbbell size={18} aria-hidden />}
                    title="New words"
                    sub={`${plural(o.newAvailable, "word")} you haven’t practised yet · optional`}
                    label={startLabel}
                    disabled={loading || !canStart || effective.length === 0}
                    onClick={go}
                  />
                ) : src?.page && o && (o.due > 0 || o.newAvailable > 0) ? (
                  <LessonCard
                    icon={<Dumbbell size={18} aria-hidden />}
                    title="Your new words"
                    sub={loading ? "Preparing…" : `${o.due} due · ${o.newAvailable} new`}
                    label={startLabel}
                    disabled={loading || !canStart || effective.length === 0}
                    onClick={go}
                  />
                ) : null}
                {src?.mistakes.length ? (
                  <LessonCard
                    icon={<ListChecks size={18} aria-hidden />}
                    title="Mistakes"
                    sub={`${plural(src.mistakes.length, "word")} you got wrong this week`}
                    onClick={() => practise(src.mistakes)}
                  />
                ) : null}
                {src?.weak && grammarTopic(src.weak.topic) ? (
                  <LessonCard
                    icon={<MessagesSquare size={18} aria-hidden />}
                    title={grammarTopic(src.weak.topic)!.title}
                    sub={`Grammar · ${plural(src.weak.misses, "miss", "misses")} this week`}
                    onClick={() =>
                      void navigate({
                        to: "/grammar/$topic/practice",
                        params: { topic: src.weak!.topic },
                      })
                    }
                  />
                ) : null}
              </div>
            ) : null}
            <LadderBlock />
            {/* Lessons today and the stages in full are on Progress (PR6). */}
            <Link to="/progress" search={{ from: "practice" }} className="practice-progress-link">
              Progress <ChevronRight size={16} aria-hidden />
            </Link>
            {wide ? null : options}
          </div>
          {wide ? (
            <aside className="practice-aside" aria-label="About your practice">
              {src?.tomorrow.length ? (
                <section className="practice-box">
                  <h2 className="practice-box-h">Back tomorrow</h2>
                  <div className="lesson-chips" lang="nl">
                    {src.tomorrow.slice(0, 8).map((k) => (
                      <span key={k} className="lesson-chip">
                        {k}
                      </span>
                    ))}
                    {src.tomorrow.length > 8 ? (
                      <span className="lesson-chip">+{src.tomorrow.length - 8}</span>
                    ) : null}
                  </div>
                </section>
              ) : null}
              <section className="practice-box">{options}</section>
              <section className="practice-box">
                <h2 className="practice-box-h">Keys in a lesson</h2>
                <dl className="practice-keys">
                  <dt>
                    <kbd className="ex-key">1</kbd>–<kbd className="ex-key">9</kbd>
                  </dt>
                  <dd>pick an answer or a tile</dd>
                  <dt>
                    <kbd className="ex-key">Enter</kbd>
                  </dt>
                  <dd>check, then go on</dd>
                  <dt>
                    <kbd className="ex-key">Space</kbd>
                  </dt>
                  <dd>hear the Dutch again</dd>
                  <dt>
                    <kbd className="ex-key">?</kbd>
                  </dt>
                  <dd>a hint</dd>
                  <dt>
                    <kbd className="ex-key">⌫</kbd>
                  </dt>
                  <dd>take back the last tile</dd>
                  <dt>
                    <kbd className="ex-key">Esc</kbd>
                  </dt>
                  <dd>stop the lesson</dd>
                </dl>
              </section>
            </aside>
          ) : null}
        </div>
      </>
    );

  return (
    <>
      <PageHeader
        title={focus ? "Practise these words" : "Practice"}
        lede={
          focus ? (
            <>
              {plural(focus.length, "word")}: <span lang="nl">{focus.slice(0, 8).join(", ")}</span>
              {focus.length > 8 ? "…" : ""}
            </>
          ) : o ? (
            `${plural(o.due, "exercise")} due · ${o.newAvailable} new`
          ) : (
            "Short exercises from words you are learning."
          )
        }
        actions={
          <>
            {focus ? (
              <Link to="/practice" className="k-btn k-btn--ghost">
                All due exercises
              </Link>
            ) : null}
            <Button
              variant="primary"
              disabled={loading || effective.length === 0 || (!o && !focus)}
              onClick={go}
            >
              {startLabel}
            </Button>
          </>
        }
      />
      <div className="practice-form">
        {o?.degraded && !quiet ? (
          <p className="k-hint practice-note">
            The language server doesn&rsquo;t answer, so there are fewer kinds of exercise today.
          </p>
        ) : null}
        {error ? (
          <ErrorNotice error={error} title="The session could not be prepared." onRetry={go} />
        ) : null}
        {noVoice ? (
          <p className="k-hint practice-note" role="note">
            Add a Dutch voice in your system&rsquo;s settings to practise listening and dictation.
          </p>
        ) : null}

        {options}
        <PracticeNote native={review.data?.native === true} />
      </div>
    </>
  );
}

function Session({
  exercises: planned,
  listening,
  onFinish,
  inspector,
  resume,
  focusKey,
}: {
  exercises: Exercise[];
  listening: boolean;
  resume?: { index: number; answered: Answered[]; skipped: number } | undefined;
  /** The daily lesson or Practise these words: kept for coming back (P4). Others: not kept. */
  focusKey?: string | undefined;
  onFinish: (answered: Answered[], skipped: number, left?: number) => void;
  /** After answering, the Dutch answer and sentence open the word inspector. */
  inspector: WordInspectorHandle;
}) {
  const services = useServices();
  const navigate = useNavigate();
  // On the phone, its own recogniser hears "Say this sentence" (no server needed).
  const phoneListens = useQuery({
    queryKey: ["android-listen"],
    queryFn: androidListenAvailable,
    staleTime: Infinity,
  }).data;
  // The recorded clip when the audio pack has one (starter words, their sentences, stories),
  // else the voice. A rate below 0.9 is the snail: slower than the Settings speed.
  const { play } = useSay();
  const speak = useCallback(
    (text: string, rate?: number) => {
      // The turn is taken now: the clip id takes a moment, and a newer word must win.
      const turn = claimSay();
      void (async () => {
        const word = text.trim().replace(/^(?:de\/het|de|het|een)\s+(?=[\p{L}-]+$)/iu, "");
        const kind = /\s/.test(word) ? "sentence" : "word";
        const clip = await clipId(kind, text);
        await play("practice", { clip, text }, rate ? rate / 0.9 : 1, turn);
      })().catch(() => speakDutch(text, rate));
    },
    [play],
  );
  const feel = useFeel();
  /** Exercises tried again after a miss (Say this sentence). */
  const retried = useRef(new Set<string>());
  /** Exercises the learner said were heard wrong: their second go is not added. */
  const saidRightIds = useRef(new Set<string>());
  // The lesson grows by a missed word's second go at the end (algorithms.md 4.7.6).
  const [exercises, setExercises] = useState(planned);
  const [index, setIndex] = useState(resume?.index ?? 0);
  const [feedback, setFeedback] = useState<ExerciseFeedback | null>(null);
  /** After a miss, the word comes back at the end of the lesson (comeBack). */
  const [comesBack, setComesBack] = useState(false);
  /** Right answers in a row, for "On a roll". */
  const [streak, setStreak] = useState(0);
  /** The exercise slides out before the next one comes in (Movement on). */
  const [leaving, setLeaving] = useState(false);
  // The same in a ref, read synchronously: two Enters in one slide must advance once.
  const leavingRef = useRef(false);
  const leaveTimer = useRef<number | undefined>(undefined);
  // Leaving the lesson: no timer goes on, and nothing keeps talking.
  useEffect(
    () => () => {
      window.clearTimeout(leaveTimer.current);
      stopSaying();
    },
    [],
  );
  const [submitted, setSubmitted] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const shownAt = useRef(0);
  const skippedAt = useRef(-1);
  const current = exercises[index];
  const skipDictation =
    (current?.kind === "dictation" || current?.kind === "listen-build") && !listening;
  // Another device's changes wait until the session ends.
  useHoldFreshness();

  // Synchronously updated mirrors of the state, so Escape and the end button see an answer
  // that is still being saved.
  const answeredRef = useRef<Answered[]>(resume?.answered ?? []);
  const skippedRef = useRef(resume?.skipped ?? 0);
  const inflight = useRef<Promise<void> | null>(null);
  /** The lesson ended normally (finished, or ended with Esc / End session). */
  const ended = useRef(false);
  // P4: the lesson as it is, for coming back from a grammar page. An exercise already answered
  // (its feedback showing) counts as done: the lesson resumes at the next one.
  useEffect(() => {
    if (ended.current || focusKey === undefined) return;
    rememberLesson({
      focusKey,
      exercises,
      index: feedback !== null ? Math.min(index + 1, exercises.length - 1) : index,
      answered: answeredRef.current,
      skipped: skippedRef.current,
      listening,
    });
  });
  const [confirmEnd, setConfirmEnd] = useState(false);
  const cardRef = useRef<HTMLDivElement>(null);
  useSteadyExercise(cardRef, feedback !== null);

  const advance = useCallback(
    (nextAnswered: Answered[], nextSkipped: number) => {
      if (index + 1 >= exercises.length) {
        stopSaying();
        ended.current = true;
        onFinish(nextAnswered, nextSkipped);
      } else {
        // Whatever is still being said belongs to this exercise: it stops with it (a long
        // answer sentence kept talking over the next exercise).
        stopSaying();
        setIndex(index + 1);
        setFeedback(null);
        setSubmitted(null);
        setError(null);
        setComesBack(false);
      }
    },
    [index, exercises.length, onFinish],
  );

  // Dictation needs a Dutch voice: without one the exercise is skipped and counted.
  useEffect(() => {
    if (!skipDictation || skippedAt.current === index) return;
    skippedAt.current = index;
    skippedRef.current += 1;
    advance(answeredRef.current, skippedRef.current);
  }, [skipDictation, advance, index]);

  useEffect(() => {
    shownAt.current = Date.now();
  }, [index]);

  // Leaving by the sidebar (or closing the app) after three answers still counts the lesson
  // for today; ending it normally counts it in `finish`.
  useEffect(
    () => () => {
      if (!ended.current && answeredRef.current.length >= LEAVE_COUNTS) countLessonToday();
    },
    [],
  );

  /** End now: wait for an answer that is being saved, so it is part of the summary. */
  // The lesson as it is now, for code that runs after an await (RC4).
  const indexRef = useRef(index);
  const exercisesRef = useRef(exercises);
  useEffect(() => {
    indexRef.current = index;
    exercisesRef.current = exercises;
  }, [index, exercises]);

  const endSession = useCallback(async () => {
    ended.current = true;
    await inflight.current;
    // What was still open, counted once the answer being saved has settled (RC4): the
    // exercises after this one, and this one unless it was answered.
    const xs = exercisesRef.current;
    const at = indexRef.current;
    const done = answeredRef.current.some((a) => a.exercise.id === xs[at]?.id);
    const left = Math.max(0, xs.length - at - (done ? 1 : 0));
    onFinish(answeredRef.current, skippedRef.current, left);
  }, [onFinish]);

  /** Esc / End button: ask first when something was answered, else end straight away. */
  const requestEnd = useCallback(() => {
    if (answeredRef.current.length > 0 || inflight.current) setConfirmEnd(true);
    else void endSession();
  }, [endSession]);
  // Android Back in a lesson is the × (JR1): the same check, then the result with its way back.
  // While it asks, Back goes back to the lesson.
  useBackClose(!confirmEnd, requestEnd);
  useBackClose(confirmEnd, () => setConfirmEnd(false));

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // While it asks, the exercise behind doesn't take keys (data-shortcuts-blocked):
      // Enter ends, Esc goes back to the lesson.
      if (confirmEnd) {
        if (e.key === "Escape") {
          e.preventDefault();
          setConfirmEnd(false);
        } else if (
          e.key === "Enter" &&
          !(e.target instanceof Element && e.target.closest(".practice-confirm button"))
        ) {
          e.preventDefault();
          setConfirmEnd(false);
          void endSession();
        }
        return;
      }
      if (e.key !== "Escape" || shortcutBlocked(e)) return;
      e.preventDefault();
      requestEnd();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmEnd, requestEnd, endSession]);

  const submit = async (s: ExerciseSubmit) => {
    if (!current || busy || feedback) return;
    setBusy(true);
    setError(null);
    const run = (async () => {
      try {
        const result = await services.answerExercise(current, {
          exerciseId: current.id,
          answer: s.answer,
          hintsUsed: s.hintsUsed,
          ms: Date.now() - shownAt.current,
        });
        // A retry replaces the earlier miss in the summary; right now means no second go.
        answeredRef.current = [
          ...answeredRef.current.filter(
            (a) => !(retried.current.has(current.id) && a.exercise.id === current.id),
          ),
          { exercise: current, result },
        ];
        if (result.correct && retried.current.has(current.id))
          setExercises((xs) =>
            xs.filter((x, i) => i <= index || !(x.key === current.key && x.id.endsWith("-again"))),
          );
        // One second go per word: not again after a retry, and not for a second go itself.
        let back = false;
        if (!result.correct && !current.id.endsWith("-again") && !retried.current.has(current.id)) {
          const again = await services.comeBack?.(current).catch(() => null);
          if (again && !saidRightIds.current.has(current.id)) {
            back = true;
            setExercises((xs) => (xs.some((x) => x.id === again.id) ? xs : [...xs, again]));
          }
        }
        setComesBack(back);
        setStreak((n) => (result.correct ? n + 1 : 0));
        setSubmitted(s.answer);
        setFeedback({
          correct: result.correct,
          ...(result.note ? { note: result.note } : {}),
          ...(result.better ? { better: result.better } : {}),
        });
        playSound(result.correct ? "right" : "wrong", feel);
        if (!result.correct) buzz(feel);
      } catch (e) {
        setError(errorText(e, "The answer could not be saved."));
      } finally {
        setBusy(false);
        inflight.current = null;
      }
    })();
    inflight.current = run;
    await run;
  };

  /**
   * The recogniser misheard "Say this sentence": save it again as right, show it as right, and
   * take back the second go that the miss added.
   */
  const saidRight = async () => {
    if (!current || busy) return;
    saidRightIds.current.add(current.id);
    setBusy(true);
    try {
      const result = await services.answerExercise(current, {
        exerciseId: current.id,
        answer: current.answer,
        hintsUsed: 0,
        ms: Date.now() - shownAt.current,
      });
      answeredRef.current = [
        ...answeredRef.current.filter((a) => a.exercise.id !== current.id),
        { exercise: current, result },
      ];
      setExercises((xs) =>
        xs.filter((x, i) => i <= index || !(x.key === current.key && x.id.endsWith("-again"))),
      );
      setFeedback({ correct: true });
    } catch (e) {
      setError(errorText(e, "The answer could not be saved."));
    } finally {
      setBusy(false);
    }
  };

  /** Continue: the old exercise slides out, then the next slides in (mock-practice-miss.html). */
  const goNext = () => {
    if (leavingRef.current) return;
    if (!moving(feel)) {
      advance(answeredRef.current, skippedRef.current);
      return;
    }
    leavingRef.current = true;
    setLeaving(true);
    leaveTimer.current = window.setTimeout(() => {
      leavingRef.current = false;
      setLeaving(false);
      advance(answeredRef.current, skippedRef.current);
    }, LEAVE_MS);
  };

  /**
   * "Another example" (VAR, Pavlo's variety wish): after answering a sentence exercise, one
   * more with the same word comes next, in another sentence (the variety nudge picks a fresh
   * one). Once per exercise, not for a second go or an extra one itself.
   */
  const [askedAnother, setAskedAnother] = useState<ReadonlySet<string>>(new Set());
  const canAnother =
    // After a right answer: a miss already brings the word back at the end.
    !!feedback?.correct &&
    !!services.anotherExample &&
    !!current?.prompt.sentence &&
    !/-(again|more)$/.test(current.id) &&
    !askedAnother.has(current.id);
  const another = async () => {
    if (!current || !services.anotherExample) return;
    setAskedAnother((s) => new Set(s).add(current.id));
    const at = index;
    setFeedback((f) => (f ? { ...f, note: "Finding another example…" } : f));
    const more = await services.anotherExample(current).catch(() => null);
    // Moved on or ended meanwhile: the late result is dropped (RC4).
    if (ended.current || indexRef.current !== at) return;
    if (!more) {
      // Nothing else fits: stay on the answer and say so.
      setFeedback((f) => (f ? { ...f, note: "No other example for this word yet." } : f));
      return;
    }
    // It comes next. Move on here, not with advance: that still has the old lesson length and
    // would end the lesson on the last question.
    setExercises((xs) => [...xs.slice(0, index + 1), more, ...xs.slice(index + 1)]);
    stopSaying();
    setIndex(index + 1);
    setFeedback(null);
    setSubmitted(null);
    setError(null);
    setComesBack(false);
  };

  /** "Try again" after a miss on "Say this sentence": the same sentence, the mic again. A
   * right answer then takes back the second go the miss added. */
  const tryAgain = () => {
    if (!current) return;
    retried.current.add(current.id);
    setFeedback(null);
    setSubmitted(null);
    shownAt.current = Date.now();
  };

  /** "I can't talk now": no more speaking in this lesson; this one goes by unanswered. */
  const skipSpeaking = () => {
    setExercises((xs) => xs.filter((x, i) => i <= index || x.kind !== "say"));
    advance(answeredRef.current, skippedRef.current);
  };

  if (!current || skipDictation) return null;
  const last = index === exercises.length - 1;
  // After a miss, a link to the grammar page (the answers so far are already saved).
  const page = current.topic ? grammarTopic(current.topic) : undefined;
  const topic = page
    ? {
        title: page.title,
        onOpen: () => {
          // Back on the topic comes back here, to this exercise (P4).
          rememberPracticeReturn(page.id, Object.fromEntries(new URLSearchParams(location.search)));
          void navigate({ to: "/grammar/$topic", params: { topic: page.id } });
        },
      }
    : undefined;
  return (
    <>
      <div className="practice-top">
        <button
          type="button"
          className="practice-close"
          onClick={requestEnd}
          aria-label="End session"
          title="End session (Esc)"
        >
          <X size={20} aria-hidden />
          <kbd className="ex-key practice-close-key" aria-hidden>
            Esc
          </kbd>
        </button>
        <ExerciseProgress done={index + (feedback ? 1 : 0)} total={exercises.length} />
        <span className="practice-count">
          {index + 1} of {exercises.length}
        </span>
      </div>
      {confirmEnd ? (
        <p
          className="practice-confirm"
          role="group"
          aria-label="End the session?"
          data-shortcuts-blocked
        >
          End the session? Your answers so far are saved.{" "}
          <Button size="sm" variant="primary" onClick={() => void endSession()}>
            End session{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
          </Button>{" "}
          <Button size="sm" variant="ghost" onClick={() => setConfirmEnd(false)}>
            Keep going
          </Button>
        </p>
      ) : null}
      <div
        ref={cardRef}
        className={`practice-card${moving(feel) ? " practice-move" : ""}${leaving ? " practice-leaving" : ""}`}
        style={{ "--leave-ms": `${LEAVE_MS}ms` } as React.CSSProperties}
      >
        <ExerciseCard
          key={current.id}
          exercise={current}
          feedback={feedback}
          checking={busy && current.kind === "use"}
          submitted={submitted}
          onSubmit={(s) => void submit(s)}
          onContinue={goNext}
          again={current.id.endsWith("-again")}
          {...(canAnother ? { onAnother: () => void another() } : {})}
          comesBack={comesBack}
          streak={streak}
          onSpeak={speak}
          continueLabel={last ? "Finish" : "Continue"}
          onWord={(form, sentence, el) => inspector.open(form, sentence, el)}
          {...(topic ? { topic } : {})}
          onSaidRight={() => void saidRight()}
          sayDutch={feel.sayDutch}
          onTick={() => playSound("tick", feel)}
          onMiss={() => playSound("wrong", feel)}
          onTryAgain={tryAgain}
          onSkipSpeaking={skipSpeaking}
          {...(phoneListens
            ? { listenLive: { start: androidListen, stop: androidStopListening } }
            : {})}
          {...(services.listening
            ? {
                onHear: async (rec: Blob) => services.listening!.hear(await toWav16k(rec)),
              }
            : {})}
        />
      </div>
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/** Room kept between the exercise and the result band (px). */
const BAND_GAP = 16;

/**
 * The exercise sits in the middle of the room above the band. When the answer is checked the
 * band grows, which would pull the exercise up by half of that. Instead it stays where it was,
 * and moves up only as far as it must to stay clear of the band.
 */
function useSteadyExercise(ref: React.RefObject<HTMLElement | null>, answered: boolean) {
  const top = useRef<number | null>(null);
  useLayoutEffect(() => {
    // Offsets, not screen positions: the band rises in with a transform, and the page may scroll.
    const first = ref.current?.querySelector<HTMLElement>(".ex-card > :first-child");
    if (!first) return;
    if (!answered) {
      top.current = first.offsetTop;
      return;
    }
    const was = top.current;
    top.current = null;
    if (was === null) return;
    const shift = was - first.offsetTop;
    if (shift <= 0) return;
    const margin = parseFloat(getComputedStyle(first).marginTop) || 0;
    first.style.marginTop = `${margin + shift}px`;
    // Give back what the band would now cover.
    const band = ref.current?.querySelector<HTMLElement>(".ex-strip");
    const above = band?.previousElementSibling;
    if (!band || !(above instanceof HTMLElement)) return;
    const gap = band.offsetTop - (above.offsetTop + above.offsetHeight);
    if (gap < BAND_GAP)
      first.style.marginTop = `${Math.max(margin, margin + shift - (BAND_GAP - gap))}px`;
  });
}

/**
 * The end of a lesson: a ring fills to the share you got right while the number counts up, a few
 * sparks, and the three-note chime (Settings → Practice; still and silent when those are off).
 */
function DoneRing({ correct, total }: { correct: number; total: number }) {
  const feel = useFeel();
  const move = moving(feel);
  const share = total ? Math.round((correct / total) * 100) : 0;
  const [shown, setShown] = useState(move ? 0 : share);
  useEffect(() => {
    playSound("done", feel);
    if (!move) return;
    let raf = 0;
    const start = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - start) / 900);
      setShown(Math.round(share * (1 - (1 - k) ** 3)));
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
    // Once, when the lesson ends.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return (
    <div className={`done-ring${move ? " done-ring--sparks" : ""}`} aria-hidden>
      {/* The counter counts up with the ring (Pavlo: keep the animation with its counter). */}
      <div className="done-ring-fill" style={{ "--share": `${shown}%` } as React.CSSProperties}>
        <b>
          {share ? Math.round((correct * shown) / share) : 0}/{total}
        </b>
      </div>
      {move
        ? Array.from({ length: 12 }, (_, i) => (
            <i
              key={i}
              style={
                {
                  "--dx": `${Math.cos((i / 12) * Math.PI * 2) * 64}px`,
                  "--dy": `${Math.sin((i / 12) * Math.PI * 2) * 64}px`,
                } as React.CSSProperties
              }
            />
          ))
        : null}
    </div>
  );
}

/** Answers after which leaving a lesson halfway still counts it for today. */
const LEAVE_COUNTS = 3;
/** The goal: one lesson a day. */
const DAILY_GOAL = 1;

function TodayCount() {
  const n = readToday();
  const share = Math.min(1, n / DAILY_GOAL);
  return (
    <span className="today-count">
      <span
        className="today-ring"
        style={{ "--share": `${share * 100}%` } as React.CSSProperties}
        aria-hidden
      />
      {n >= DAILY_GOAL
        ? `${plural(n, "lesson")} today`
        : `${n} of ${DAILY_GOAL} ${DAILY_GOAL === 1 ? "lesson" : "lessons"} today`}
    </span>
  );
}

/** One lesson to start from, as on the mock. */
/** Today's lesson: what it is, and one big Start. */
function LessonHero({
  title,
  sub,
  label,
  disabled = false,
  onClick,
}: {
  title: string;
  sub: string;
  label: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <section className="lesson-hero" aria-labelledby="lesson-hero-h">
      <h2 id="lesson-hero-h" className="lesson-hero-title">
        {title}
      </h2>
      <span className="lesson-hero-sub">{sub}</span>
      <Button variant="primary" className="lesson-hero-start" disabled={disabled} onClick={onClick}>
        {label}
      </Button>
    </section>
  );
}

function LessonCard({
  icon,
  title,
  sub,
  label,
  disabled = false,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  /** The accessible name, when it should say more than the title. */
  label?: string;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      className="lesson-card"
      onClick={onClick}
      disabled={disabled}
      {...(label ? { "aria-label": label } : {})}
    >
      <span className="lesson-icon">{icon}</span>
      <span className="lesson-text">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      <ChevronRight size={18} className="lesson-go" aria-hidden />
    </button>
  );
}

/**
 * Where a lesson goes back to (JR2), from where it started: a passage (`text:<id>`), the text's
 * word list (`words:<id>`), a finished text's end screen (`done:<id>`) or Read (`read`).
 */
type BackTo =
  | { to: "/"; label: string }
  | { to: "/read/$textId"; params: { textId: string }; search?: { done: string }; label: string }
  | { to: "/read/$textId/words"; params: { textId: string }; label: string };
function backFor(origin: string | undefined): BackTo | null {
  if (origin === "read") return { to: "/", label: "Back to Read" };
  const [kind, textId] = (origin ?? "").split(":");
  if (!textId) return null;
  if (kind === "text")
    return { to: "/read/$textId", params: { textId }, label: "Back to the text" };
  if (kind === "done")
    return {
      to: "/read/$textId",
      params: { textId },
      search: { done: "1" },
      label: "Back to the text",
    };
  if (kind === "words")
    return { to: "/read/$textId/words", params: { textId }, label: "Back to the words" };
  return null;
}

function BackLink({ back }: { back: BackTo }) {
  return back.to === "/" ? (
    <Link to="/" className="k-btn k-btn--primary done-back">
      {back.label}
    </Link>
  ) : back.to === "/read/$textId" ? (
    <Link
      to={back.to}
      params={back.params}
      {...(back.search ? { search: back.search } : {})}
      className="k-btn k-btn--primary done-back"
    >
      {back.label}
    </Link>
  ) : (
    <Link to={back.to} params={back.params} className="k-btn k-btn--primary done-back">
      {back.label}
    </Link>
  );
}

function Summary({
  answered,
  skipped,
  empty,
  onAgain,
  onContinueDue,
  reviewSkills,
  emptyTitle = "Practice",
  emptyText,
  actions,
  inspector,
  ms,
  origin,
  left = 0,
}: {
  /** Exercises left open when the lesson was ended early. */
  left?: number;
  /** Where the lesson began: text:<id> leads back to the text, read to Read (PR4). */
  origin?: string | undefined;
  /** How long the lesson took. */
  ms?: number;
  /** The words to look at again open the word inspector. */
  inspector: WordInspectorHandle;
  answered: Answered[];
  skipped: number;
  empty: boolean;
  onAgain: () => void;
  onContinueDue?: () => void;
  reviewSkills?: Skill[];
  emptyTitle?: string;
  emptyText?: string;
  /** Replaces the default next steps (Practise again, Review, Talk, Next text). */
  actions?: ReactNode;
}) {
  const native = useNativeMode();
  const services = useServices();
  const back = backFor(origin);
  const fromTextId = back && "params" in back ? back.params.textId : null;
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    enabled: fromTextId !== null,
  });
  const bookTitle = fromTextId ? texts.data?.find((t) => t.id === fromTextId)?.title : undefined;
  // The result opens with the heading in focus, so a screen reader starts there.
  const headRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    // From the top: the lesson's scroll position would hide the result.
    document.querySelector("main.content")?.scrollTo?.({ top: 0 });
    headRef.current?.focus({ preventScroll: true });
  }, []);
  if (empty) {
    const lede =
      emptyText ??
      (native
        ? "Nothing to practise yet. Read a text and start learning a few words."
        : "Nothing to practise yet. Sync Anki (Your words), or read a text and start learning a few words.");
    return (
      <>
        <PageHeader title={emptyTitle} lede={lede} />
        {actions ?? (back ? <BackLink back={back} /> : <Button onClick={onAgain}>Back</Button>)}
      </>
    );
  }
  const correct = answered.filter((a) => a.result.correct).length;
  const again = [...new Set(answered.filter((a) => !a.result.correct).map((a) => a.exercise.key))];
  const practised = [...new Set(answered.map((a) => a.exercise.key))];
  const minutes = Math.max(1, Math.round((ms ?? 0) / 60_000));
  // A grammar point missed twice or more in this lesson: its page.
  const missedTopics = new Map<string, number>();
  for (const a of answered)
    if (!a.result.correct && a.exercise.topic)
      missedTopics.set(a.exercise.topic, (missedTopics.get(a.exercise.topic) ?? 0) + 1);
  const [weakTopic, weakMisses] = [...missedTopics].sort((x, y) => y[1] - x[1])[0] ?? [];
  const weak = weakTopic && (weakMisses ?? 0) >= 2 ? grammarTopic(weakTopic) : undefined;
  const right = practised.filter((k) => !again.includes(k));
  const wordRow = (k: string) => (
    <li key={k}>
      <button
        type="button"
        className="done-word"
        lang="nl"
        aria-pressed={inspector.current === k}
        onClick={(e) => inspector.openKey(k, e.currentTarget)}
      >
        {k}
      </button>
    </li>
  );
  return (
    <>
      {/* The result and the way back on the first screen; the words below (PR4). */}
      <header className="done-head">
        {answered.length > 0 ? <DoneRing correct={correct} total={answered.length} /> : null}
        <div className="done-head-text">
          <h1 className="page-title done-title" tabIndex={-1} ref={headRef}>
            Lesson done
          </h1>
          {/* The ring is a picture: the result in words for screen readers. */}
          {answered.length > 0 ? (
            <p className="k-sr">
              {correct} of {answered.length} correct.
            </p>
          ) : null}
          {bookTitle ? <p className="done-book">{bookTitle}</p> : null}
          <p className="done-sub">
            {answered.length === 0
              ? "No exercises were answered."
              : again.length
                ? `${plural(again.length, "word")} to practise again`
                : left > 0
                  ? "No mistakes"
                  : "Every word right"}
          </p>
          {left > 0 ? (
            <p className="done-left">{plural(left, "exercise")} left in this lesson</p>
          ) : null}
        </div>
      </header>
      {back ? <BackLink back={back} /> : null}
      {again.length > 0 ? (
        <section className="done-list" aria-labelledby="done-again">
          <h2 id="done-again" className="done-list-title">
            Practise again
          </h2>
          <ul>{again.map(wordRow)}</ul>
        </section>
      ) : null}
      {right.length > 0 ? (
        <section className="done-list" aria-labelledby="done-right">
          <h2 id="done-right" className="done-list-title">
            Words you got right
          </h2>
          <ul>{right.map(wordRow)}</ul>
        </section>
      ) : null}
      {answered.length > 0 ? (
        <p className="k-hint practice-note">
          <TodayCount />
          {ms === undefined ? null : ` · ${minutes} min`}
        </p>
      ) : null}
      {weak ? (
        <p className="practice-note">
          {weak.title}: {weakMisses} missed.{" "}
          <Link to="/grammar/$topic" params={{ topic: weak.id }}>
            Read about it
          </Link>
        </p>
      ) : null}
      {skipped > 0 ? (
        <p className="k-hint practice-note">
          {skipped} listening {skipped === 1 ? "exercise was" : "exercises were"} skipped: no Dutch
          voice is available in this browser.
        </p>
      ) : null}
      {actions ??
        (back ? null : (
          <NextSteps
            onAgain={onAgain}
            again={again}
            practised={practised}
            onContinueDue={onContinueDue}
            reviewSkills={reviewSkills}
          />
        ))}
    </>
  );
}

/** Where to go after a session: every summary leads on (no dead ends). */
function NextSteps({
  onAgain,
  onContinueDue,
  reviewSkills,
  again,
  practised,
}: {
  onAgain: () => void;
  onContinueDue?: (() => void) | undefined;
  reviewSkills?: Skill[] | undefined;
  again: string[];
  practised: string[];
}) {
  const services = useServices();
  const overview = usePracticeOverview();
  const plan = overview.isFetching ? undefined : overview.data;
  const remaining = dueFor(plan, reviewSkills ?? SKILLS.map(({ skill }) => skill));
  const continueDue = remaining > 0 ? onContinueDue : undefined;
  // The Continue button says what is ready; the line keeps only what comes later.
  const status = !plan
    ? ""
    : plan.due === 0 && !plan.laterToday
      ? `Done for today.${plan.tomorrow === undefined ? "" : ` ${plural(plan.tomorrow, "exercise")} tomorrow.`}`
      : practiceForecast(plan, continueDue ? "" : undefined);
  const texts = useQuery({ queryKey: ["texts"], queryFn: () => services.listTexts() });
  const next = texts.data ? pickContinue(texts.data, readLastText()) : null;
  const talkWords = (again.length ? again : practised).slice(0, 6);
  const navigate = useNavigate();
  // Enter goes on reading (the text you came from), Esc back to Practice.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (shortcutBlocked(e)) return;
      if (e.target instanceof HTMLElement && e.target.closest("button,a,input")) return;
      if (e.key === "Escape") {
        e.preventDefault();
        onAgain();
      } else if (e.key === "Enter" && continueDue) {
        e.preventDefault();
        continueDue();
      } else if (e.key === "Enter" && next) {
        e.preventDefault();
        void navigate({ to: "/read/$textId", params: { textId: next.text.id } });
      }
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [next, navigate, onAgain, continueDue]);
  return (
    <nav className="practice-next" aria-label="Next steps">
      {plan && status ? (
        <p className="k-hint practice-note" role="status">
          {status}
        </p>
      ) : null}
      {continueDue ? (
        <Button variant="primary" onClick={continueDue}>
          Continue · {plural(remaining, "exercise")} left today
        </Button>
      ) : null}
      <Button variant={next || continueDue ? "secondary" : "primary"} onClick={onAgain}>
        Back to Practice{" "}
        <kbd className="ex-key" aria-hidden>
          Esc
        </kbd>
      </Button>
      <Link
        to="/words/all"
        search={again.length ? { source: "practice-again" } : { state: "learning" }}
        className="practice-next-link"
      >
        <ListChecks size={18} aria-hidden />
        <span>
          See these words in Words
          <small>
            {again.length ? `${again.length} to look at again` : "The words you are learning"}
          </small>
        </span>
        <ArrowRight size={16} aria-hidden />
      </Link>
      <Link
        to="/talk"
        search={talkWords.length ? { words: talkWords.join(",") } : {}}
        className="practice-next-link"
      >
        <MessagesSquare size={18} aria-hidden />
        <span>Talk about these words</span>
        <ArrowRight size={16} aria-hidden />
      </Link>
      {next ? (
        <Link to="/read/$textId" params={{ textId: next.text.id }} className="practice-next-link">
          <BookOpen size={18} aria-hidden />
          <span>
            {next.started ? "Continue reading" : "Next text"}{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
            <small>{next.text.title}</small>
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      ) : (
        <Link to="/" className="practice-next-link">
          <BookOpen size={18} aria-hidden />
          <span>
            Next text
            <small>Pick a story or one of your texts</small>
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      )}
    </nav>
  );
}

/** Route component for /grammar/$topic/practice. */
export function TopicPracticeRoute() {
  const { topic } = useParams({ from: "/grammar/$topic/practice" });
  return <TopicPractice key={topic} topicId={topic} />;
}

const TOPIC_SESSION = 10;

/**
 * Topic exercises: starts straight away with exercises of the topic's kinds, built only from
 * sentences in which the topic was detected (your texts first, then Tatoeba).
 */
export function TopicPractice({ topicId }: { topicId: string }) {
  const services = useServices();
  const client = useQueryClient();
  const topic = grammarTopic(topicId);
  const appState = useBrowserAppState();
  const quiet = appState === "alone" || appState === "unknown";
  usePageHeader(topic ? `Practise: ${topic.title}` : "Practice");
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  const inspector = useWordInspector("reading");
  useSoundUnlock();
  const aiStatus = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() });
  const aiKnown = aiStatus.isFetched || aiStatus.isError;
  const aiOn = aiStatus.data?.configured === true;
  const again = () => {
    setError(null);
    setPhase({ name: "loading" });
    setRun((n) => n + 1);
  };

  useEffect(() => {
    // Wait for the AI status so a topic with few hits can get AI sentences.
    if (!topic || !aiKnown) return;
    let cancelled = false;
    services
      .startTopicPractice({
        detects: topic.detects,
        kinds: topic.practice as ExerciseKind[],
        size: TOPIC_SESSION,
        topicId: topic.id,
        ...(aiOn ? { aiSentences: true } : {}),
      })
      .then((exercises) => {
        if (cancelled) return;
        setPhase(
          exercises.length
            ? { name: "session", exercises, listening: true }
            : { name: "summary", answered: [], skipped: 0, empty: true },
        );
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        setError(e instanceof Error ? e.message : String(e));
        setPhase({ name: "start" });
      });
    return () => {
      cancelled = true;
    };
    // Bumping `run` starts a fresh session.
  }, [services, topic, run, aiKnown, aiOn]);

  if (!topic) {
    return (
      <div className="page page--narrow practice">
        <PageHeader title="Practice" lede="This grammar topic was not found." />
        <Link to="/grammar" className="k-btn k-btn--secondary">
          All grammar topics
        </Link>
      </div>
    );
  }
  const back = (
    <div className="practice-actions">
      <Button variant="primary" onClick={again}>
        Practise again
      </Button>
      <Link to="/grammar/$topic" params={{ topic: topic.id }} className="k-btn k-btn--secondary">
        Back to {topic.title}
      </Link>
    </div>
  );
  return (
    <div className="page page--narrow practice">
      {phase.name === "loading" || phase.name === "start" ? (
        <>
          <PageHeader
            title={`Practise: ${topic.title}`}
            lede={error ? "The session could not be prepared." : "Preparing…"}
          />
          {error ? (
            <>
              <p className="error-text" role="alert">
                {error}
              </p>
              {back}
            </>
          ) : (
            <Skeleton style={{ height: 160, width: "100%", borderRadius: 10 }} />
          )}
        </>
      ) : phase.name === "session" ? (
        <Session
          exercises={phase.exercises}
          listening={phase.listening}
          onFinish={(answered, skipped, left) => {
            void client.invalidateQueries({ queryKey: ["practice"] });
            if (answered.length > 0) {
              void services
                .markTopicPractised(topic.id)
                .then(() => client.invalidateQueries({ queryKey: ["grammar", "practised"] }))
                .catch(() => undefined);
            }
            setPhase({ name: "summary", answered, skipped, empty: false, left: left ?? 0 });
          }}
          inspector={inspector}
        />
      ) : (
        <Summary
          inspector={inspector}
          answered={phase.answered}
          skipped={phase.skipped}
          left={phase.left ?? 0}
          empty={phase.empty}
          onAgain={again}
          emptyTitle={`Practise: ${topic.title}`}
          emptyText={`There are no sentences with this topic to practise yet. Read a text that uses it${quiet ? "." : ", or try again when the language server is reachable."}`}
          actions={back}
        />
      )}
      {inspector.portal}
    </div>
  );
}
