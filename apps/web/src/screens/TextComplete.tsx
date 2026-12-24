/**
 * The end of a text: the mark with its chime, what the person knew, the day, the words to
 * practice, what to read next, and rows for the rest. No confetti.
 */
import { type ReactNode, useEffect, useRef } from "react";
import { play as playSound } from "../practice/feel.js";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { BookOpen, MessagesSquare, RotateCcw } from "lucide-react";
import { LESSON_SIZE } from "@app/core";
import { Button, formatNumber as fmt, RowLink, Skeleton, useNativeMode } from "@app/ui";
import { readLastText } from "../lastText.js";
import { useServices } from "../services/context.js";
import { lessonSizeOf } from "../services/todayInput.js";
import { isFinished, pickContinue } from "../textPages.js";
import { useAIReady } from "./StoryForm.js";
import { LibraryTextCover, StoryCover } from "./library/LibraryTextCover.js";
import { useOpenStory, useStoryShelf } from "./library/StoriesShelf.js";
import { nextStory, readStartLevel, storySlugOf } from "../services/stories.js";
import { coverLine } from "./library/coverLine.js";
import { plural } from "../format.js";
import { UpLink } from "../shell/UpLink.js";
import "./textComplete.css";

/** The end reached with less than 90% of the text seen for 2 s (a scrub, a jump, a fast scroll). */
const END_NOT_READ = "You reached the end. Some parts of the text are still unread.";

/** From this many tapped words, the end of a text offers to practice them. */
export const PRACTICE_FROM = 2;

