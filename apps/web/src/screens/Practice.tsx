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
  ArrowLeft,
} from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { nextStudyDayStart, type Exercise, type ExerciseKind, type Skill } from "@app/core";
import { grammarTopic } from "@app/content";
import {
  NotReadyText,
  type NotReadyWhy,
  notReadyWhy,
  useTopicReady,
} from "./grammar/GrammarCommon.js";
import { readyQuery } from "./grammar/topicReady.js";
import { serverUnreachable, type SettingsPlace } from "../services/errors.js";
import { SettingsButton } from "../shell/SettingsButton.js";
import { topicReadyChanged } from "./grammar/topicReady.js";
import { clearLesson, liveLesson, rememberPracticeReturn } from "./practiceReturn.js";
import {
  Button,
  Count,
  EmptyState,
  ExerciseCard,
  ExerciseProgress,
  motionAttr,
  Skeleton,
  shortcutBlocked,
  useNativeMode,
} from "@app/ui";
import { dutchVoiceAvailable, speakDutch, useDutchVoice } from "../practice/speech.js";
import { toWav16k } from "../practice/wav.js";
import { useSay } from "../audio/useSay.js";
import { claimSay } from "../audio/play.js";
import { moving, play as playSound, useFeel, useSoundUnlock } from "../practice/feel.js";
import { PracticeFeelSettings } from "./settings/PracticeFeelSettings.js";
import { clipId } from "@app/anki";
import {
  androidListen,
  androidListenAvailable,
  androidStopListening,
} from "../platform/androidListen.js";
import { micPlace } from "../platform/index.js";
import { useServices } from "../services/context.js";
import type { PracticeOverview } from "../services/types.js";
import { usePageHeader } from "../shell/ShellContext.js";
import { useBackClose } from "../shell/backStack.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { useHoldFreshness } from "../services/freshness.js";
import { useAIReady } from "./StoryForm.js";
import { PageHeader } from "../shell/PageHeader.js";
import { writePracticeAgain } from "../lastPractice.js";
import { readLastText } from "../lastText.js";
import { readLocalJSON, writeLocalJSON } from "../storage/local.js";
import { countLessonToday, readToday } from "./lessonToday.js";
import { type Answered, LEAVE_MS, type Resume, usePracticeSession } from "./practiceSession.js";
import { readStartLevel, storyToStart } from "../services/stories.js";
import { useOpenStory, useStoryShelf } from "./library/StoriesShelf.js";

import { type WordInspectorHandle, useWordInspector } from "./useWordInspector.js";
import { pickContinue } from "../textPages.js";
import { useWideDesk } from "./words/WordsHome.js";
import { UpLink } from "../shell/UpLink.js";

export { countLessonToday };

export const SKILLS: { skill: Skill; label: string; long: string }[] = [
  { skill: "recognition", label: "Recognition", long: "Recognize a word" },
  { skill: "recall", label: "Recall", long: "Recall a word" },
  { skill: "form", label: "Forms", long: "Verb and word forms" },
  { skill: "gender", label: "Gender", long: "de or het" },
  { skill: "listening", label: "Listening", long: "Listening" },
];
/** Words in a lesson: Short, Normal, Long (algorithms.md 5.7.8). */
const SIZES = [5, 10, 15];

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

/** Before starting: what comes later. The card above says today's count, and the Done card says
 * tomorrow's, so `done` drops it here. */
