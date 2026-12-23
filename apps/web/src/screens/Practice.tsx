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
import { NamedWords } from "./practice/NamedWords.js";
import { PracticeEmpty } from "./practice/PracticeEmpty.js";
import { PracticeOptions } from "./practice/PracticeOptions.js";
import {
  type ChosenLesson,
  DayRow,
  type Failed,
  PracticeGroups,
} from "./practice/PracticeGroups.js";
import { dueFor, hasDue } from "./practice/overview.js";
import { freshOf, usePracticeSlips } from "./practice/usePracticeSlips.js";
import { readStartOptions, saveStartOptions, type StartOptions } from "./practiceOptions.js";
import { usePracticeOverview } from "./practiceOverview.js";
import { plural } from "../format.js";
import { useTodayView } from "./today/useTodayView.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useRouterState, useSearch } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { LESSON_SIZE, type Skill } from "@app/core";
import { cameBackToLesson, clearLesson, rememberLessonEntry } from "./practiceReturn.js";
import { dutchVoiceAvailable, noVoiceNow, useDutchVoice, voiceNow } from "../practice/speech.js";
import { readFeel, useSoundUnlock } from "../practice/feel.js";
import { lessonSizeOf } from "../services/todayInput.js";
import type { Settings } from "../services/types.js";
import { useServices } from "../services/context.js";
import { serverUnreachable } from "../services/errors.js";
import { useNativeMode, useNativeModeKnown } from "@app/ui";
import { useHadNoList } from "./today/useHadNoList.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { PageHeader } from "../shell/PageHeader.js";
import { NEW_TEXTS } from "../texts050.js";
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

