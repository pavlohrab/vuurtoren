/** The search field and the filters. Both are kept in the address. */
import { Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { WordCounts } from "./wordPiles.js";
import { type WordsView, VIEWS, parseView } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";
import "./wordFilters.css";

/** The order of the chips: Due, which only Vuurtoren's own words have, stands last. */
const CHIPS = [...VIEWS.filter((v) => !v.native), ...VIEWS.filter((v) => v.native)];
const PAUSE_MS = 250;
const num = new Intl.NumberFormat("en");

export function WordFilters({
  params,
  setSearch,
  native,
  counts,
}: WordsPageProps & { counts?: WordCounts }) {
  const view = parseView(params.state);
  const url = params.q ?? "";

  // The field has its own letters. The address takes them after a pause, and gives the field
  // another text only when something else changed it (Back, a link, Clear the search).
  const [draft, setDraft] = useState(url);
  const [written, setWritten] = useState(url);
  const [seen, setSeen] = useState(url);
  if (url !== seen) {
    setSeen(url);
    if (url !== written) {
      setDraft(url);
      setWritten(url);
    }
  }
  const latest = useRef({ setSearch, url });
  useLayoutEffect(() => {
    latest.current = { setSearch, url };
  });
  useEffect(() => {
    const q = draft.trim();
    if (q === latest.current.url) return;
    const t = setTimeout(() => {
      setWritten(q);
      latest.current.setSearch({ q: q || undefined });
    }, PAUSE_MS);
    return () => clearTimeout(t);
  }, [draft]);

  // A chip from the address can stand past the edge of a phone.
  const chips = useRef<HTMLDivElement>(null);
  // Sideways only: the page keeps its own place.
  useEffect(() => {
    const row = chips.current;
    const on = row?.querySelector<HTMLElement>("[aria-pressed='true']");
    if (!row || !on) return;
    const past = on.getBoundingClientRect().right - row.getBoundingClientRect().right;
    if (past > 0) row.scrollLeft += past;
  }, [native]);

  const show = (id: WordsView) => setSearch({ state: id === "all" ? undefined : id });

  return (
    <div className="wf">
      <label className="wf-field">
        <Search size={18} aria-hidden />
        <input
          type="search"
          aria-label="Search your words"
          placeholder="Search your words"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
        />
      </label>
      <div ref={chips} className="k-fchips wf-chips" role="group" aria-label="Show">
        {CHIPS.filter((v) => !v.native || native).map((v) => (
          <button
            key={v.id}
            type="button"
            className="k-fchip"
            aria-pressed={view === v.id}
            onClick={() => show(v.id)}
          >
            {v.label}
            {counts ? <span className="wf-n">{num.format(counts[v.id])}</span> : null}
          </button>
        ))}
      </div>
    </div>
  );
}
