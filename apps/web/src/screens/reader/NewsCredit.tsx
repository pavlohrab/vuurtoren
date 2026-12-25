import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { useServices } from "../../services/context.js";
import { newsRefOf } from "../../services/news.js";
import { useAddTextHidden } from "../../platform/canAddTexts.js";
import { dayMonth } from "../../format.js";

const AND = new Intl.ListFormat("en", { type: "conjunction" });

/**
 * Under a news text: the reports it was written from, and a link to each full article, which
 * opens Add text with the link filled in, or the article itself where Add text is hidden. They are stored with the text, so they stay after
 * its day leaves the cache. Under a story of the day: its date only. Nothing for any other text.
 */
export function NewsCredit({ sourceRef }: { sourceRef?: string | undefined }) {
  const services = useServices();
  const outside = useAddTextHidden();
  const isNews = newsRefOf(sourceRef) !== null;
  const item = useQuery({
    queryKey: ["news-item", sourceRef],
    queryFn: () => services.newsItem(sourceRef!),
    enabled: isNews,
    staleTime: Infinity,
  });
  const n = item.data;
  if (!isNews || !n) return null;
  if (n.kind === "story") {
    return (
      <div className="reader-story-credit reader-news-credit">
        <p>Written for Vuurtoren, {dayMonth(n.date)}.</p>
      </div>
    );
  }
  if (n.sources.length === 0) return null;
  const names = n.sources.map((s) => s.name);
  // An outlet with several reports names each report in its links.
  const several = (name: string) => names.indexOf(name) !== names.lastIndexOf(name);
  const said = (s: { name: string; title: string }) =>
    `Read the full article on ${s.name}${several(s.name) ? `: ${s.title}` : ""}`;
  return (
    <div className="reader-story-credit reader-news-credit">
      <p>
        Written for Vuurtoren from reports by {AND.format([...new Set(names)])}, {dayMonth(n.date)}.
      </p>
      <ul className="reader-news-links">
        {n.sources.map((s) => (
          <li key={s.url}>
            {outside ? (
              <a href={s.url} title={s.title} target="_blank" rel="noreferrer">
                {said(s)}
              </a>
            ) : (
              <Link to="/import" search={{ tab: "web", url: s.url }} title={s.title}>
                {said(s)}
              </Link>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
