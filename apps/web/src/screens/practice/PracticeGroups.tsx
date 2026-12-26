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
import { countLine } from "../../todayText.js";
import { BackTomorrow } from "./BackTomorrow.js";
import { GAMES, GamesShelf } from "./GamesShelf.js";
import { GrammarTopics } from "./GrammarGroup.js";
import type { nextOf } from "./PracticeNext.js";
import { Said } from "./Said.js";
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

/** Starts a chosen lesson; `from` is what was pressed. */
export type StartChosen = (o: ChosenLesson, from: string) => void;

/** Today has counted and found nothing to do that day. */
export const nothingToday = (view: TodayView | undefined): boolean =>
  !!view && !view.counting && !view.next && view.progress.total === 0;

/** A day with nothing to do says what Today says that day. Null while it is read. */
export const dayLine = (view: TodayView | undefined): string | null =>
  nothingToday(view) ? "No exercises today" : view ? countLine(view) : null;

/** The day, with Today's own number, as a row to Today. `view` undefined: not read yet. */
export function DayRow({ view, unseen }: { view: TodayView | undefined; unseen: boolean }) {
  const line = dayLine(view);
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
  onSheet = null,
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
  /** The slip that stands on the sheet of a computer, so it is not here. */
  onSheet?: ReturnType<typeof nextOf>;
  onStart: StartChosen;
  busy: string | null;
  failed: Failed | null;
}) {
  const said = (from: string, o: ChosenLesson) => (
    <Said failed={failed} from={from} lesson={o} onStart={onStart} />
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
  const hasSlips = [more && "more", mistakes && "mistakes", met && "met"].some(
    (id) => id && id !== onSheet,
  );
  // By the kind of screen, as the slips stand differently on it. Usual: three slips on a phone,
  // and two on a computer, where the first is on the sheet.
  const at = wide ? "computer" : "phone";
  // Under 400 px two of a phone's cards take one more line.
  const phoneWords = window.innerWidth < 400 ? 264 : 242;
  const [wordsRef, wordsHeight] = usePlace(
    // A phone has kept the height of its older, higher cards under "words.phone".
    wide ? "words.computer" : "cards.phone",
    wide ? 199 : phoneWords,
    !!slips && !error,
    !hasWords,
  );
  const [laterRef, laterHeight] = usePlace(
    `tomorrow.${at}`,
    0,
    wide && !!tomorrow,
    !tomorrow?.length,
  );
  // A computer says on the sheet that the words can't be read. With nothing else to name, the way
  // to all of them is a row.
  const wordsRow = wide && (error || (slips && !hasSlips));
  const words =
    !empty && (error || hasWords || (!slips && wordsHeight > 0)) ? (
      <Group
        title="Words"
        action={
          wordsRow ? null : (
            <Link to="/words" state={OPENED} className="k-link k-link--sm">
              All your words <ArrowRight size={14} aria-hidden />
            </Link>
          )
        }
      >
        {wordsRow ? (
          <div ref={wordsRef}>
            <ul className="k-list">
              <li>
                <RowLink label="All your words" link={<Link to="/words" state={OPENED} />} />
              </li>
            </ul>
          </div>
        ) : error ? (
          <ErrorNotice error={error} title="The words could not be loaded." onRetry={retry} />
        ) : slips ? (
          <div className="k-slips" ref={wordsRef}>
            {more && onSheet !== "more"
              ? slip("more", "More new words", more.keys, more.words, "more", {
                  big: `+${more.keys.length}`,
                })
              : null}
            {mistakes && onSheet !== "mistakes"
              ? slip(
                  "mistakes",
                  "Your mistakes this week",
                  mistakes.keys,
                  mistakes.words,
                  { keys: mistakes.keys },
                  { missed: true },
                )
              : null}
            {met && onSheet !== "met"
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
  const allTopicsRow = noTopics ? (
    <li>
      <RowLink label="All grammar topics" link={<Link to="/grammar" />} />
    </li>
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
  const exercises = (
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
        {wide ? allTopicsRow : null}
      </ul>
    </Group>
  );
  // A computer has the games over the whole width, and three columns under them.
  if (wide)
    return (
      <>
        {head}
        {empty ? null : (
          <Group title="Games">
            <GamesShelf
              games={GAMES}
              onPlay={({ id, kind }) => onStart({ kinds: [kind] }, id)}
              busy={busy}
              said={({ id, kind }) => said(id, { kinds: [kind] })}
            />
          </Group>
        )}
        <div className="pr-cols">
          {words ? <div className="pr-col">{words}</div> : null}
          {grammar ? <div className="pr-col pr-col--grammar">{grammar}</div> : null}
          {empty ? null : <div className="pr-col">{exercises}</div>}
        </div>
        {end}
        {foot}
      </>
    );
  return (
    <>
      {head}
      {words}
      {grammar}
      {empty ? null : (
        <>
          {exercises}
          <Group title="Games">
            <div className="k-slips pg-games">
              {GAMES.map(({ id, kind, title }) => (
                <Slip
                  key={id}
                  title={title}
                  onOpen={() => onStart({ kinds: [kind] }, id)}
                  busy={busy === id}
                  error={said(id, { kinds: [kind] })}
                />
              ))}
            </div>
          </Group>
        </>
      )}
      {allTopicsRow ? <ul className="k-list">{allTopicsRow}</ul> : null}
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