/** The browser app on its own, or not known yet: no line about a server that is away. */
function useNoServer(): boolean {
  const state = useBrowserAppState();
  return state === "alone" || state === "unknown";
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
  // Only a lesson left through its own link goes on where it was: Back brings its own entry.
  const focusKey = focus?.join(",") ?? "";
  const entry = useRouterState({ select: (s) => s.location.state.__TSR_key });
  const [phase, setPhase] = useState<Phase>(() =>
    cameBackToLesson(entry) ? resumed(focusKey) : { name: "start" },
  );
  // Once: left another way after that, the lesson is over.
  useEffect(() => rememberLessonEntry(undefined), []);
  const [error, setError] = useState<unknown>(null);
  const services = useServices();
  const quiet = useNoServer();
  const client = useQueryClient();
  const navigate = useNavigate();
  const inspector = useWordInspector("reading");
  // The first tap or key here wakes the sounds, so the first right answer is heard.
  useSoundUnlock();

  const startedAt = useRef(0);
  const [lastOptions, setLastOptions] = useState<
    StartOptions & { size?: number; noVoice?: boolean }
  >(readStartOptions);
  const [reviewOnly, setReviewOnly] = useState(false);
  const [foundNone, setFoundNone] = useState(false);
  const start = async (
    asked: number | undefined,
    skills: Skill[],
    aiSentences: boolean,
    dueOnly = false,
    noVoice = false,
  ) => {
    setError(null);
    setReviewOnly(dueOnly);
    setPhase({ name: "loading" });
    try {
      // A lesson that was left has no size of its own.
      const size = asked ?? lessonSizeOf(await services.getSettings());
      setLastOptions({ size, skills, ai: aiSentences, noVoice });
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
    // As they are at the click: a switch turned while the lesson is made does not change it.
    const { skills, ai } = readStartOptions();
    const off = offSkills();
    try {
      await dutchVoiceAvailable();
      const noVoice = noVoiceNow();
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
      setFoundNone(false);
      startedAt.current = Date.now();
      setPhase({ name: "session", exercises, listening: !noVoice });
    } catch (e) {
      // A device that has no server misses nothing by it.
      const none = quiet && serverUnreachable(e);
      setFailed({
        from,
        error: none ? null : (e ?? new Error("The lesson could not be prepared.")),
      });
    } finally {
      preparing.current = false;
      setBusy(null);
    }
  };

  /** ?start=1 is for once: the start view shows next time. The way back stays (from). */
  const dropStart = () =>
    void navigate({
      to: "/practice",
      search: (prev: { from?: string }) => ({
        ...(focus ? { words: focus.join(",") } : {}),
        ...(prev.from ? { from: prev.from } : {}),
      }),
      replace: true,
    });
  // The address opened the lesson (?start=1, or one that goes on), not Start on this page.
  const [opened, setOpened] = useState(() => phase.name === "session");
  // Practice in the menu leads from a lesson's end to this page, also where the address stays.
  const router = useRouter();
  const ended = phase.name === "summary";
  useEffect(() => {
    if (!ended) return;
    return router.subscribe("onBeforeNavigate", ({ toLocation: { pathname, search, hash } }) => {
      const { words, start } = search as { words?: string; start?: string };
      // With a hash it is "Skip to the page", which stays here.
      if (pathname !== "/practice" || words || start || hash) return;
      setOpened(false);
      setPhase({ name: "start" });
    });
  }, [ended, router]);
  const leave = useLeaveLesson();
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
      {...(phase.name === "start" || phase.name === "loading" ? { "data-look": "0.5" } : {})}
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
            setFoundNone(false);
            setOpened(true);
            dropStart();
          }}
          onNothing={() => {
            setFoundNone(true);
            dropStart();
          }}
          foundNone={foundNone}
          onStartAgain={() => {
            setFoundNone(false);
            void navigate({
              to: "/practice",
              search: (prev: object) => ({ ...prev, start: "1" }),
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
            clearLesson();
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
  onNothing,
  foundNone,
  onStartAgain,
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
  /** Called when there is nothing to start: the address asks for a lesson no more. */
  onNothing: () => void;
  /** It was asked for a lesson, and there was nothing. */
  foundNone: boolean;
  /** The address asks for a lesson once more. */
  onStartAgain: () => void;
}) {
  const services = useServices();
  const client = useQueryClient();
  const quiet = useNoServer();
  const wide = useWideDesk();
  // Undefined until it is known, so that the reason for no key is not said before.
  const ai = useQuery({ queryKey: ["ai-status"], queryFn: () => services.aiStatus() }).data;
  const aiReady = ai?.configured === true;
  const [initial] = useState(readStartOptions);
  const [aiFill, setAIFill] = useState(initial.ai);
  const [skills, setSkills] = useState<Skill[]>(initial.skills);
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const saveSize = useMutation({
    mutationFn: async (lessonSize: NonNullable<Settings["lessonSize"]>) => {
      await services.saveSettings({ lessonSize });
      await client.invalidateQueries({ queryKey: ["settings"] });
    },
  });
  // What was chosen shows at once; a save that failed goes back to the saved one.
  const size =
    (saveSize.isPending ? saveSize.variables : undefined) ??
    (settings.data ? lessonSizeOf(settings.data) : LESSON_SIZE);
  const overview = usePracticeOverview({
    options: { size, skills },
    live: true,
    enabled: !settings.isPending,
  });
  const review = useQuery({
    queryKey: ["review", "overview"],
    queryFn: () => services.reviewOverview(),
    staleTime: 60_000,
  });
  const voice = useDutchVoice();
  // Today's own day, so the row never says another number.
  const day = useTodayView();
  // Asked after the day, with what is known about a Dutch voice, so the words named are asked.
  const { slips, ...read } = usePracticeSlips(!focus && !day.loading);
  const sourcesKey = ["practice", "sources"];
  const sources = useQuery({
    queryKey: sourcesKey,
    queryFn: () => services.lessonSources?.() ?? null,
    enabled: !focus,
  });
  useEffect(() => {
    saveStartOptions({ skills, ai: aiFill });
  }, [skills, aiFill]);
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
  const ready = voice !== undefined && !settings.isPending && (canStart || !!focus);
  // Read since the page came, also in part: an older answer does not say that nothing is left.
  const counted =
    (overview.isError && !overview.isFetching) ||
    (!!o && !overview.isPlaceholderData && overview.isFetchedAfterMount);
  const nothing =
    voice !== undefined && !focus && (effective.length === 0 || (counted && !canStart));
  const autoStarted = useRef(false);
  useEffect(() => {
    if (!autoStart) {
      autoStarted.current = false;
      return;
    }
    if (autoStarted.current || loading || !(ready || nothing)) return;
    autoStarted.current = true;
    // Named words are asked also with no kind left on.
    if (nothing) {
      onNothing();
      return;
    }
    onAutoStart();
    onStart(size, effective, aiReady && aiFill, startReviews, noVoice);
  });

  const toggle = (s: Skill) =>
    setSkills((cur) =>
      cur.includes(s) ? (cur.length > 1 ? cur.filter((x) => x !== s) : cur) : [...cur, s],
    );

  const src = sources.data;
  // Words in Anki show no day and no new words. The last visit says it before the mode is known.
  const native = useNativeMode();
  const modeKnown = useNativeModeKnown();
  const hadNone = useHadNoList();
  const anki = day.view === null || (!day.view && (modeKnown ? !native : hadNone));
  const unknown = !anki && !day.view && !modeKnown;
  const go = () => onStart(size, effective, aiReady && aiFill, startReviews, noVoice);
  // No group has anything, and nothing was ever studied here.
  const empty =
    !!slips &&
    !slips.more &&
    !slips.mistakes &&
    !slips.met &&
    !!o &&
    o.due === 0 &&
    o.newAvailable === 0 &&
    o.learned === 0 &&
    o.lastSession === null &&
    !o.cardWords;
  const options = (
    <PracticeOptions
      on={effective}
      noVoice={noVoice}
      toggle={toggle}
      size={size}
      setSize={(n) => saveSize.mutate(n)}
      sizeError={saveSize.error}
      aiReady={ai?.configured}
      aiFill={aiFill}
      setAIFill={setAIFill}
      // With words in Anki the exercises that are due are not counted here.
      left={anki ? 0 : (o?.dueSkillOff ?? 0)}
    />
  );
  const startLabel = loading
    ? "Preparing…"
    : focus
      ? `Start, ${plural(focus.length, "word")}`
      : due === 0 && o && o.newAvailable > 0
        ? `Start · ${o.newAvailable} new`
        : "Start";
  if (!focus)
    return (
      <>
        <PageHeader
          title="Practice"
          lede={
            <>
              Practice anything you like here.
              {anki ? null : (
                <span {...(unknown ? { style: { visibility: "hidden" as const } } : {})}>
                  {" "}
                  Your lessons for today are on Today.
                </span>
              )}
            </>
          }
        />
        <div className={wide ? "practice-start pg-cols" : "practice-form practice-main"}>
          <PracticeGroups
            wide={wide}
            slips={slips && anki ? { ...slips, more: null } : slips}
            {...read}
            weak={sources.isPending ? undefined : (src?.weak ?? null)}
            weakFresh={freshOf(client, sourcesKey, sources)}
            tomorrow={sources.isPending ? undefined : (src?.tomorrow ?? [])}
            onStart={onChoose}
            busy={busy}
            failed={failed}
            empty={empty}
            head={
              <>
                {empty ? <PracticeEmpty /> : null}
                {anki || (day.failed && !day.view) ? null : (
                  <DayRow view={day.view ?? undefined} unseen={unknown} />
                )}
                {o?.degraded && !quiet ? (
                  <p className="k-hint practice-note">
                    Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer
                    kinds of exercise today.
                  </p>
                ) : null}
                {/* A lesson of the options (?start=1), which the address starts. */}
                {loading ? <p className="k-hint practice-note">Preparing…</p> : null}
                {foundNone && !failed && !busy ? (
                  overview.isError ? (
                    <ErrorNotice
                      error={overview.error}
                      title="The lesson could not be prepared."
                      onRetry={() => {
                        void overview.refetch();
                        onStartAgain();
                      }}
                    />
                  ) : (
                    <p className="k-hint practice-note" role="status">
                      {NEW_TEXTS.nothingHere}
                    </p>
                  )
                ) : null}
                {error ? (
                  <ErrorNotice
                    error={error}
                    title="The lesson could not be prepared."
                    onRetry={go}
                  />
                ) : null}
              </>
            }
            foot={
              <>
                <LadderBlock />
                {/* Lessons today and the stages in full are on Progress. */}
                <Link
                  to="/progress"
                  search={{ from: "practice" }}
                  className="practice-progress-link"
                >
                  Progress <ChevronRight size={16} aria-hidden />
                </Link>
              </>
            }
            end={
              <>
                {options}
                {wide && readFeel().keysForAnswers ? <LessonKeys /> : null}
              </>
            }
          />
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
      day={!anki && !unknown}
    />
  );
}

/** The keys of a lesson, on a computer. */
function LessonKeys() {
  return (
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
  );
}