function PracticeToday({ overview, done = false }: { overview: PracticeOverview; done?: boolean }) {
  const shown: PracticeOverview = { ...overview };
  if (done) delete shown.tomorrow;
  const later = practiceForecast(shown, "");
  if (!later) return null;
  return <p className="k-hint practice-note">{later}</p>;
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
      /** Back from a grammar page: where the lesson was. */
      resume?: { index: number; answered: Answered[]; skipped: number };
    }
  | {
      name: "summary";
      answered: Answered[];
      skipped: number;
      empty: boolean;
      ms?: number;
      /** Exercises still open when the lesson was ended early. */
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

/** The day's lesson (/lesson): what /practice?start=1 starts, at an address of its own. */
export function DayLesson({ origin }: { origin?: string | undefined }) {
  return <PracticeSession focus={null} autoStart origin={origin} lesson />;
}

/** Exercises that need the Dutch voice. */
const isListening = (e: Exercise) => e.kind === "dictation" || e.kind === "listen-build";

function PracticeSession({
  focus,
  autoStart,
  origin,
  lesson = false,
}: {
  focus: string[] | null;
  autoStart: boolean;
  /** The page is /lesson, which has no start flag in its address. */
  lesson?: boolean;
  /** Where the lesson began (`from`): its end leads back there. */
  origin?: string | undefined;
}) {
  // A lesson left for a grammar page goes on where it was.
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
  const [lastOptions, setLastOptions] = useState<StartOptions & { noVoice?: boolean }>(
    readStartOptions,
  );
  const [reviewOnly, setReviewOnly] = useState(false);
  // /lesson starts by itself once; a start that failed stays on the start view.
  const [lessonStarted, setLessonStarted] = useState(false);
  const start = async (
    size: number,
    skills: Skill[],
    aiSentences: boolean,
    dueOnly = false,
    noVoice = false,
  ) => {
    setError(null);
    setReviewOnly(dueOnly);
    setLastOptions({ size, skills, ai: aiSentences, noVoice });
    setPhase({ name: "loading" });
    try {
      const exercises = await services.startPractice({
        size,
        skills,
        ...(noVoice ? { noVoice } : {}),
        ...(dueOnly ? { dueOnly: true } : {}),
        ...(focus ? { keys: focus } : {}),
        ...(aiSentences ? { aiSentences } : {}),
      });
      if (exercises.length === 0) {
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
        return;
      }
      // The Dutch voice check is cached from the start screen: no wait here. Still unknown, the
      // lesson starts at once with an exercise that needs no voice, and the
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
      {/* A lesson has no menus: while it has not begun, this is the way out. */}
      {lesson && (phase.name === "start" || phase.name === "loading") ? (
        <div className="page-back">
          <BackLink back={backFor(origin) ?? { to: "/", label: "Back to Today" }} quiet />
        </div>
      ) : null}
      {phase.name === "start" || phase.name === "loading" ? (
        <StartView
          loading={phase.name === "loading"}
          error={error}
          onStart={start}
          focus={focus}
          autoStart={autoStart && !lessonStarted}
          onAutoStart={
            lesson
              ? () => setLessonStarted(true)
              : () =>
                  // ?start=1: drop the flag so the start view shows next time. The way back
                  // stays (from).
                  void navigate({
                    to: "/practice",
                    search: (prev: { from?: string }) => ({
                      ...(focus ? { words: focus.join(",") } : {}),
                      ...(prev.from ? { from: prev.from } : {}),
                    }),
                    replace: true,
                  })
          }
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
              if (focus || lesson) void navigate({ to: "/practice", search: {} });
              else setPhase({ name: "start" });
            }}
            reviewSkills={lastOptions.skills}
            onContinueDue={() => {
              if (focus) void navigate({ to: "/practice", search: { start: "1" } });
              else {
                const { size, skills, ai, noVoice } = lastOptions;
                void start(size, skills, ai, true, noVoice);
              }
            }}
            {...(focus
              ? {
                  emptyTitle: "Nothing to practice for these words",
                  emptyText:
                    "Vuurtoren has no example sentences for them yet. Read a text that uses them, or practice the words that are due.",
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
        ? "Practice trains forms, gender, word order and listening, which flashcards don’t."
        : "Practice trains forms, gender, word order and listening, which Anki doesn’t. Your Anki cards stay in Anki."}{" "}
      {keys ? (
        <span className="k-keyhint">
          Keys: 1–4 to choose, Enter to check and go on, Esc to end.
        </span>
      ) : null}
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
  onAutoStart,
}: {
  loading: boolean;
  error: unknown;
  onStart: (
    size: number,
    skills: Skill[],
    aiSentences: boolean,
    dueOnly?: boolean,
    noVoice?: boolean,
  ) => void;
  /** Practise only these words. */
  focus: string[] | null;
  /** Start with the remembered options as soon as there is something to practise (?start=1). */
  autoStart: boolean;
  /** Called as it starts by itself. */
  onAutoStart: () => void;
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
    onAutoStart();
    onStart(size, effective, aiReady && aiFill, startReviews, noVoice);
  });

  const toggle = (s: Skill) =>
    setSkills((cur) =>
      cur.includes(s) ? (cur.length > 1 ? cur.filter((x) => x !== s) : cur) : [...cur, s],
    );

  const src = sources.data;
  // The weak grammar topic's card only when its session would have its five exercises.
  const weakTopic = src?.weak ? grammarTopic(src.weak.topic) : undefined;
  const weakCheck = useTopicReady(weakTopic);
  const weak =
    weakCheck.data === true && src?.weak ? { ...src.weak, title: weakTopic!.title } : null;
  const weakSub = src?.weak
    ? `Grammar · ${plural(src.weak.misses, "miss", "misses")} this week`
    : "";
  // While the check runs, an invisible copy holds the card's place (nothing below moves when it
  // comes). A no takes the place away.
  const weakChecking = !!weakTopic && weakCheck.isPending;
  const practise = (keys: string[]) =>
    void navigate({ to: "/practice", search: { words: keys.join(","), start: "1" } });
  // Enter starts the first lesson (the main card) on a computer.
  useEffect(() => {
    if (focus) return;
    const key = (e: KeyboardEvent) => {
      if (e.key !== "Enter" || shortcutBlocked(e)) return;
      if (e.target instanceof HTMLElement && e.target.closest("button,a,input,summary")) return;
      e.preventDefault();
      if (src?.page && !startReviews) practise(src.page.keys);
      else if (canStart && !loading && effective.length > 0)
        onStart(size, effective, aiReady && aiFill, startReviews, noVoice);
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
    const fresh = o.learned === 0 && o.lastSession === null && !o.cardWords;
    return (
      <>
        <PageHeader title="Practice" />
        {!fresh ? <PracticeToday overview={o} /> : null}
        <EmptyState
          icon={<Dumbbell size={20} />}
          title={fresh ? "Nothing to practice yet" : "All caught up"}
          description={
            fresh
              ? "Exercises start with the words you study while you read."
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
              <Link to="/library" className="k-btn k-btn--primary">
                Find something to read
              </Link>
            )
          }
        />
      </>
    );
  }

  const go = () => onStart(size, effective, aiReady && aiFill, startReviews, noVoice);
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
          {/* Why Listening is off, right beside it. */}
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
          </fieldset>
        ) : null}
        {/* How Practice reacts: the same switches as Settings → Cards and new words → Practice. */}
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
  // The Done card below: a lesson done today, nothing due and no page lesson waiting.
  const doneToday = !src?.page && !!o && due === 0 && readToday() > 0;

  if (!focus)
    return (
      <>
        <PageHeader title="Practice" />
        {o ? <PracticeToday overview={o} done={doneToday} /> : null}
        <div className="practice-start">
          <div className="practice-form practice-main">
            {o?.degraded && !quiet ? (
              <p className="k-hint practice-note">
                Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds
                of exercise today.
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
            {/* Today's lesson big on top, then what else waits. */}
            {src?.page && !startReviews ? (
              <LessonHero
                title={src.page.title}
                sub={`${plural(src.page.keys.length, "word")} you tapped`}
                label="Start"
                onClick={() => practise(src.page!.keys)}
              />
            ) : o && due === 0 && readToday() > 0 ? (
              // A lesson done today and nothing due: done, and when the exercises come back. New
              // words stay offered below, under Also, not as today's work.
              <section className="lesson-hero" aria-labelledby="lesson-hero-h">
                <h2 id="lesson-hero-h" className="lesson-hero-title">
                  Done for today
                </h2>
                <span className="lesson-hero-sub">
                  {o.tomorrow
                    ? `${plural(o.tomorrow, "exercise")} tomorrow.`
                    : "Nothing is due tomorrow."}
                </span>
              </section>
            ) : o && (o.due > 0 || o.newAvailable > 0) ? (
              <LessonHero
                title={startReviews ? "Today’s exercises" : "Your new words"}
                sub={
                  loading
                    ? "Preparing…"
                    : startReviews
                      ? // A lesson holds at most `size` of them (algorithms.md 5.7.8).
                        plural(Math.min(due, size), "exercise")
                      : `${plural(o.newAvailable, "word")} you haven’t practiced yet`
                }
                label={startLabel}
                disabled={loading || !canStart || effective.length === 0}
                onClick={go}
              />
            ) : null}
            {(src?.page && o && (o.due > 0 || o.newAvailable > 0)) ||
            (!src?.page && o && due === 0 && readToday() > 0 && o.newAvailable > 0) ||
            src?.mistakes.length ||
            weak ||
            weakChecking ? (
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
                    sub={`${plural(o.newAvailable, "word")} you haven’t practiced yet · optional`}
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
                {weak ? (
                  <LessonCard
                    icon={<MessagesSquare size={18} aria-hidden />}
                    title={weak.title}
                    sub={weakSub}
                    onClick={() =>
                      void navigate({
                        to: "/grammar/$topic/practice",
                        params: { topic: weak.topic },
                      })
                    }
                  />
                ) : weakChecking ? (
                  <div
                    className="lesson-card-wait"
                    aria-hidden="true"
                    style={{ visibility: "hidden" }}
                  >
                    <LessonCard
                      icon={<MessagesSquare size={18} aria-hidden />}
                      title={weakTopic.title}
                      sub={weakSub}
                      onClick={() => undefined}
                    />
                  </div>
                ) : null}
              </div>
            ) : null}
            <LadderBlock />
            {/* Lessons today and the stages in full are on Progress. */}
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
                    <kbd className="ex-key">D</kbd>, <kbd className="ex-key">H</kbd>
                  </dt>
                  <dd>de or het</dd>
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
        title={focus ? "Practice these words" : "Practice"}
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
            Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds of
            exercise today.
          </p>
        ) : null}
        {error ? (
          <ErrorNotice error={error} title="The session could not be prepared." onRetry={go} />
        ) : null}
        {noVoice ? (
          <p className="k-hint practice-note" role="note">
            Add a Dutch voice in your system&rsquo;s settings to practice listening and dictation.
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
  resume?: Resume | undefined;
  /** The daily lesson or Practice these words: kept for coming back. Others: not kept. */
  focusKey?: string | undefined;
  onFinish: (answered: Answered[], skipped: number, left?: number) => void;
  /** After answering, the Dutch answer and sentence open the word inspector. */
  inspector: WordInspectorHandle;
}) {
  const services = useServices();
  const native = useNativeMode();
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
  const {
    state: {
      exercises,
      index,
      feedback,
      submitted,
      comesBack,
      streak,
      leaving,
      busy,
      error,
      checkFailed,
      confirmEnd,
      askedAnother,
      marked,
    },
    current,
    skipDictation,
    submit,
    saidRight,
    goNext,
    goOnUnchecked,
    markKnown,
    undoKnown,
    another,
    tryAgain,
    skipSpeaking,
    requestEnd,
    endSession,
    cancelEnd,
  } = usePracticeSession(planned, resume, { focusKey, listening, feel, onFinish });
  // Another device's changes wait until the session ends.
  useHoldFreshness();
  const cardRef = useRef<HTMLDivElement>(null);
  // The first card is just there; only one that comes after Continue slides in.
  const [firstCard, setFirstCard] = useState<string | null>(null);
  if (current && firstCard === null) setFirstCard(current.id);
  useSteadyExercise(cardRef, feedback !== null);

  // Android Back in a lesson is the ×: the same check, then the result with its way back. While it
  // asks, Back goes back to the lesson.
  useBackClose(!confirmEnd, requestEnd);
  useBackClose(confirmEnd, cancelEnd);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented) return;
      // While it asks, the exercise behind doesn't take keys (data-shortcuts-blocked):
      // Enter ends, Esc goes back to the lesson.
      if (confirmEnd) {
        if (e.key === "Escape") {
          e.preventDefault();
          cancelEnd();
        } else if (
          e.key === "Enter" &&
          !(e.target instanceof Element && e.target.closest(".practice-confirm button"))
        ) {
          e.preventDefault();
          cancelEnd();
          endSession();
        }
        return;
      }
      if (e.key !== "Escape" || shortcutBlocked(e)) return;
      e.preventDefault();
      requestEnd();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [confirmEnd, requestEnd, endSession, cancelEnd]);

  /**
   * "Another example" (VAR, Pavlo's variety wish): once per exercise, not for a second go or an
   * extra one itself.
   */
  const canAnother =
    // After a right answer: a miss already brings the word back at the end.
    !!feedback?.correct &&
    !!services.anotherExample &&
    !!current?.prompt.sentence &&
    // Not in a topic session: its sentences are the topic's, not the word's.
    !current.fromTopic &&
    !/-(again|more)$/.test(current.id) &&
    !askedAnother.has(current.id);

  if (!current || skipDictation) return null;
  const last = index === exercises.length - 1;
  // After a miss, a link to the grammar page (the answers so far are already saved). Not in a
  // topic session: it has its own Back to the topic.
  const page = current.topic && !current.fromTopic ? grammarTopic(current.topic) : undefined;
  const topic = page
    ? {
        title: page.title,
        onOpen: () => {
          // Back on the topic comes back here, to this exercise.
          rememberPracticeReturn(
            page.id,
            Object.fromEntries(new URLSearchParams(location.search)),
            location.pathname === "/lesson" ? "/lesson" : "/practice",
          );
          void navigate({ to: "/grammar/$topic", params: { topic: page.id } });
        },
      }
    : undefined;
  return (
    <>
      <div className="practice-top" {...motionAttr(moving(feel))}>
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
        <ExerciseProgress
          done={index + (feedback ? 1 : 0)}
          at={index + 1}
          total={exercises.length}
        />
        <span className="practice-count">
          <Count
            value={index + 1}
            trend={1}
            animated={moving(feel)}
            suffix={` of ${exercises.length}`}
          />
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
          <Button size="sm" variant="primary" onClick={endSession}>
            End session{" "}
            <kbd className="ex-key" aria-hidden>
              Enter
            </kbd>
          </Button>{" "}
          <Button size="sm" variant="ghost" onClick={cancelEnd}>
            Keep going
          </Button>
        </p>
      ) : null}
      <div
        ref={cardRef}
        className={`practice-card${moving(feel) ? " practice-move" : ""}${current.id === firstCard ? " practice-first" : ""}${leaving ? " practice-leaving" : ""}`}
        style={{ "--leave-ms": `${LEAVE_MS}ms` } as React.CSSProperties}
      >
        <ExerciseCard
          key={current.id}
          exercise={current}
          feedback={feedback}
          checking={busy && (current.kind === "use" || current.kind === "meet")}
          submitted={submitted}
          onSubmit={(s) => void submit(s)}
          onContinue={goNext}
          {...(native && services.undoKnown ? { onKnown: () => void markKnown() } : {})}
          {...(marked ? { known: marked.undo ? { onUndo: () => void undoKnown() } : {} } : {})}
          {...(error && checkFailed
            ? {
                notice: (
                  <CheckFailedNotice
                    message={error}
                    go={checkFailed.go}
                    continueLabel={last ? "Finish" : "Continue"}
                    onContinue={goOnUnchecked}
                  />
                ),
              }
            : {})}
          again={current.id.endsWith("-again")}
          {...(canAnother ? { onAnother: () => void another() } : {})}
          comesBack={comesBack}
          streak={streak}
          motion={moving(feel)}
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
          micPlace={micPlace()}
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
      {error && !checkFailed ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
    </>
  );
}

/**
 * The AI could not check a sentence: what went wrong, and what the learner can do. It sits under
 * the field, and is scrolled into view above the Check band (a phone's keyboard leaves little room).
 */
function CheckFailedNotice({
  message,
  go,
  continueLabel,
  onContinue,
}: {
  message: string;
  go?: SettingsPlace | undefined;
  continueLabel: string;
  onContinue: () => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    ref.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  return (
    <div className="practice-unchecked" ref={ref}>
      <p className="error-text" role="alert">
        {message}
      </p>
      <div className="practice-unchecked-actions">
        <Button variant="secondary" size="sm" onClick={onContinue}>
          {continueLabel}
        </Button>
        {go ? <SettingsButton go={go} /> : null}
      </div>
    </div>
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
 * The end of a lesson: a ring fills to the share you got right while the number counts up, and
 * the three-note chime (Settings → Cards and new words → Practice; still and silent when those are
 * off).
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
    <div className="done-ring" aria-hidden>
      {/* The counter counts up with the ring: the animation keeps its counter. */}
      <div className="done-ring-fill" style={{ "--share": `${shown}%` } as React.CSSProperties}>
        <b>
          {share ? Math.round((correct * shown) / share) : 0}/{total}
        </b>
      </div>
    </div>
  );
}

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
 * Where a lesson goes back to, from where it started: a passage (`text:<id>`), the text's word list
 * (`words:<id>`), a finished text's end screen (`done:<id>`), Today (`today`) or Library (`library`).
 */
type BackTo =
  | { to: "/"; label: string }
  | { to: "/library"; label: string }
  | { to: "/read/$textId"; params: { textId: string }; search?: { done: string }; label: string }
  | { to: "/read/$textId/words"; params: { textId: string }; label: string };
function backFor(origin: string | undefined): BackTo | null {
  if (origin === "today") return { to: "/", label: "Back to Today" };
  if (origin === "library") return { to: "/library", label: "Back to Library" };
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

function BackLink({ back, quiet = false }: { back: BackTo; quiet?: boolean }) {
  const look = quiet ? {} : { className: "k-btn k-btn--primary done-back" };
  const label = quiet ? (
    <>
      <ArrowLeft size={14} aria-hidden /> {back.label}
    </>
  ) : (
    back.label
  );
  return back.to === "/" || back.to === "/library" ? (
    <UpLink to={back.to} {...look}>
      {label}
    </UpLink>
  ) : back.to === "/read/$textId" ? (
    <UpLink
      to={back.to}
      params={back.params}
      {...(back.search ? { search: back.search } : {})}
      {...look}
    >
      {label}
    </UpLink>
  ) : (
    <UpLink to={back.to} params={back.params} {...look}>
      {label}
    </UpLink>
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
  topicTitle,
}: {
  /** A topic session: its title, under "Practice done". */
  topicTitle?: string;
  /** Exercises left open when the lesson was ended early. */
  left?: number;
  /** Where the lesson began: text:<id> leads back to the text, library to Library. */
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
  emptyText?: ReactNode;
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
        ? "Nothing to practice yet. Read a text and start learning a few words."
        : "Nothing to practice yet. Sync Anki (Your words), or read a text and start learning a few words.");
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
  // A grammar point missed twice or more in this lesson: its page (not the topic being practised).
  const missedTopics = new Map<string, number>();
  for (const a of answered)
    if (!a.result.correct && a.exercise.topic && !a.exercise.fromTopic)
      missedTopics.set(a.exercise.topic, (missedTopics.get(a.exercise.topic) ?? 0) + 1);
  const [weakTopic, weakMisses] = [...missedTopics].sort((x, y) => y[1] - x[1])[0] ?? [];
  const weak = weakTopic && (weakMisses ?? 0) >= 2 ? grammarTopic(weakTopic) : undefined;
  const right = practised.filter((k) => !again.includes(k));
  // A topic session moves no word and is no lesson: no word-practice line, no lesson count.
  const topicOnly = answered.length > 0 && answered.every((a) => a.exercise.fromTopic);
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
      {/* The result and the way back on the first screen; the words below. */}
      <header className="done-head">
        {answered.length > 0 ? <DoneRing correct={correct} total={answered.length} /> : null}
        <div className="done-head-text">
          <h1 className="page-title done-title" tabIndex={-1} ref={headRef}>
            {topicTitle ? "Practice done" : "Lesson done"}
          </h1>
          {/* The ring is a picture: the result in words for screen readers. */}
          {answered.length > 0 ? (
            <p className="k-sr">
              {correct} of {answered.length} correct.
            </p>
          ) : null}
          {topicTitle || bookTitle ? <p className="done-book">{topicTitle ?? bookTitle}</p> : null}
          {topicOnly ? null : (
            <p className="done-sub">
              {answered.length === 0
                ? "No exercises were answered."
                : again.length
                  ? `${plural(again.length, "word")} to practice again`
                  : left > 0
                    ? "No mistakes"
                    : "Every word right"}
            </p>
          )}
          {left > 0 ? (
            <p className="done-left">
              {topicTitle
                ? `You stopped with ${plural(left, "exercise")} left.`
                : `${plural(left, "exercise")} left in this lesson`}
            </p>
          ) : null}
        </div>
      </header>
      {back ? <BackLink back={back} /> : null}
      {again.length > 0 ? (
        <section className="done-list" aria-labelledby="done-again">
          <h2 id="done-again" className="done-list-title">
            {topicTitle ? "Words you missed" : "Practice again"}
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
      {answered.length > 0 && !(topicOnly && ms === undefined) ? (
        <p className="k-hint practice-note">
          {topicOnly ? null : <TodayCount />}
          {ms === undefined ? null : `${topicOnly ? "" : " · "}${minutes} min`}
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
      ? `You are done for today.${plan.tomorrow === undefined ? "" : ` ${plural(plan.tomorrow, "exercise")} tomorrow.`}`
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
        <Link to="/library" className="practice-next-link">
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
  usePageHeader(topic ? `Practice: ${topic.title}` : "Practice");
  const [phase, setPhase] = useState<Phase>({ name: "loading" });
  const [error, setError] = useState<string | null>(null);
  const [run, setRun] = useState(0);
  // Why an empty session is empty: the server was not reached, or the AI could not fill it.
  const [emptyWhy, setEmptyWhy] = useState<NotReadyWhy>("read");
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
    let aiFailed = false;
    services
      .startTopicPractice({
        detects: topic.detects,
        kinds: topic.practice as ExerciseKind[],
        size: TOPIC_SESSION,
        topicId: topic.id,
        ...(aiOn ? { aiSentences: true } : {}),
        // A short AI fill can leave the topic under five: its Practice button is checked again.
        onAISentences: (r) => {
          if (r.requested > 0) topicReadyChanged(client, topic.id);
          if (r.error || (r.requested > 0 && r.accepted === 0)) aiFailed = true;
        },
      })
      .then(async (exercises) => {
        if (cancelled) return;
        if (exercises.length) {
          setPhase({ name: "session", exercises, listening: true });
          return;
        }
        // Empty: the AI could not fill it, or the ready check says why (as on the topic page).
        let why: NotReadyWhy = "ai-failed";
        if (!aiFailed) {
          try {
            why = notReadyWhy(null, await client.fetchQuery(readyQuery(services, topic)));
          } catch (e) {
            why = notReadyWhy(e, undefined);
          }
        }
        if (cancelled) return;
        setEmptyWhy(why);
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
      })
      .catch((e: unknown) => {
        if (cancelled) return;
        if (serverUnreachable(e)) {
          setEmptyWhy(aiFailed ? "ai-failed" : "unreachable");
          setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
          return;
        }
        setError(e instanceof Error ? e.message : String(e));
        setPhase({ name: "start" });
      });
    return () => {
      cancelled = true;
    };
    // Bumping `run` starts a fresh session.
  }, [services, client, topic, run, aiKnown, aiOn]);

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
  const backLink = (
    <UpLink to="/grammar/$topic" params={{ topic: topic.id }} className="k-btn k-btn--secondary">
      Back to {topic.title}
    </UpLink>
  );
  const back = (
    <div className="practice-actions">
      <Button variant="primary" onClick={again}>
        Practice again
      </Button>
      {backLink}
    </div>
  );
  // Nothing to practice: trying again would build the same empty session.
  const backOnly = <div className="practice-actions">{backLink}</div>;
  return (
    <div className="page page--narrow practice">
      {phase.name === "loading" || phase.name === "start" ? (
        <>
          <PageHeader
            title={`Practice: ${topic.title}`}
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
          emptyTitle={`Practice: ${topic.title}`}
          emptyText={<NotReadyText why={emptyWhy} />}
          topicTitle={topic.title}
          actions={phase.empty ? backOnly : back}
        />
      )}
      {inspector.portal}
    </div>
  );
}
