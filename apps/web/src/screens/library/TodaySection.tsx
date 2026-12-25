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
 * The earlier days of stories and news on Library (Dutch only), and of the newest day what Today
 * does not show, because too few of its words are known.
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
  const onToday = useQuery({
    queryKey: ["news", daily, "today"],
    queryFn: () => services.todayShelf(),
    enabled: daily,
  });
  const learner = useQuery({ queryKey: ["learner"], queryFn: () => services.learnerSummary() });
  const open = useOpenDaily();

  // Wait for the learner's level, so a day's story does not change under their eyes.
  // And for what is on Today: the newest day would come in later, above the others.
  if (!daily || learner.isPending || onToday.isPending) return null;
  const level = levelFromVocabulary(learner.data?.vocabEstimate);
  const newest = shelf.data?.[0]?.date;
  // Today can have the day's story at another level: one story of a day is enough.
  const shown = (onToday.data ?? []).filter((e) => e.date === newest);
  const days = (shelf.data ?? [])
    .map((d) => {
      const story = pickStory(d.stories, level);
      const items = [...(story ? [story] : []), ...d.news];
      if (d.date !== newest) return { date: d.date, items };
      return {
        date: d.date,
        items: items.filter((c) =>
          shown.every((e) => (c === story ? e.kind !== "story" : e.slug !== c.slug)),
        ),
      };
    })
    .filter((d) => d.items.length);
  if (!days.length) return null;
  const withNewest = days[0]!.date === newest;
  const openItem = (c: DailyCard) => open.mutate({ date: c.date, slug: c.slug });
  return (
    <section className="daily" aria-label={withNewest ? "Last few days" : "Earlier days"}>
      <details className="lib-fold daily-earlier">
        <summary>
          <ChevronRight size={16} aria-hidden />
          {withNewest
            ? "Stories and news from the last few days"
            : "Stories and news from earlier days"}
        </summary>
        <div className="daily-earlier-body">
          {days.map((d) => {
            const id = `daily-day-${d.date}`;
            return (
              <section key={d.date} className="daily-day" aria-labelledby={id}>
                <h3 className="daily-news-h" id={id}>
                  {dayMonth(d.date)}
                </h3>
                <ul className="daily-news-list" aria-labelledby={id}>
                  {d.items.map((c) => (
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
