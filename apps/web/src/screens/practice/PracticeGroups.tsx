/** What a person chooses to do: the day's row, and the words, exercises and games. */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, Lighthouse } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { ExerciseKind } from "@app/core";
import { RowLink, SectionHead, Skeleton, Slip } from "@app/ui";
import { androidListenAvailable } from "../../platform/androidListen.js";
import { currentDevice } from "../../platform/index.js";
import { NO_VOICE_BROWSER } from "../../practice/speech.js";
import type { LessonSources, PracticeOptions, TodayView } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { OPENED } from "../../shell/pages.js";
import { NEW_TEXTS } from "../../texts050.js";
import { countLine } from "../../todayText.js";
import { BackTomorrow } from "./BackTomorrow.js";
import { GrammarTopics } from "./GrammarGroup.js";
import { usePlace } from "./usePlace.js";
import { useVoiceLine } from "./useVoiceLine.js";
import type { Fresh, PracticeSlips } from "./usePracticeSlips.js";
import "./practice.css";

/** A lesson of one kind, of named words, or "more": the next new words. */
export type ChosenLesson = PracticeOptions | "more";

export interface Failed {
  from: string;
  /** Null when the lesson came back empty. */
  error: unknown;
}

/** The day, with Today's own number, as a row to Today. `view` undefined: not read yet. */
/** Today has counted and found nothing to do that day. */
export const nothingToday = (view: TodayView | undefined): boolean =>
  !!view && !view.counting && !view.next && view.progress.total === 0;

export function DayRow({ view, unseen }: { view: TodayView | undefined; unseen: boolean }) {
  // A day with nothing to do says what Today says that day.
  const none = nothingToday(view);
  const line = none ? "No exercises today" : view ? countLine(view) : null;
  return (
    <ul
      className="k-list pg-day"
      // Until the word mode is known the row holds its place, and nobody sees it.
      {...(unseen ? { "aria-hidden": true, style: { visibility: "hidden" as const } } : {})}
    >
      <li>
        <RowLink
          icon={<Lighthouse size={20} />}
          label={
            line ?? (
              <span className="pg-line">
                {"\u00a0"}
                <Skeleton style={{ width: "11rem", height: "0.8em" }} />
              </span>
            )
          }
          line="Open Today"
          link={<Link to="/" />}
        />
      </li>
    </ul>
  );
}

const EXERCISES: { id: string; kind: ExerciseKind; label: ReactNode }[] = [
  {
    id: "gender",
    kind: "gender",
    label: (
      <>
        <span lang="nl">de</span> or <span lang="nl">het</span>?
      </>
    ),
  },
  { id: "scramble", kind: "scramble", label: "Put the words in order" },
  { id: "cloze", kind: "cloze-typed", label: "Fill in the missing word" },
  { id: "dictation", kind: "dictation", label: "Write what you hear" },
  { id: "say", kind: "say", label: "Say this sentence" },
];

/** Under "Write what you hear" without a Dutch voice. */
const noVoiceLine = (show: "seen" | "room") => (
  <span style={show === "room" ? { visibility: "hidden" } : undefined}>
    {currentDevice().kind === "browser" ? NO_VOICE_BROWSER : "Needs a Dutch voice"}
  </span>
);

