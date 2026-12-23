import { useBrowserAppState } from "../platform/canAddTexts.js";
import { LadderBlock } from "./PracticeLadder.js";
import { BackLink, backFor, Summary } from "./lesson/Summary.js";
import {
  OPTIONS_KEY,
  PracticeOptions,
  readStartOptions,
  type StartOptions,
} from "./practice/PracticeOptions.js";
import { dueFor, PracticeToday, usePracticeOverview } from "./practice/overview.js";
import { plural } from "../format.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useParams, useSearch } from "@tanstack/react-router";
import { BookOpen, ChevronRight, Dumbbell, ListChecks, MessagesSquare, X } from "lucide-react";
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { type Exercise, type ExerciseKind, type Skill } from "@app/core";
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
import { clipId } from "@app/anki";
import {
  androidListen,
  androidListenAvailable,
  androidStopListening,
} from "../platform/androidListen.js";
import { micPlace } from "../platform/index.js";
import { useServices } from "../services/context.js";
import { usePageHeader } from "../shell/ShellContext.js";
import { useBackClose } from "../shell/backStack.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { useHoldFreshness } from "../services/freshness.js";
import { useAIReady } from "./StoryForm.js";
import { PageHeader } from "../shell/PageHeader.js";
import { writePracticeAgain } from "../lastPractice.js";
import { readLastText } from "../lastText.js";
import { writeLocalJSON } from "../storage/local.js";
import { countLessonToday, readToday } from "./lessonToday.js";
import { type Answered, LEAVE_MS, type Resume, usePracticeSession } from "./practiceSession.js";
import { readStartLevel, storyToStart } from "../services/stories.js";
import { useOpenStory, useStoryShelf } from "./library/StoriesShelf.js";

import { type WordInspectorHandle, useWordInspector } from "./useWordInspector.js";
import { useWideDesk } from "./words/WordsHome.js";
import { UpLink } from "../shell/UpLink.js";

export { countLessonToday, readStartOptions };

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
          resume: live,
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
    <PracticeOptions
      wide={wide}
      effective={effective}
      size={size}
      aiReady={aiReady}
      aiFill={aiFill}
      skills={skills}
      noVoice={noVoice}
      toggle={toggle}
      setSize={setSize}
      setAIFill={setAIFill}
    />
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
