import { useQuery } from "@tanstack/react-query";
import { ChevronRight } from "lucide-react";
import { useServices } from "../../services/context.js";
import type { DailyCard } from "../../services/news.js";
import { dayMonth } from "../../format.js";
import { levelFromVocabulary } from "../reader/grammarMarks.js";
import { useReaderPrefs } from "../reader/readerPrefs.js";
import { pickStory } from "./dailyPick.js";
import { useOpenDaily } from "../today/useOpenDaily.js";
import "./daily.css";
import "./storiesShelf.css";

/**
 * The earlier days of stories and news on Library (Dutch only); the newest day is on Today.
 * Nothing while it loads, when there is none, or when Daily is switched off (then nothing is
 * fetched).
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

  // Wait for the learner's level, so a day's story does not change under their eyes.
  if (!daily || learner.isPending) return null;
  const level = levelFromVocabulary(learner.data?.vocabEstimate);
  const earlier = (shelf.data ?? [])
    .slice(1)
    .map((d) => ({ ...d, story: pickStory(d.stories, level) }))
    .filter((d) => d.story || d.news.length);
  if (!earlier.length) return null;
  const openItem = (c: DailyCard) => open.mutate({ date: c.date, slug: c.slug });
  return (
    <section className="daily" aria-label="Earlier days">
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
                      <DailyRow item={c} pending={open.isPending} onOpen={() => openItem(c)} />
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </details>
    </section>
  );
}

/** A line of a day's list: the title, then the story's level or the news item's outlets. */
function DailyRow({
  item,
  pending,
  onOpen,
}: {
  item: DailyCard;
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
        <span>
          {sources.length ? null : (
            <>
              <b>{item.level}</b>,{" "}
            </>
          )}
          {item.words} words, {item.newWords} new
        </span>
      </span>
      {item.opened ? <span className="daily-meta daily-opened">In your texts</span> : null}
    </button>
  );
}
