import { lessonCounts, rightFirst } from "./lessonCounts.js";
import { useServerSetUp } from "../platform/canAddTexts.js";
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
import { LessonKeys } from "./practice/LessonKeys.js";
import { NamedWords } from "./practice/NamedWords.js";
import { PracticeEmpty } from "./practice/PracticeEmpty.js";
import { DayButton, nextOf, PracticeNext } from "./practice/PracticeNext.js";
import { PracticeOptions } from "./practice/PracticeOptions.js";
import { useHadNothing } from "./practice/useHadNothing.js";
import {
  type ChosenLesson,
  DayRow,
  nothingToday,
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
import { type ReactNode, useContext, useEffect, useRef, useState } from "react";
import { LESSON_SIZE, type Skill } from "@app/core";
import { cameBackToLesson, clearLesson, rememberLessonEntry } from "./practiceReturn.js";
import { dutchVoiceAvailable, noVoiceNow, useDutchVoice, voiceNow } from "../practice/speech.js";
import { readFeel, useSoundUnlock } from "../practice/feel.js";
import { lessonSizeOf } from "../services/todayInput.js";
import type { Settings } from "../services/types.js";
import { useServices } from "../services/context.js";
import { serverUnreachable } from "../services/errors.js";
import { ComputerFrameContext, PageSheet, useNativeMode, useNativeModeKnown } from "@app/ui";
import { useHadNoList } from "./today/useHadNoList.js";
import { currentDevice } from "../platform/index.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import { NEW_TEXTS } from "../texts050.js";
import { type Answered, type SessionState } from "./practiceSession.js";
import { useWordInspector } from "./useWordInspector.js";

export { readStartOptions };
export { TopicPractice, TopicPracticeRoute } from "./lesson/TopicLesson.js";

/** The rungs that `?rung=` can name; any other value names none. */
const RUNGS = [1, 2, 3] as const;

/** Practice: start view, one exercise per screen, then a quiet summary. */
export function Practice() {
  const params: { words?: string; rung?: string; start?: string; all?: string; from?: string } =
    useSearch({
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
      atRung={RUNGS.find((r) => String(r) === params.rung)}
      autoStart={params.start === "1"}
      whole={focus !== null && params.all === "1"}
      origin={params.from}
    />
  );
}

function PracticeSession({
  focus,
  atRung,
  autoStart,
  whole,
  origin,
}: {
  focus: string[] | null;
  /** The rung the words are asked at (`rung`). */
  atRung?: 1 | 2 | 3 | undefined;
  autoStart: boolean;
  /** All of the words are asked, also more than a lesson has (`all`). */
  whole: boolean;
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
  const quiet = !useServerSetUp();
  const client = useQueryClient();
  const navigate = useNavigate();
  const inspector = useWordInspector("reading");
  const computer = useContext(ComputerFrameContext);
  // The first tap or key here wakes the sounds, so the first right answer is heard.
  useSoundUnlock();

  const startedAt = useRef(0);
  const [, setLastOptions] = useState<StartOptions & { size?: number; noVoice?: boolean }>(
    readStartOptions,
  );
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
        atRung,
      });
      if (exercises.length === 0) {
        setPhase({ name: "summary", answered: [], skipped: 0, empty: true });
        return;
      }
      // The lesson's number is right from the start: still unknown, the voice is waited for (up to
      // 1 second, with the Start button's spinner). Without one by then, nothing listens.
      const listening =
        voiceNow(client.getQueryData<boolean>(["dutch-voice"])) ??
        (!exercises.some(isListening) || (await dutchVoiceAvailable()));
      startedAt.current = Date.now();
      setPhase({
        name: "session",
        exercises: listening ? exercises : voiceLater(exercises),
        listening,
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
      const exercises = await (chosen === "known"
        ? services.startKnownWords({ ...voice, ...fill, ...(off.length ? { off } : {}) })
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
        ...(focus && atRung ? { rung: String(atRung) } : {}),
        ...(whole ? { all: "1" } : {}),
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
  const finish = (answered: Answered[], skipped: number, state: SessionState) => {
    clearLesson();
    saved(answered);
    setPhase({
      name: "summary",
      answered,
      skipped,
      unchecked: state.unchecked,
      matched: state.exercises.some((x) => x.kind === "pairs"),
      newOnly: state.exercises.every((x) => x.kind === "meet"),
      counts: { total: lessonCounts(state).answered, right: rightFirst(state) },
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
          whole={whole}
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
        <Ending bare={computer && phase.empty}>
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
            unchecked={phase.unchecked}
            matched={phase.matched}
            newOnly={phase.newOnly}
            counts={phase.counts}
            {...(focus
              ? {
                  emptyTitle: "Nothing to practice for these words",
                  emptyText:
                    "Vuurtoren can't make an exercise for them right now. Read a text that uses them, or practice the words that are due.",
                }
              : reviewOnly
                ? {
                    emptyText:
                      "The other due words have no exercise right now. They stay for later.",
                  }
                : {})}
          />
        </Ending>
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
  whole,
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
  /** All the words of `focus`, whatever the lesson size. */
  whole: boolean;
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
  const quiet = !useServerSetUp();
  const computer = useContext(ComputerFrameContext);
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
  const asked = focus && whole ? focus.length : size;
  const overview = usePracticeOverview({
    options: { size, skills },
    live: true,
    enabled: !settings.isPending,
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
  // Read since the page came, also in part, or still good: an old answer does not say that nothing
  // is left.
  const counted =
    (overview.isError && !overview.isFetching) ||
    (!!o && !overview.isPlaceholderData && (overview.isFetchedAfterMount || !overview.isStale));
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
    onStart(asked, effective, aiReady && aiFill, startReviews, noVoice);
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
  const go = () => onStart(asked, effective, aiReady && aiFill, startReviews, noVoice);
  // No group has anything, and nothing was ever studied here.
  const empty =
    !!slips &&
    !slips.known &&
    !slips.more &&
    !slips.mistakes &&
    !slips.met &&
    !!o &&
    o.due === 0 &&
    o.newAvailable === 0 &&
    o.learned === 0 &&
    o.lastSession === null &&
    !o.cardWords;
  // Known at once with words, and else once the exercises are counted or can't be.
  const hasWords = !!(slips?.known || slips?.more || slips?.mistakes || slips?.met);
  const nothingYet = useHadNothing(
    read.error || hasWords ? false : slips && (o || overview.isError) ? empty : undefined,
  );
  // Then PracticeEmpty says it all: nothing about a day that has no exercises.
  const restDay = empty && nothingToday(day.view ?? undefined);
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
    />
  );
  const startLabel = loading
    ? "Preparing…"
    : focus
      ? `Start, ${plural(Math.min(focus.length, asked), "word")}`
      : due === 0 && o && o.newAvailable > 0
        ? `Start · ${o.newAvailable} new`
        : "Start";
  const noDay = anki || restDay || (day.failed && !day.view);
  const serverNote =
    o?.degraded && !quiet ? (
      <p className="k-hint practice-note">
        Vuurtoren can&rsquo;t reach the server that prepares texts, so there are fewer kinds of
        exercise today.
      </p>
    ) : null;
  if (!focus)
    return (
      <PageSheet
        title="Practice"
        // A computer has the next thing in its place.
        line={computer ? undefined : "Practice anything you like here."}
        action={
          computer && !noDay ? (
            <DayButton view={day.view ?? undefined} unseen={unknown} />
          ) : undefined
        }
        next={
          <PracticeNext
            slips={slips}
            {...read}
            empty={o || overview.isError ? empty : undefined}
            onStart={onChoose}
            busy={busy}
            failed={failed}
          />
        }
      >
        <div className={computer ? "pr-body" : "practice-form practice-main"}>
          <PracticeGroups
            wide={computer}
            voice={voice}
            slips={slips}
            onSheet={computer ? nextOf(slips) : null}
            {...read}
            weak={sources.isPending ? undefined : (src?.weak ?? null)}
            weakFresh={freshOf(client, sourcesKey, sources)}
            tomorrow={sources.isPending ? undefined : (src?.tomorrow ?? [])}
            onStart={onChoose}
            busy={busy}
            failed={failed}
            // A computer has the games above the columns: they wait, so that nothing moves.
            empty={computer ? nothingYet : empty}
            head={
              <>
                {empty && !computer ? <PracticeEmpty /> : null}
                {noDay || computer ? null : (
                  <DayRow view={day.view ?? undefined} unseen={unknown} />
                )}
                {computer ? null : serverNote}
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
                {/* Lessons today and the words by skill are on Progress. */}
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
                {computer ? serverNote : null}
                {options}
                {computer && currentDevice().kind !== "android" && readFeel().keysForAnswers ? (
                  <LessonKeys />
                ) : null}
              </>
            }
          />
        </div>
      </PageSheet>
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
      native={!anki}
      day={!anki && !unknown}
    />
  );
}

/**
 * The column of a lesson's end. An empty end on a computer stands on the page's sheet, which has to
 * be the page's own first child, so it has no column.
 */
function Ending({ bare, children }: { bare: boolean; children: ReactNode }) {
  return bare ? children : <div className="practice-done">{children}</div>;
}
