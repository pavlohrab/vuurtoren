import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServices } from "../../services/context.js";
import { newsRefOf } from "../../services/news.js";
import { dayMonth } from "../../format.js";

/**
 * Under a news text: the reports it was written from, and a link to each full article, which
 * opens Add text with the link filled in. They are stored with the text, so they stay after
 * its day leaves the cache. Nothing for any other text.
 */
export function NewsCredit({ sourceRef }: { sourceRef?: string | undefined }) {
  const services = useServices();
  const isNews = newsRefOf(sourceRef) !== null;
  const item = useQuery({
    queryKey: ["news-item", sourceRef],
    queryFn: () => services.newsItem(sourceRef!),
    enabled: isNews,
    staleTime: Infinity,
  });
  const n = item.data;
  if (!isNews || !n || n.sources.length === 0) return null;
  return (
    <div className="reader-story-credit reader-news-credit">
      <p>
        Written for Vuurtoren from reports by {n.sources.map((s) => s.name).join(" and ")},{" "}
        {dayMonth(n.date)}.
      </p>
      <ul className="reader-news-links">
        {n.sources.map((s) => (
          <li key={s.url}>
            <Link to="/import" search={{ tab: "web", url: s.url }} title={s.title}>
              Read the full article on {s.name}
            </Link>
          </li>
        ))}
      </ul>
    </div>
  );
}
