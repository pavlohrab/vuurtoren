/** What a person chooses to do: the day's row, and the words, exercises and games. */
import { Link } from "@tanstack/react-router";
import { ArrowRight, Lighthouse } from "lucide-react";
import { type ReactNode, useId } from "react";
import type { ExerciseKind } from "@app/core";
import { RowLink, SectionHead, Skeleton, Slip } from "@app/ui";
import type { Slips } from "../../services/todayTypes.js";
import type { PracticeOptions, TodayView } from "../../services/types.js";
import { ErrorNotice } from "../../shell/ErrorNotice.js";
import { NEW_TEXTS } from "../../texts050.js";
import { countLine } from "../../todayText.js";
import "./practice.css";

/** A lesson of one kind, of named words, or "more": the next new words. */
export type ChosenLesson = PracticeOptions | "more";

export interface Failed {
  from: string;
  /** Null when the lesson came back empty. */
  error: unknown;
}

/** The day, with Today's own number, as a row to Today. `view` undefined: not read yet. */
export function DayRow({ view }: { view: TodayView | undefined }) {
  const line = view ? countLine(view) : null;
  return (
    <ul className="k-list pg-day">
      <li>
        <RowLink
          icon={<Lighthouse size={20} />}
          label={line ?? <Skeleton style={{ width: "11rem", height: "0.8em" }} />}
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

export function PracticeGroups({
  slips,
  onStart,
  busy,
  failed,
}: {
  /** Undefined until they are read. */
  slips: Slips | undefined;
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
      onOpen={() => onStart(o, from)}
      busy={busy === from}
      error={said(from, o)}
    />
  );
  const { more, mistakes, met } = slips ?? {};
  const pairs: ChosenLesson = { kinds: ["pairs"] };
  return (
    <>
      {!slips || more || mistakes || met ? (
        <Group
          title="Words"
          action={
            <Link to="/words" className="k-link k-link--sm">
              All your words <ArrowRight size={14} aria-hidden />
            </Link>
          }
        >
          {slips ? (
            <div className="k-slips">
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
            <Skeleton style={{ width: "100%", height: 108, borderRadius: 0 }} />
          )}
        </Group>
      ) : null}
      <Group title="Exercises">
        <ul className="k-list">
          {EXERCISES.map(({ id, kind, label }) => (
            <li key={id}>
              <RowLink
                label={label}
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
            title="Tap the pairs"
            onOpen={() => onStart(pairs, "pairs")}
            busy={busy === "pairs"}
            error={said("pairs", pairs)}
          />
        </div>
      </Group>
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