export function PracticeGroups({
  slips,
  fresh,
  error,
  retry,
  onStart,
  busy,
  failed,
  wide,
  weak,
  weakFresh,
  tomorrow,
  head,
  foot,
  end,
  empty = false,
  voice,
}: PracticeSlips & {
  /** Whether this device has a Dutch voice; undefined while the check runs. */
  voice: boolean | undefined;
  /** Nothing to practice yet: no words, exercises or games, only the grammar topics. */
  empty?: boolean;
  wide: boolean;
  weak: LessonSources["weak"] | undefined;
  weakFresh: Fresh;
  /** Undefined until it is read. */
  tomorrow: string[] | undefined;
  /** Before the groups, after them, and last. */
  head: ReactNode;
  foot: ReactNode;
  end: ReactNode;
  onStart: (o: ChosenLesson, from: string) => void;
  busy: string | null;
  failed: Failed | null;
}) {
  const said = (from: string, o: ChosenLesson) =>
    failed?.from !== from ? null : failed.error === null ? (
      <p className="k-hint pg-said" role="status">
        {NEW_TEXTS.nothingHere}
      </p>
    ) : (
      <ErrorNotice
        error={failed.error}
        title="The lesson could not be prepared."
        onRetry={() => onStart(o, from)}
      />
    );
  const slip = (
    from: string,
    title: string,
    keys: string[],
    words: string[],
    o: ChosenLesson,
    extra: { big?: string; line?: string; missed?: boolean } = {},
  ) => (
    <Slip
      title={title}
      big={extra.big ?? String(keys.length)}
      words={words}
      {...(extra.line ? { line: extra.line } : {})}
      {...(extra.missed ? { missed: true } : {})}
      {...(fresh === "now" || busy === from
        ? { onOpen: () => onStart(o, from), busy: busy === from }
        : { held: fresh === "old" ? ("hidden" as const) : ("shown" as const) })}
      error={said(from, o)}
    />
  );
  // "Say this sentence" is in the list only where the app can listen.
  const listens = useQuery({
    queryKey: ["android-listen"],
    queryFn: androidListenAvailable,
    staleTime: Infinity,
  }).data;
  const voiceLine = useVoiceLine(voice);
  const { more, mistakes, met } = slips ?? {};
  const hasWords = !!(more || mistakes || met);
  // By the size of the screen, as the slips stand differently on it. Usual: three slips.
  const at = wide ? "wide" : "phone";
  const [wordsRef, wordsHeight] = usePlace(
    `words.${at}`,
    wide ? 266 : 285,
    !!slips && !error,
    !hasWords,
  );
  const [laterRef, laterHeight] = usePlace(
    `tomorrow.${at}`,
    0,
    wide && !!tomorrow,
    !tomorrow?.length,
  );
  const pairs: ChosenLesson = { kinds: ["pairs"] };
  const words =
    !empty && (error || hasWords || (!slips && wordsHeight > 0)) ? (
      <Group
        title="Words"
        action={
          <Link to="/words" state={OPENED} className="k-link k-link--sm">
            All your words <ArrowRight size={14} aria-hidden />
          </Link>
        }
      >
        {error ? (
          <ErrorNotice error={error} title="The words could not be loaded." onRetry={retry} />
        ) : slips ? (
          <div className="k-slips" ref={wordsRef}>
            {more
              ? slip("more", "More new words", more.keys, more.words, "more", {
                  big: `+${more.keys.length}`,
                })
              : null}
            {mistakes
              ? slip(
                  "mistakes",
                  "Your mistakes this week",
                  mistakes.keys,
                  mistakes.words,
                  { keys: mistakes.keys },
                  { missed: true },
                )
              : null}
            {met
              ? slip(
                  "met",
                  "Words you met while reading",
                  met.keys,
                  met.words,
                  { keys: met.keys },
                  { line: met.title },
                )
              : null}
          </div>
        ) : (
          <Skeleton style={{ width: "100%", height: wordsHeight, borderRadius: 0 }} />
        )}
        {wide ? (
          <div ref={laterRef} style={tomorrow ? undefined : { height: laterHeight }}>
            <BackTomorrow words={tomorrow ?? []} />
          </div>
        ) : null}
      </Group>
    ) : null;
  // Without a topic there is no heading: the way to all of them is a row under the other groups.
  const noTopics = !error && slips?.topics.length === 0 && weak === null;
  const allTopics = noTopics ? (
    <ul className="k-list">
      <li>
        <RowLink label="All grammar topics" link={<Link to="/grammar" />} />
      </li>
    </ul>
  ) : null;
  const grammar = noTopics ? null : (
    <Group
      title="Grammar"
      action={
        <Link to="/grammar" className="k-link k-link--sm">
          All grammar topics <ArrowRight size={14} aria-hidden />
        </Link>
      }
    >
      <GrammarTopics
        topics={error ? [] : slips?.topics}
        weak={weak}
        fresh={fresh}
        weakFresh={weakFresh}
        place={at}
      />
    </Group>
  );
  const rest = empty ? null : (
    <>
      <Group title="Exercises">
        <ul className="k-list">
          {EXERCISES.filter(({ id }) => id !== "say" || listens).map(({ id, kind, label }) => (
            <li key={id}>
              <RowLink
                label={label}
                line={voiceLine && kind === "dictation" ? noVoiceLine(voiceLine) : undefined}
                onOpen={() => onStart({ kinds: [kind] }, id)}
                busy={busy === id}
              />
              {said(id, { kinds: [kind] })}
            </li>
          ))}
        </ul>
      </Group>
      <Group title="Games">
        <div className="k-slips pg-games">
          <Slip
            title="Match the pairs"
            onOpen={() => onStart(pairs, "pairs")}
            busy={busy === "pairs"}
            error={said("pairs", pairs)}
          />
        </div>
      </Group>
    </>
  );
  // Two columns on a computer: what you have on the left, what you can do on the right.
  return wide ? (
    <>
      <div className="pg-col">
        {head}
        {words}
        {grammar}
        {foot}
      </div>
      <div className="pg-col">
        {rest}
        {allTopics}
        {end}
      </div>
    </>
  ) : (
    <>
      {head}
      {words}
      {grammar}
      {rest}
      {allTopics}
      {foot}
      {end}
    </>
  );
}

function Group({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <section className="pg-group" aria-labelledby={id}>
      <SectionHead title={title} id={id} action={action} />
      {children}
    </section>
  );
}
