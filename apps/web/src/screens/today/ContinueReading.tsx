/**
 * The text you are reading, under the lesson card: its cover, how much is left, its first unread
 * line and the way on. Without an open text the next story stands in the same place.
 */
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { type CSSProperties, type ReactNode, useEffect } from "react";
import { Button, NoticeLine, SectionHead } from "@app/ui";
import { readLastText, readLastTextAt } from "../../lastText.js";
import { useServices } from "../../services/context.js";
import { nextStory, readStartLevel, shelfLevel, storyToStart } from "../../services/stories.js";
import type { TextListItem } from "../../services/types.js";
import { minutesLeft, pickContinue, pickOpened, readShare, readingWpm } from "../../textPages.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { NEW_TEXTS } from "../../texts050.js";
import { LibraryTextCover, StoryCover } from "../library/LibraryTextCover.js";
import { useOpenStory, useStoryShelf } from "../library/StoriesShelf.js";
import { minutesFor } from "../reader/bookMath.js";
import { Bar } from "./PlateRows.js";
import "./continueReading.css";

/** The sentence that starts at `at`, or that `at` stands in. */
function lineAt(content: string, at: number): string {
  for (const s of new Intl.Segmenter("nl", { granularity: "sentence" }).segment(content)) {
    for (const line of s.segment.split("\n")) {
      if (line.trim() && s.index + s.segment.indexOf(line) + line.trimEnd().length > at)
        return line.trim();
    }
  }
  return "";
}

/** The title shown last, whose lines the loading card keeps room for. */
const TITLE_KEY = "vuurtoren.today.title";

const minutes = (n: number) => `${n} ${n === 1 ? "minute" : "minutes"}`;

/**
 * `main`: its button is the page's filled one. `waiting`: its place on the page is not known yet,
 * so it shows as loading.
 */
export function ContinueReading({ main, waiting }: { main: boolean; waiting: boolean }) {
  const services = useServices();
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    // Plans of older texts follow in the background: ask again until they are all there.
    refetchInterval: (q) => (q.state.data?.some((t) => t.planning) ? 1500 : false),
  });
  // Until the list's reading plans are made: titles and page counts, which is all a book in
  // progress needs. It came last on a phone otherwise, and the page jumped.
  const quick = useQuery({
    queryKey: ["texts", "quick"],
    queryFn: () => services.listTexts({ quick: true }),
    enabled: texts.data === undefined,
  });
  const stories = useStoryShelf();
  const cont = texts.data
    ? pickContinue(texts.data, readLastText(), readLastTextAt())
    : // Without the plans, all but the text known best (which the plans tell): wait for those.
      quick.data
      ? pickOpened(quick.data, readLastText(), readLastTextAt())
      : null;

  // One section all along, so that nothing is made anew as the text comes.
  let title = "Continue reading";
  let body: ReactNode = <Waiting />;
  if (waiting || (!cont && (texts.isPending || stories.isPending))) {
    // Still loading.
  } else if (cont) {
    if (!cont.started) title = "Next to read";
    body = <Open {...cont} main={main} />;
  } else if (stories.isError) {
    body = (
      <NoticeLine
        tone="problem"
        action={{ label: "Try again", onAct: () => void stories.refetch() }}
      >
        {NEW_TEXTS.storiesFailed}
      </NoticeLine>
    );
  } else {
    // Nothing was ever opened or added.
    const story = stories.data
      ? (storyToStart(stories.data, readStartLevel()) ?? nextStory(stories.data, readStartLevel()))
      : null;
    // With no story to show the heading stays "Continue reading".
    if (story)
      title =
        texts.data?.length === 0
          ? "Your first story"
          : story.level === shelfLevel(stories.data!, readStartLevel())
            ? "A story at your level"
            : "Next to read";
    body = story ? (
      <Story story={story} main={main} />
    ) : (
      <div className="cr-none">
        <p>{NEW_TEXTS.noStory}</p>
        <Link to="/library" className="k-link">
          Library <ArrowRight size={14} aria-hidden />
        </Link>
      </div>
    );
  }
  return (
    <section className="td-reading" aria-labelledby="td-reading-title">
      <SectionHead id="td-reading-title" title={title} />
      {body}
    </section>
  );
}

