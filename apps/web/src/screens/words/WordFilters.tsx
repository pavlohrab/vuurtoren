/** The search field and the filters. Both are kept in the address. */
import { Search } from "lucide-react";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { writeLocalJSON } from "../../storage/local.js";
import type { WordCounts } from "./wordPiles.js";
import { COLUMNS_KEY, type WordColumns, type WordsView, VIEWS, parseView } from "./wordsList.js";
import type { WordsPageProps } from "./WordsPage.js";
import { searchAsked } from "./searchAsked.js";
import "./wordFilters.css";

/** The order of the chips: Due, which only Vuurtoren's own words have, stands last. */
const CHIPS = [...VIEWS.filter((v) => !v.native), ...VIEWS.filter((v) => v.native)];
const PAUSE_MS = 250;
const num = new Intl.NumberFormat("en");

/** On a phone, over the list. */
export function WordFilters(p: WordsPageProps) {
  return (
    <div className="wf">
      <div className="wf-top">
        <WordSearch {...p} />
      </div>
      <WordChips {...p} />
    </div>
  );
}

export function WordSearch({
  params,
  setSearch,
  desk = false,
}: WordsPageProps & { desk?: boolean }) {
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

  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchAsked()) field.current?.focus();
  }, []);

  const label = desk ? "Search all words or meanings" : "Search your words";
  return (
    <label className="wf-field">
      <Search size={desk ? 16 : 18} aria-hidden />
      <input
        ref={field}
        type="search"
        aria-label={label}
        aria-keyshortcuts={desk ? "/" : undefined}
        placeholder={desk ? "Search words" : label}
        autoComplete="off"
        autoCapitalize="none"
        spellCheck={false}
        value={draft}
        onChange={(e) => setDraft(e.target.value)}
      />
    </label>
  );
}

const COLUMNS: { id: keyof WordColumns; label: string }[] = [
  { id: "recall", label: "Recall" },
  { id: "decks", label: "Decks" },
];
/** The columns as rows of a menu. */
export const columnItems = (columns: WordColumns, onColumns: (columns: WordColumns) => void) =>
  COLUMNS.map(({ id, label }) => ({
    label,
    checked: columns[id],
    onChange: (on: boolean) => {
      const next = { ...columns, [id]: on };
      writeLocalJSON(COLUMNS_KEY, next);
      onColumns(next);
    },
  }));

type ViewsProps = WordsPageProps & { counts?: WordCounts | undefined };
const viewsOf = (native: boolean) => CHIPS.filter((v) => !v.native || native);
const showView = (setSearch: WordsPageProps["setSearch"], id: WordsView) =>
  setSearch({ state: id === "all" ? undefined : id });

/** The views as chips. `alone`: a view starts with no level and no text, as on a computer. */
export function WordChips({
  params,
  setSearch,
  native,
  counts,
  alone = false,
}: ViewsProps & { alone?: boolean }) {
  const view = parseView(params.state);
  const narrowed = alone && (!!params.level || !!params.source);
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

  return (
    <div ref={chips} className="k-fchips wf-chips" role="group" aria-label="Show">
      {viewsOf(native).map((v) => (
        <button
          key={v.id}
          type="button"
          className="k-fchip"
          aria-pressed={view === v.id && !(v.id === "all" && narrowed)}
          onClick={() => showView(setSearch, v.id)}
        >
          {v.label}
          {counts && " "}
          {counts ? <span className="wf-n">{num.format(counts[v.id])}</span> : null}
        </button>
      ))}
    </div>
  );
}
