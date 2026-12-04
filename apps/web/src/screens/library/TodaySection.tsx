import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ArrowRight } from "lucide-react";
import { TextCover, useToast } from "@app/ui";
import { localDate } from "../../services/activity.js";
import { coverArtworkFor } from "../../services/coverArtwork.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { type DailyCard, newsRef, newsTextId } from "../../services/news.js";
import { dayMonth } from "../../format.js";
import { levelFromVocabulary } from "../reader/grammarMarks.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { pickStory } from "./dailyPick.js";
import { CoverArtwork } from "./LibraryTextCover.js";
import "./daily.css";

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

/**
 * Today on Read (Dutch only): the newest day's story at the learner's level and its news in
 * easy Dutch, side by side on a computer, one under the other on a phone. Nothing while it
 * loads, when there is none, or when Daily is switched off (then nothing is fetched).
 */
export function TodaySection() {
  const services = useServices();
  const [{ daily }] = useReaderPrefs();
  const shelf = useQuery({
    // The switch is in the key: turning it on in Settings asks again, with no reload.
    queryKey: ["news", daily],
    queryFn: async () => ({ days: await services.newsShelf(), today: localDate(Date.now()) }),
    enabled: daily,
  });
  const learner = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const open = useOpenDaily();

  const day = shelf.data?.days[0];
  // Wait for the learner's level, so the story does not change under their eyes.
  if (!daily || !day || learner.isPending) return null;
  const story = pickStory(day.stories, levelFromVocabulary(learner.data?.vocabEstimate));
  if (!story && day.news.length === 0) return null;

  const date = dayMonth(day.date);
  const isToday = day.date === shelf.data?.today;
  const layout = story && day.news.length ? "both" : story ? "story" : "news";
  return (
    <section className="daily" aria-labelledby="daily-h daily-sub">
      <header className="daily-head">
        <h2 className="lib-stories-title" id="daily-h">
          {isToday ? "Today" : date}
        </h2>
        {/* A phone has room for the date only, and not even that when the heading is it. */}
        <p className="daily-sub" id="daily-sub" data-dated={isToday ? undefined : ""}>
          {date}
          <span className="daily-sub-more"> · a new story and the news in easy Dutch</span>
        </p>
      </header>
      <div className="daily-body" data-layout={layout}>
        {story ? (
          <StoryCard
            story={story}
            pending={open.isPending}
            onOpen={() => open.mutate({ date: story.date, slug: story.slug })}
          />
        ) : null}
        {day.news.length ? (
          <div className="daily-news">
            <h3 className="daily-label" id="daily-news-h">
              News in easy Dutch
            </h3>
            <ul className="daily-news-list" aria-labelledby="daily-news-h">
              {day.news.map((n) => (
                <li key={n.slug}>
                  <button
                    type="button"
                    className="daily-news-item"
                    disabled={open.isPending}
                    onClick={() => open.mutate({ date: n.date, slug: n.slug })}
                  >
                    <span className="daily-news-title" lang="nl">
                      {n.title}
                    </span>
                    <span className="daily-meta">
                      {[...new Set(n.sources)].map((src) => (
                        <span key={src} className="daily-source">
                          {src}
                        </span>
                      ))}
                      <span>
                        {n.words} words · {n.newWords} new
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </section>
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
  const art = coverArtworkFor(
    {
      id: newsTextId("nl", story.date, story.slug),
      title: story.title,
      sourceKind: "paste",
      sourceRef: newsRef(story.date, story.slug),
    },
    story.summary,
  ).coverArtwork;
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
        <TextCover
          title={story.title}
          kind="paste"
          showLabel={false}
          {...(art === undefined ? {} : { className: "lib-illustrated-cover" })}
        >
          {art === undefined ? null : <CoverArtwork artwork={art} />}
        </TextCover>
      </span>
      <span className="daily-story-main">
        <span className="daily-label">Story of the day</span>
        <span className="daily-story-title" id="daily-story-title" lang="nl">
          {story.title}
        </span>
        <span className="daily-story-summary" lang="nl">
          {story.summary}
        </span>
        <span className="daily-meta" id="daily-story-meta">
          {story.level} · {story.words} words · {story.newWords} new
        </span>
        {/* Continue keeps the page's one primary button: this one is secondary. */}
        <span className="k-btn k-btn--secondary daily-read" aria-hidden>
          Read <ArrowRight size={16} />
        </span>
      </span>
    </button>
  );
}
