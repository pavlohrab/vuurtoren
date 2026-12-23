import { useBrowserAppState } from "../platform/canAddTexts.js";
import { LadderBlock } from "./PracticeLadder.js";
import {
  isListening,
  makeLesson,
  type Phase,
  resumed,
  offSkills,
  useLessonSaved,
  voiceLater,
} from "./lesson/prepare.js";
import { useLeaveLesson } from "./lesson/leave.js";
import { Session } from "./lesson/Session.js";
import { Summary } from "./lesson/Summary.js";
import { BackTomorrow } from "./practice/BackTomorrow.js";
import { NamedWords } from "./practice/NamedWords.js";
import { PracticeOptions } from "./practice/PracticeOptions.js";
import {
  type ChosenLesson,
  DayRow,
  type Failed,
  PracticeGroups,
} from "./practice/PracticeGroups.js";
import { dueFor, hasDue } from "./practice/overview.js";
import { readStartOptions, saveStartOptions, type StartOptions } from "./practiceOptions.js";
import { usePracticeOverview } from "./practiceOverview.js";
import { plural } from "../format.js";
import { answersSaved } from "./answerSaves.js";
import { useTodayView } from "./today/useTodayView.js";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useSearch } from "@tanstack/react-router";
import { ChevronRight, MessagesSquare } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { type Skill } from "@app/core";
import { grammarTopic } from "@app/content";
import { useTopicReady } from "./grammar/GrammarCommon.js";
import { clearLesson } from "./practiceReturn.js";
import { dutchVoiceAvailable, noVoiceNow, useDutchVoice, voiceNow } from "../practice/speech.js";
import { useSoundUnlock } from "../practice/feel.js";
import { useServices } from "../services/context.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { useAIReady } from "./StoryForm.js";
import { PageHeader } from "../shell/PageHeader.js";
import { readLastText } from "../lastText.js";
import { countLessonToday } from "./lessonToday.js";
import { type Answered } from "./practiceSession.js";
import { useWordInspector } from "./useWordInspector.js";
import { useWideDesk } from "./words/WordsHome.js";

export { countLessonToday, readStartOptions };
export { TopicPractice, TopicPracticeRoute } from "./lesson/TopicLesson.js";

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