/** The level first and in bold, then the time (204). */
function Meta({ level, time }: { level: string | null | undefined; time: string }) {
  return (
    <p className="cr-meta">
      {level ? (
        <>
          <b>{level}</b> {time}
        </>
      ) : (
        time
      )}
    </p>
  );
}

/** The first unread line, in two lines' room, so nothing moves when it comes. */
function Line({ text }: { text: string | undefined }) {
  return text === undefined ? (
    <div className="cr-q">
      <Bar width="90%" />
    </div>
  ) : (
    <p className="cr-q" lang="nl">
      {text}
    </p>
  );
}

function Open({ text: t, started, main }: { text: TextListItem; started: boolean; main: boolean }) {
  useEffect(() => writeLocal(TITLE_KEY, t.title), [t.title]);
  const services = useServices();
  const line = useQuery({
    queryKey: ["firstLine", t.id, t.lastSegment, t.place?.char],
    queryFn: async () => {
      const view = await services.getReading(t.id);
      if (!view) return "";
      const page = view.plans[Math.min(t.lastSegment, view.plans.length - 1)];
      return lineAt(view.text.content, view.text.place?.char ?? page?.segment.charStart ?? 0);
    },
  });
  const left = minutes(minutesLeft(t, readingWpm()));
  const to = { to: "/read/$textId", params: { textId: t.id } } as const;
  return (
    <div className="cr">
      <Link {...to} className="cr-cover" tabIndex={-1} aria-hidden>
        {/* The line on this cover says how far you are, not how many words you know. */}
        <LibraryTextCover text={{ ...t, coverage: null }} showLabel={false} size="sm" />
        {started ? (
          <span
            className="cr-line"
            style={{ "--done": `${Math.round(readShare(t) * 100)}%` } as CSSProperties}
          />
        ) : null}
      </Link>
      <div className="cr-text">
        <h3 className="cr-t" lang="nl">
          {t.title}
        </h3>
        {/* Minutes, as the reader says them: its pages are screens, not the plan's pages. */}
        <Meta level={t.level ?? t.roughLevel} time={started ? `${left} left` : left} />
        <Line text={line.isError ? "" : line.data} />
        <Link {...to} className={main ? "k-btn k-btn--primary cr-go" : "k-link cr-go"}>
          {started ? "Continue" : "Start reading"}
          {main ? null : <ArrowRight size={14} aria-hidden />}
        </Link>
      </div>
    </div>
  );
}

function Story({
  story,
  main,
}: {
  story: NonNullable<ReturnType<typeof storyToStart>>;
  main: boolean;
}) {
  const openStory = useOpenStory();
  useEffect(() => writeLocal(TITLE_KEY, story.title), [story.title]);
  const act = {
    disabled: openStory.isPending,
    onClick: () => openStory.mutate(story.slug),
  };
  return (
    <div className="cr">
      <span className="cr-cover" aria-hidden>
        <StoryCover
          slug={story.slug}
          textId={story.textId}
          title={story.title}
          kind="story"
          showLabel={false}
          size="sm"
        />
      </span>
      <div className="cr-text">
        <h3 className="cr-t" lang="nl">
          {story.title}
        </h3>
        <Meta level={story.level} time={minutes(minutesFor(story.words, readingWpm()))} />
        <Line text={story.line} />
        {main ? (
          <Button variant="primary" className="cr-go" {...act}>
            Start reading
          </Button>
        ) : (
          <button type="button" className="k-link cr-go" {...act}>
            Start reading <ArrowRight size={14} aria-hidden />
          </button>
        )}
      </div>
    </div>
  );
}

/** The card while its text loads: the card's own lines, so nothing under it moves when it comes. */
function Waiting() {
  return (
    <div className="cr" aria-hidden data-waiting="">
      <span className="cr-cover k-skeleton" />
      <div className="cr-text">
        <div className="cr-t">
          {readLocal(TITLE_KEY) ? (
            <span className="k-skeleton" lang="nl">
              {readLocal(TITLE_KEY)}
            </span>
          ) : (
            <Bar width="70%" />
          )}
        </div>
        <div className="cr-meta">
          <Bar width="8rem" />
        </div>
        <Line text={undefined} />
        <div className="cr-go">
          <Bar width="6rem" />
        </div>
      </div>
    </div>
  );
}
