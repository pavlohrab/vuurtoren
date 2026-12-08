/**
 * Today, on top of Read: the text to continue (or a story at the learner's level to start with)
 * as one card with the page's primary button, and what is due today in Words as one row. Its
 * heading is for screen readers only. "Finish setting up" sits above it while there is no language profile.
 */
import { readToday } from "../lessonToday.js";
import { storyCoverUrl } from "../../services/storyCovers.js";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowRight, BookOpen, Check } from "lucide-react";
import { type CSSProperties, useState } from "react";
import { Button, Skeleton, TextCover } from "@app/ui";
import { readLastText, readLastTextAt } from "../../lastText.js";
import { useServices } from "../../services/context.js";
import { readStartLevel, storyToStart } from "../../services/stories.js";
import { pickContinue, pickOpened, pagesOf } from "../../textPages.js";
import { plural } from "../../format.js";
import { useOpenStory, useStoryShelf } from "./StoriesShelf.js";
import { LibraryTextCover } from "./LibraryTextCover.js";
import { useToday } from "../../today.js";
import { iosBrowser } from "../../pwa/pwa.js";
import { IosInstall } from "../../pwa/PwaControls.js";
import { readLocal, writeLocal } from "../../storage/local.js";
import { DEFAULT_WPM, minutesFor } from "../reader/bookMath.js";
import "./today.css";

/** About how long the reviews take: four cards a minute, at least a minute. */
export function reviewMinutes(cards: number): number {
  return Math.max(1, Math.round(cards / 4));
}

const fmt = (n: number) => n.toLocaleString("en");
/** The learner's reading speed, as the reader measures it (words a minute). */
const readingWpm = () => {
  try {
    return Number(localStorage.getItem("vuurtoren-reading-wpm")) || DEFAULT_WPM;
  } catch {
    return DEFAULT_WPM;
  }
};
export function TodayStrip() {
  const services = useServices();
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
    staleTime: Infinity,
  });
  return (
    <>
      {profile.data === null ? (
        <Link to="/welcome" className="today-setup">
          <span className="today-setup-title">Finish setting up</span>
          <span className="today-setup-hint">
            Two questions, and your first story is ready at your level.
          </span>
          <ArrowRight size={16} aria-hidden />
        </Link>
      ) : null}
      <IosHint />
      <section className="today" aria-labelledby="today-h">
        <h2 className="k-sr" id="today-h">
          Today
        </h2>
        <ContinueSlot />
        {/* The day's learning, a quiet row of its own under the book (S3). */}
        <TodayRow />
      </section>
    </>
  );
}

/** The text to continue, else a story at the learner's level, with the page's one primary. */
function ContinueSlot() {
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
  const openStory = useOpenStory();
  const cont = texts.data
    ? pickContinue(texts.data, readLastText(), readLastTextAt())
    : // Without the plans, all but the text known best (which the plans tell): wait for those.
      quick.data
      ? pickOpened(quick.data, readLastText(), readLastTextAt())
      : null;

  if (!cont && texts.isPending) return <ContinueWaiting />;
  if (cont) {
    const t = cont.text;
    const { page, pages, done } = pagesOf(t);
    return (
      <div className="today-continue">
        <Link
          to="/read/$textId"
          params={{ textId: t.id }}
          className="today-cover"
          tabIndex={-1}
          aria-hidden
        >
          <LibraryTextCover text={t} showLabel={false} size="sm" />
        </Link>
        <div className="today-continue-main">
          <span className="today-kicker">{cont.started ? "Continue reading" : "Next to read"}</span>
          <Link to="/read/$textId" params={{ textId: t.id }} className="today-text-title">
            {t.title}
          </Link>
          <span className="today-meta">
            {cont.started
              ? `Page ${page} of ${pages} · ${minutesFor(Math.round(t.wordCount * (1 - done)), readingWpm())} min left`
              : plural(pages, "page")}
          </span>
          {cont.started ? (
            <span
              className="today-progress"
              style={{ "--done": `${Math.round(done * 100)}%` } as CSSProperties}
              aria-hidden
            />
          ) : null}
        </div>
        <Link
          to="/read/$textId"
          params={{ textId: t.id }}
          className="k-btn k-btn--primary today-go"
        >
          {cont.started ? "Continue" : "Start reading"} <ArrowRight size={16} aria-hidden />
        </Link>
      </div>
    );
  }
  const story = stories.data ? storyToStart(stories.data, readStartLevel()) : null;
  if (stories.isPending) return <ContinueWaiting />;
  if (!story) {
    return (
      <div className="today-continue">
        <span className="today-icon" aria-hidden>
          <BookOpen size={20} />
        </span>
        <div className="today-continue-main">
          <span className="today-kicker">Nothing open</span>
          <span className="today-meta">Pick a story below, or add a text of your own.</span>
        </div>
      </div>
    );
  }
  return (
    <div className="today-continue">
      <span className="today-cover" aria-hidden>
        <TextCover
          title={story.title}
          kind="paste"
          showLabel={false}
          size="sm"
          imageUrl={storyCoverUrl(story.slug) ?? null}
        />
      </span>
      <div className="today-continue-main">
        <span className="today-kicker">A story at your level · about {story.level}</span>
        <span className="today-text-title">{story.title}</span>
        <span className="today-meta">
          {fmt(story.words)} words · you know {Math.round(story.coverage * 100)}%
        </span>
      </div>
      <Button
        variant="primary"
        className="today-go"
        disabled={openStory.isPending}
        onClick={() => openStory.mutate(story.slug)}
      >
        Start reading <ArrowRight size={16} aria-hidden />
      </Button>
    </div>
  );
}

