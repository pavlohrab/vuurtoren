import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight, ChevronRight } from "lucide-react";
import { useSyncExternalStore } from "react";
import { useToast } from "@app/ui";
import { localDate } from "../../services/activity.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { newsTextId, type DailyCard } from "../../services/news.js";
import { dayMonth } from "../../format.js";
import { levelFromVocabulary } from "../reader/grammarMarks.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { pickStory } from "./dailyPick.js";
import { StoryCover } from "./LibraryTextCover.js";
import "./daily.css";
import "./storiesShelf.css";

/** Open a daily item: it joins Your texts on the Daily shelf (once) and the reader opens it. */
function useOpenDaily() {
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const toast = useToast();
  return useMutation({
    mutationFn: ({ date, slug }: { date: string; slug: string }) => services.openNews(date, slug),
    onSuccess: async (textId) => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ["texts"] }),
        qc.invalidateQueries({ queryKey: ["news"] }),
      ]);
      void navigate({ to: "/read/$textId", params: { textId } });
    },
    onError: (e) => toast("Could not open it", errorText(e)),
  });
}

// The clock as a store: read at each draw, and checked every minute and when the page shows
// again, so a page left open past midnight dates the same day.
const subscribeClock = (onChange: () => void) => {
  const timer = setInterval(onChange, 60_000);
  document.addEventListener("visibilitychange", onChange);
  return () => {
    clearInterval(timer);
    document.removeEventListener("visibilitychange", onChange);
  };
};
const todayNow = () => localDate(Date.now());

/** Today's local date, "YYYY-MM-DD". */
function useToday(): string {
  return useSyncExternalStore(subscribeClock, todayNow);
}

/**
 * Today on Read (Dutch only): the newest day's story at the learner's level and its news in
 * easy Dutch, side by side on a computer, one under the other on a phone; the older cached
 * days under Earlier days. Nothing while it loads, when there is none, or when Daily is
 * switched off (then nothing is fetched).
 */
export function TodaySection() {
  const services = useServices();
  const [{ daily }] = useReaderPrefs();
  const shelf = useQuery({
    // The switch is in the key: turning it on in Settings asks again, with no reload.
    queryKey: ["news", daily],
    queryFn: () => services.newsShelf(),
    enabled: daily,
  });
  const learner = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const open = useOpenDaily();
  const today = useToday();

  const day = shelf.data?.[0];
  // Wait for the learner's level, so the story does not change under their eyes.
  if (!daily || !day || learner.isPending) return null;
  const level = levelFromVocabulary(learner.data?.vocabEstimate);
  const story = pickStory(day.stories, level);
  if (!story && day.news.length === 0) return null;
  const earlier = (shelf.data ?? [])
    .slice(1)
    .map((d) => ({ ...d, story: pickStory(d.stories, level) }))
    .filter((d) => d.story || d.news.length);

  const isToday = day.date === today;
  const layout = story && day.news.length ? "both" : story ? "story" : "news";
  const openItem = (c: DailyCard) => open.mutate({ date: c.date, slug: c.slug });
  return (
    // Named apart from the Today region above it; a dated heading names itself.
    <section
      className="daily"
      {...(isToday ? { "aria-label": "Today's story and news" } : { "aria-labelledby": "daily-h" })}
    >
      <h2 className="lib-stories-title daily-title" id="daily-h">
        {isToday ? "Today" : dayMonth(day.date)}
      </h2>
      <div className="daily-body" data-layout={layout}>
        {story ? (
          <StoryCard story={story} pending={open.isPending} onOpen={() => openItem(story)} />
        ) : null}
        {day.news.length ? (
          <div className="daily-news">
            <h3 className="daily-news-h" id="daily-news-h">
              News in easy Dutch
            </h3>
            <ul className="daily-news-list" aria-labelledby="daily-news-h">
              {day.news.map((n) => (
                <li key={n.slug}>
                  <DailyRow item={n} pending={open.isPending} onOpen={() => openItem(n)} />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      {earlier.length ? (
        <details className="lib-fold daily-earlier">
          <summary>
            <ChevronRight size={16} aria-hidden />
            Stories and news from earlier days
          </summary>
          <div className="daily-earlier-body">
            {earlier.map((d) => {
              const id = `daily-day-${d.date}`;
              return (
                <section key={d.date} className="daily-day" aria-labelledby={id}>
                  <h3 className="daily-news-h" id={id}>
                    {dayMonth(d.date)}
                  </h3>
                  <ul className="daily-news-list" aria-labelledby={id}>
                    {[...(d.story ? [d.story] : []), ...d.news].map((c) => (
                      <li key={c.slug}>
                        <DailyRow
                          item={c}
                          earlier
                          pending={open.isPending}
                          onOpen={() => openItem(c)}
                        />
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
          </div>
        </details>
      ) : null}
    </section>
  );
}

/** A line of a day's list: the title, then the story's level or the news item's outlets. */
function DailyRow({
  item,
  earlier = false,
  pending,
  onOpen,
}: {
  item: DailyCard;
  /** A row of an earlier day: its facts with commas, the level first in bold. */
  earlier?: boolean;
  pending: boolean;
  onOpen: () => void;
}) {
  const sources = [...new Set(item.sources)];
  return (
    <button type="button" className="daily-news-item" disabled={pending} onClick={onOpen}>
      <span className="daily-news-title" lang="nl">
        {item.title}
      </span>
      <span className="daily-meta">
        {sources.map((src) => (
          <span key={src} className="daily-source">
            {src}
          </span>
        ))}
        {earlier ? (
          <span>
            {sources.length ? null : (
              <>
                <b>{item.level}</b>,{" "}
              </>
            )}
            {item.words} words, {item.newWords} new
          </span>
        ) : (
          <span>
            {sources.length ? "" : `about ${item.level} · `}
            {item.words} words · {item.newWords} new
          </span>
        )}
      </span>
      {item.opened ? <span className="daily-meta daily-opened">In your texts</span> : null}
    </button>
  );
}

/** The story of the day: its cover, title, first sentence and size; the whole card opens it. */
function StoryCard({
  story,
  pending,
  onOpen,
}: {
  story: DailyCard;
  pending: boolean;
  onOpen: () => void;
}) {
  return (
    <button
      type="button"
      className="daily-story"
      aria-labelledby="daily-story-title"
      aria-describedby="daily-story-meta"
      disabled={pending}
      onClick={onOpen}
    >
      <span className="daily-cover" aria-hidden>
        <StoryCover
          slug={null}
          // The news is Dutch only, and so is the id of the text it becomes.
          textId={story.opened ? newsTextId("nl", story.date, story.slug) : null}
          own={story.coverArtwork}
          title={story.title}
          kind="paste"
          showLabel={false}
        />
      </span>
      <span className="daily-story-main">
        <span className="daily-story-title" id="daily-story-title" lang="nl">
          {story.title}
        </span>
        <span className="daily-story-summary" lang="nl">
          {story.summary}
        </span>
        <span className="daily-meta" id="daily-story-meta">
          about {story.level} · {story.words} words · {story.newWords} new
        </span>
        {story.opened ? <span className="daily-meta daily-opened">In your texts</span> : null}
        {/* Continue keeps the page's one primary button: this one is secondary. */}
        <span className="k-btn k-btn--secondary daily-read" aria-hidden>
          Read <ArrowRight size={16} />
        </span>
      </span>
    </button>
  );
}
