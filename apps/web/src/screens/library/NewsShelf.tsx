import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { ChevronRight } from "lucide-react";
import { useToast } from "@app/ui";
import { localDate } from "../../services/activity.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import type { NewsDay } from "../../services/news.js";
import { dayMonth } from "../../format.js";

/** Open a news item: it joins Your texts on the News shelf (once) and the reader opens it. */
function useOpenNews() {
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
    onError: (e) => toast("Could not open the news", errorText(e)),
  });
}

/**
 * The daily news (Dutch, A2), under Stories for you: the newest day as a row of cards, older
 * days under More news. Nothing while it loads, when it fails, or when there is none.
 */
export function NewsShelf() {
  const services = useServices();
  const shelf = useQuery({
    queryKey: ["news"],
    queryFn: async () => ({ days: await services.newsShelf(), today: localDate(Date.now()) }),
  });
  const open = useOpenNews();

  // Nothing while it loads: most learners have no news, and a row that comes and goes jumps.
  const [newest, ...older] = shelf.data?.days ?? [];
  if (!newest) return null;
  const today = newest.date === shelf.data?.today;
  return (
    <section className="lib-stories" aria-labelledby="lib-news-title">
      <header className="lib-stories-head">
        <h2 className="lib-stories-title" id="lib-news-title">
          {today ? "Today's news" : "News"}
        </h2>
      </header>
      <NewsRow day={newest} dated={!today} open={open} />
      {older.length > 0 ? (
        <details className="k-disclosure lib-story-more">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            More news
          </summary>
          <div className="k-disclosure-body">
            {older.map((day) => (
              <NewsRow key={day.date} day={day} dated open={open} />
            ))}
          </div>
        </details>
      ) : null}
    </section>
  );
}

/** One day: its date (unless it is today's), then its items as cards with their sources. */
function NewsRow({
  day,
  dated,
  open,
}: {
  day: NewsDay;
  dated: boolean;
  open: ReturnType<typeof useOpenNews>;
}) {
  const id = `news-${day.date}`;
  return (
    <section className="lib-shelf lib-news-day" {...(dated ? { "aria-labelledby": id } : {})}>
      {dated ? (
        <header className="lib-shelf-head">
          <h3 className="lib-shelf-title" id={id}>
            {dayMonth(day.date)}
          </h3>
        </header>
      ) : null}
      <ul className="lib-story-row">
        {day.items.map((n) => (
          <li key={n.slug}>
            <button
              type="button"
              className="lib-news-card"
              disabled={open.isPending}
              onClick={() => open.mutate({ date: n.date, slug: n.slug })}
            >
              <span className="lib-news-headline" lang="nl">
                {n.title}
              </span>
              <span className="lib-news-summary" lang="nl">
                {n.summary}
              </span>
              <span className="lib-news-meta">
                A2 · {n.words} words · {n.newWords} new · {[...new Set(n.sources)].join(", ")}
              </span>
              {n.opened ? (
                <span className="lib-news-meta lib-story-added">In your texts</span>
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