/** The card while its text loads: the card's own lines, so nothing under it moves when it comes. */
function ContinueWaiting() {
  const bar = (className: string, width: string) => (
    <span className={className}>
      <span className="k-skeleton" style={{ width }}>
        {"\u00a0"}
      </span>
    </span>
  );
  return (
    <div className="today-continue" aria-hidden data-waiting="">
      <span className="today-cover k-skeleton" />
      <div className="today-continue-main">
        {bar("today-kicker", "8rem")}
        {bar("today-text-title", "70%")}
        {bar("today-meta", "10rem")}
        <span className="today-progress" />
      </div>
      <span className="k-btn today-go k-skeleton" style={{ width: "8rem" }} />
    </div>
  );
}

/**
 * Today under the book: the cards due and the exercises due, each a link that starts
 * it, with what the daily limit keeps for tomorrow said up front. The same counts as on Words
 * and Practice (TODAY-1).
 */
function TodayRow() {
  const today = useToday();
  if (!today.ready) return <Skeleton className="today-line" style={{ height: 20 }} />;
  const { cards, exercises, newWords } = today;
  const done = exercises === 0 && readToday() > 0;
  // Nothing due, but new words Practice starts a lesson with (as Practice decides).
  const fresh = exercises === 0 && !done && newWords > 0;
  return (
    <div className="today-line" role="group" aria-label="Today">
      {/* Two tiles (mock 14, A): a number each; the one with work is outlined. */}
      <Link
        to="/review"
        search={{ from: "read" }}
        className="today-tile"
        {...(cards ? { "data-due": "" } : {})}
      >
        {/* No aria-label: the name is what the tile says, so voice control can say it (U5). */}
        <span className="today-tile-n">
          {cards ? fmt(cards) : <Check size={20} aria-hidden />}
        </span>{" "}
        <span className="today-tile-l">
          {cards ? (cards === 1 ? "card today" : "cards today") : "No cards today"}
        </span>
      </Link>
      <Link
        to="/practice"
        search={{ from: "read" }}
        className="today-tile"
        {...(exercises > 0 || fresh ? { "data-due": "" } : {})}
      >
        <span className="today-tile-n">
          {exercises > 0 ? fmt(exercises) : fresh ? fmt(newWords) : <Check size={20} aria-hidden />}
        </span>{" "}
        <span className="today-tile-l">
          {exercises > 0
            ? exercises === 1
              ? "exercise today"
              : "exercises today"
            : done
              ? "practice done"
              : fresh
                ? newWords === 1
                  ? "new word to practise"
                  : "new words to practise"
                : "No exercises today"}
        </span>
      </Link>
      {today.limit ? <span className="today-line-limit">{today.limit}</span> : null}
    </div>
  );
}

const IOS_HINT = "vuurtoren.iosHint";

/** IOS7: once, on an iPhone or iPad in Safari: add it to the Home Screen (Settings has it too). */
function IosHint() {
  const [shown, setShown] = useState(() => iosBrowser() && readLocal(IOS_HINT) !== "done");
  if (!shown) return null;
  return (
    <IosInstall
      onDismiss={() => {
        writeLocal(IOS_HINT, "done");
        setShown(false);
      }}
    />
  );
}