export function TextComplete({
  textId,
  title,
  lang,
  sourceRef,
  share,
  tapped,
  countedAtOpen,
  onDaySaid,
  sidebar,
  credit,
  onReadAgain,
}: {
  textId: string;
  title: string;
  lang: string;
  sourceRef: string | null | undefined;
  /** The share of known words that the ⋯ menu has, in whole percent, rounded down. */
  share: number;
  /** The words tapped in this text. */
  tapped: readonly string[];
  /** Whether the day already counted when the text opened. */
  countedAtOpen: Promise<boolean>;
  /** The line about the day stands on the page. */
  onDaySaid?: () => void;
  /** The sidebar's button, first in the bar. */
  sidebar?: ReactNode;
  credit?: ReactNode;
  onReadAgain: () => void;
}) {
  const services = useServices();
  const native = useNativeMode();
  // Talk needs the learner's own AI: without one the link would lead to a setup page.
  const aiReady = useAIReady();
  const words = useQuery({
    queryKey: ["textWords", textId],
    queryFn: () => services.textWords(textId),
    retry: false,
  });
  // Asked again on every end card: the list cached before the finish does not have it yet.
  const texts = useQuery({
    queryKey: ["texts"],
    queryFn: () => services.listTexts(),
    refetchOnMount: "always",
  });
  const others = (texts.data ?? []).filter((t) => t.id !== textId);
  // Read to the end by the seen ranges, from the list (it counts pages read on older apps too).
  // Undefined until the list asked after the finish is in, so the line never flips.
  const self = texts.isFetchedAfterMount ? texts.data?.find((t) => t.id === textId) : undefined;
  const finished = self ? isFinished(self) : undefined;
  const last = readLastText();
  const next = pickContinue(others, last === textId ? null : last);
  const stories = useStoryShelf();
  const openStory = useOpenStory();

  const list = words.data ?? [];
  const inAnki = list.filter(
    (w) => w.entry.anki.status !== "absent" && w.entry.anki.status !== "unavailable",
  ).length;
  const toDecide = list.filter((w) => w.entry.anki.status === "absent").length;
  const keys = list.map((w) => w.key);
  const chips = tapped.length >= PRACTICE_FROM ? tapped : [];
  // The words that were tapped; with fewer than two, the text's new words.
  const practice = chips.length ? chips : keys;
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const size = settings.data ? lessonSizeOf(settings.data) : LESSON_SIZE;
  const storyEnd = useQuery({
    queryKey: ["storyEnd", textId],
    queryFn: () => services.storyEnd(textId),
    staleTime: Infinity,
    gcTime: 0,
  });
  const madeCount = useQuery({
    queryKey: ["dayCountedByText", textId],
    queryFn: async () => !(await countedAtOpen) && (await services.todayCounts()).counts,
    staleTime: Infinity,
    gcTime: 0,
  });
  // Only for a finished text: a day can count by its reading while the end was only jumped to.
  const daySays = finished === true && madeCount.data === true;
  useEffect(() => {
    if (daySays) onDaySaid?.();
  }, [daySays, onDaySaid]);
  const levelLine = storyEnd.data?.levelLine ?? false;
  useEffect(() => {
    if (levelLine) void services.storyEndSeen();
  }, [levelLine, services]);
  const isStory = storySlugOf(sourceRef) !== null;
  const said =
    finished === undefined || !storyEnd.data
      ? null
      : !finished
        ? END_NOT_READ
        : storyEnd.data.knows90
          ? `You knew ${share}% of the words in ${isStory ? "this story" : "this text"}.`
          : `You finished the ${isStory ? "story" : "text"}.`;
  const talkWords = list.slice(0, 6).map((w) => w.lemma);
  // Next: an unread story near the learner's level, else one of their own texts.
  const story = stories.data ? nextStory(stories.data, readStartLevel()) : null;
  const nextLine = story
    ? coverLine(story.level, story.newWords)
    : next
      ? coverLine(next.text.level ?? next.text.roughLevel, next.text.newTypes)
      : null;

  // One filled button: Read next when nothing was tapped, or there is nothing to practice.
  const nextIsMain = tapped.length === 0 || (practice.length === 0 && !words.isPending);
  const practiceIsMain = !nextIsMain || !(story || next || stories.isPending || texts.isPending);

  useEffect(() => {
    playSound("done");
  }, []);
  // The title takes the focus as the page opens, as PageHead's does.
  const h1 = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    h1.current?.focus({ preventScroll: true });
  }, []);

  return (
    <>
      {/* The bar over the reader, with the way back and the title only. */}
      <header className="rbar rbar--end" data-look="0.5">
        {sidebar}
        <div className="rbar-head">
          <UpLink to="/library" className="rbar-back" aria-label="Library">
            <span className="rbar-library">‹ Library</span>
          </UpLink>
          <div className="rbar-names">
            <h1
              ref={h1}
              className="rbar-title text-done-title"
              tabIndex={-1}
              lang={lang}
              dir="auto"
            >
              {title}
            </h1>
          </div>
        </div>
      </header>
      <div className="reader-page">
        <section className="text-done" data-look="0.5" aria-label={title}>
          {/* A checkmark that draws itself, with the three-note chime. */}
          <svg className="text-done-check" viewBox="0 0 40 40" aria-hidden>
            <circle cx="20" cy="20" r="16" pathLength="100" />
            <path d="M12 20.5l5.5 5.5L28.5 14" pathLength="30" />
          </svg>
          <div className="text-done-block">
            {said ? <p className="text-done-said">{said}</p> : null}
            {daySays ? (
              <p className="text-done-day">You finished a text, so today counts.</p>
            ) : null}
            {levelLine ? (
              <p className="text-done-day">
                Mark the words you know already, many at once.{" "}
                <Link to="/words/sort" className="text-done-level">
                  Check your level
                </Link>
              </p>
            ) : null}
            {practice.length > 0 ? (
              <section
                className="text-done-practice"
                aria-label={chips.length ? "Practice the words you tapped" : "Practice"}
              >
                {chips.length > 0 ? (
                  <div className="page-end-chips" lang="nl">
                    {chips.slice(0, 6).map((k) => (
                      <span key={k} className="page-end-chip">
                        {k}
                      </span>
                    ))}
                    {chips.length > 6 ? (
                      <span className="page-end-chip">+{chips.length - 6}</span>
                    ) : null}
                  </div>
                ) : null}
                <Link
                  to="/practice"
                  search={{ words: practice.join(","), from: `done:${textId}` }}
                  className={`k-btn k-btn--${practiceIsMain ? "primary" : "secondary"}`}
                >
                  {practice.length === 1
                    ? "Practice this word"
                    : practice.length > size
                      ? `Practice ${size} of these words`
                      : `Practice these ${plural(practice.length, "word")}`}
                </Link>
              </section>
            ) : null}
            {story || next ? (
              <div className="text-done-nextcard">
                <span className="text-done-cover" aria-hidden>
                  {story ? (
                    <StoryCover
                      slug={story.slug}
                      textId={story.textId}
                      title={story.title}
                      kind="story"
                      showLabel={false}
                      size="sm"
                    />
                  ) : (
                    <LibraryTextCover text={next!.text} showLabel={false} size="sm" />
                  )}
                </span>
                <div className="text-done-nextmain">
                  <span className="text-done-nexttitle" lang="nl" dir="auto">
                    {story ? story.title : next!.text.title}
                  </span>
                  {nextLine ? <span className="text-done-nextmeta">{nextLine}</span> : null}
                  <div className="text-done-nextgo">
                    {story ? (
                      <Button
                        variant={nextIsMain ? "primary" : "secondary"}
                        busy={openStory.isPending}
                        onClick={() => openStory.mutate(story.slug)}
                      >
                        Read next
                      </Button>
                    ) : (
                      <Link
                        to="/read/$textId"
                        params={{ textId: next!.text.id }}
                        className={`k-btn k-btn--${nextIsMain ? "primary" : "secondary"}`}
                      >
                        Read next
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            ) : null}
            {words.isPending ? <Skeleton style={{ height: 72, width: "100%" }} /> : null}
            <ul className="k-list text-done-rows">
              {list.length > 0 ? (
                <>
                  <li>
                    <div className="k-row">
                      <span className="k-row-main">New words</span>
                      <span className="k-row-end">{fmt(list.length)}</span>
                    </div>
                  </li>
                  <li>
                    <div className="k-row">
                      <span className="k-row-main">{native ? "In your words" : "In Anki"}</span>
                      <span className="k-row-end">{fmt(inAnki)}</span>
                    </div>
                  </li>
                  <li>
                    <div className="k-row">
                      <span className="k-row-main">Still to sort</span>
                      <span className="k-row-end text-done-learn">
                        <Link
                          to="/read/$textId/words"
                          params={{ textId }}
                          aria-label={`${fmt(toDecide)} ${toDecide === 1 ? "word" : "words"} still to sort. Open the words from this text.`}
                        >
                          {fmt(toDecide)}
                        </Link>
                      </span>
                    </div>
                  </li>
                </>
              ) : null}
              {aiReady ? (
                <li>
                  <RowLink
                    icon={<MessagesSquare size={18} />}
                    label="Talk about this text"
                    end={null}
                    link={
                      <Link
                        to="/talk"
                        search={{
                          topic: title,
                          ...(talkWords.length ? { words: talkWords.join(",") } : {}),
                        }}
                      />
                    }
                  />
                </li>
              ) : null}
              <li>
                <RowLink
                  icon={<RotateCcw size={18} />}
                  label="Read it again"
                  end={null}
                  onOpen={onReadAgain}
                />
              </li>
              <li>
                <RowLink
                  icon={<BookOpen size={18} />}
                  label="Back to Library"
                  end={null}
                  link={<UpLink to="/library">{null}</UpLink>}
                />
              </li>
            </ul>
            {credit}
          </div>
        </section>
      </div>
    </>
  );
}