function PracticeSession({
  focus,
  autoStart,
  origin,
}: {
  focus: string[] | null;
  autoStart: boolean;
  /** Where the lesson began (`from`): its end leads back there. */
  origin?: string | undefined;
}) {
  // A lesson left for a grammar page goes on where it was.
  const focusKey = focus?.join(",") ?? "";
  const [phase, setPhase] = useState<Phase>(() => resumed(focusKey));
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
      const exercises = await makeLesson(services, {
        size,
        skills,
        aiSentences,
        dueOnly,
        noVoice,
        focus,
      });
      if (exercises.length === 0) {
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
        return;
      }
      // The Dutch voice check is cached from the start screen: no wait here. Still unknown, the
      // lesson starts at once with an exercise that needs no voice, and the
      // answer arrives before a listening one comes up.
      const needsVoice = exercises.some(isListening);
      const known = voiceNow(client.getQueryData<boolean>(["dutch-voice"]));
      startedAt.current = Date.now();
      if (!needsVoice || known !== undefined) {
        setPhase({ name: "session", exercises, listening: known ?? true });
        return;
      }
      const ordered = voiceLater(exercises);
      setPhase({ name: "session", exercises: ordered, listening: true });
      void dutchVoiceAvailable().then((ok) => {
        client.setQueryData(["dutch-voice"], ok);
        setPhase((p) => (p.name === "session" ? { ...p, listening: ok } : p));
      });
    } catch (e) {
      setError(e ?? new Error("The lesson could not be prepared."));
      setPhase({ name: "start" });
    }
  };

  // A slip or a row of this page: its lesson is made here, and the page stays until it is there.
  const [busy, setBusy] = useState<string | null>(null);
  const [failed, setFailed] = useState<Failed | null>(null);
  const preparing = useRef(false);
  const startChosen = async (chosen: ChosenLesson, from: string) => {
    if (preparing.current) return;
    preparing.current = true;
    setBusy(from);
    setFailed(null);
    try {
      await dutchVoiceAvailable();
      const noVoice = noVoiceNow();
      const { skills, ai } = readStartOptions();
      const off = offSkills();
      const aiSentences = ai && (await services.aiStatus().catch(() => null))?.configured === true;
      const fill = aiSentences ? { aiSentences } : {};
      const voice = noVoice ? { noVoice } : {};
      const exercises = await (chosen === "more"
        ? services.startMoreWords({ ...voice, ...fill, ...(off.length ? { off } : {}) })
        : services.startPractice(
            chosen.keys
              ? {
                  ...chosen,
                  ...voice,
                  ...fill,
                  skills: skills.filter((s) => !(noVoice && s === "listening")),
                }
              : { ...chosen, ...voice },
          ));
      if (exercises.length === 0) {
        setFailed({ from, error: null });
        void client.invalidateQueries({ queryKey: ["slips"] });
        return;
      }
      setReviewOnly(false);
      startedAt.current = Date.now();
      setPhase({ name: "session", exercises, listening: !noVoice });
    } catch (e) {
      setFailed({ from, error: e ?? new Error("The lesson could not be prepared.") });
    } finally {
      preparing.current = false;
      setBusy(null);
    }
  };

  const leave = useLeaveLesson();
  // The address opened the lesson (?start=1, or one that goes on), not Start on this page.
  const [opened, setOpened] = useState(() => phase.name === "session");
  const saved = useLessonSaved();
  const finish = (answered: Answered[], skipped: number) => {
    clearLesson();
    saved(answered);
    if (answered.length > 0) countLessonToday();
    setPhase({
      name: "summary",
      answered,
      skipped,
      empty: false,
      // A lesson that went on has no start here.
      ...(startedAt.current ? { ms: Date.now() - startedAt.current } : {}),
    });
  };

  return (
    <div
      className="page page--list practice"
      {...(!focus && (phase.name === "start" || phase.name === "loading")
        ? { "data-look": "0.5" }
        : {})}
    >
      {phase.name === "start" || phase.name === "loading" ? (
        <StartView
          loading={phase.name === "loading"}
          error={error}
          onStart={start}
          onChoose={(o, from) => void startChosen(o, from)}
          busy={busy}
          failed={failed}
          focus={focus}
          autoStart={autoStart}
          onAutoStart={() => {
            setOpened(true);
            // ?start=1: drop the flag so the start view shows next time. The way back stays (from).
            void navigate({
              to: "/practice",
              search: (prev: { from?: string }) => ({
                ...(focus ? { words: focus.join(",") } : {}),
                ...(prev.from ? { from: prev.from } : {}),
              }),
              replace: true,
            });
          }}
        />
      ) : phase.name === "session" ? (
        <Session
          exercises={phase.exercises}
          listening={phase.listening}
          title="Practice"
          onFinish={finish}
          onLeft={(answered) => {
            if (answered.length > 0) saved(answered);
          }}
          onLeave={() => {
            if (!leave(focus !== null || opened)) return;
            setOpened(false);
            setPhase({ name: "start" });
          }}
          inspector={inspector}
          resume={phase.resume}
          focusKey={focusKey}
        />
      ) : (
        // On a computer the end of a lesson stays in the lesson's column.
        <div className="practice-done">
          <Summary
            inspector={inspector}
            answered={phase.answered}
            skipped={phase.skipped}
            empty={phase.empty}
            origin={origin}
            {...(phase.ms !== undefined ? { ms: phase.ms } : {})}
            onAgain={() => {
              if (focus) void navigate({ to: "/practice", search: {} });
              else {
                setOpened(false);
                setPhase({ name: "start" });
              }
            }}
            reviewSkills={lastOptions.skills}
            onContinueDue={() => {
              if (focus) void navigate({ to: "/practice", search: { start: "1" } });
              else {
                const { size, skills, ai } = lastOptions;
                // As it was counted: the options of a lesson that was left do not say it.
                const noVoice =
                  lastOptions.noVoice ||
                  voiceNow(client.getQueryData<boolean>(["dutch-voice"])) === false;
                const asked = noVoice ? skills.filter((s) => s !== "listening") : skills;
                void start(size, asked, ai, true, noVoice);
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

function StartView({
  loading,
  error,
  onStart,
  onChoose,
  busy,
  failed,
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
  onChoose: (o: ChosenLesson, from: string) => void;
  busy: string | null;
  failed: Failed | null;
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
  const [skills, setSkills] = useState<Skill[]>(initial.skills);
  const [size, setSize] = useState(initial.size);
  const overview = usePracticeOverview({ options: { size, skills }, live: true });
  const review = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    staleTime: 60_000,
  });
  const voice = useDutchVoice();
  // Today's own day, so the row never says another number.
  const day = useTodayView();
  // Asked after the day, with what is known about a Dutch voice, so the words named are asked.
  const slips = useQuery({
    queryKey: ["slips", "practice", voice],
    queryFn: () => answersSaved().then(() => services.slips("practice", { noVoice: noVoiceNow() })),
    enabled: !focus && voice !== undefined && !day.loading,
    refetchOnMount: "always",
  });
  const sources = useQuery({
    queryKey: ["practice", "sources"],
    queryFn: () => services.lessonSources?.(readLastText()) ?? null,
    enabled: !focus,
  });
  useEffect(() => {
    saveStartOptions({ skills, size, ai: aiFill });
  }, [skills, size, aiFill]);
  const o = overview.data;
  // Listening needs a Dutch voice; while the check runs it stays available.
  const noVoice = voice === false;
  const effective = skills.filter((s) => !(s === "listening" && noVoice));
  // Undefined while the lesson is still made: Start works all the same.
  const due = dueFor(o, effective);
  const startReviews = !focus && hasDue(o, effective);

  // ?start=1 (the command palette's "Start lesson" and Enter on Today): start once, then drop the
  // flag so "Practise again" from the summary shows this view instead of starting by itself.
  const canStart = !!o && (hasDue(o, effective) || o.newAvailable > 0);
  const ready = voice !== undefined && (canStart || !!focus);
  const autoStarted = useRef(false);
  useEffect(() => {
    // Named words are asked also with no kind left on.
    if (!autoStart || autoStarted.current || !ready || loading) return;
    if (!focus && effective.length === 0) return;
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
  if (!focus)
    return (
      <>
        <PageHeader
          title="Practice"
          lede={
            day.view === null
              ? "Practice anything you like here."
              : "Practice anything you like here. Your lessons for today are on Today."
          }
        />
        <div className="practice-start">
          <div className="practice-form practice-main">
            {day.view === null ? null : <DayRow view={day.view} />}
            {o?.degraded && !quiet ? (
              <p className="k-hint practice-note">
                Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds
                of exercise today.
              </p>
            ) : null}
            {/* A lesson of the options (?start=1), which the address starts. */}
            {loading ? <p className="k-hint practice-note">Preparing…</p> : null}
            {error ? (
              <ErrorNotice error={error} title="The lesson could not be prepared." onRetry={go} />
            ) : null}
            <PracticeGroups slips={slips.data} onStart={onChoose} busy={busy} failed={failed} />
            {weak || weakChecking ? (
              <div className="lessons" role="group" aria-labelledby="lessons-also-h">
                <h2 id="lessons-also-h" className="lessons-h">
                  Also
                </h2>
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
                ) : (
                  <div
                    className="lesson-card-wait"
                    aria-hidden="true"
                    style={{ visibility: "hidden" }}
                  >
                    <LessonCard
                      icon={<MessagesSquare size={18} aria-hidden />}
                      title={weakTopic!.title}
                      sub={weakSub}
                      onClick={() => undefined}
                    />
                  </div>
                )}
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
              <BackTomorrow src={src} />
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
    <NamedWords
      focus={focus}
      o={o}
      loading={loading}
      go={go}
      startLabel={startLabel}
      quiet={quiet}
      error={error}
      noVoice={noVoice}
      options={options}
      native={review.data?.native === true}
    />
  );
}

function LessonCard({
  icon,
  title,
  sub,
  onClick,
}: {
  icon: ReactNode;
  title: string;
  sub: string;
  onClick: () => void;
}) {
  return (
    <button type="button" className="lesson-card" onClick={onClick}>
      <span className="lesson-icon">{icon}</span>
      <span className="lesson-text">
        <b>{title}</b>
        <small>{sub}</small>
      </span>
      <ChevronRight size={18} className="lesson-go" aria-hidden />
    </button>
  );
}
