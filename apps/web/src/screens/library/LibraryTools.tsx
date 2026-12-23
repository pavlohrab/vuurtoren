// The tools of Your texts (view, search, sort, source, new shelf, select), the line of a search
// with no match, and the bar of a selection.
import { Search, SearchX } from "lucide-react";
import { useEffect } from "react";
import { Button, Select, SelectBar, Tabs } from "@app/ui";
import { plural } from "../../format.js";
import { SORT_LABEL, SOURCES, type SortKey, type SourceId } from "./shelving.js";
import "./libraryTools.css";

export type LibraryView = "shelves" | "all";

export function LibraryTools({
  view,
  onView,
  query,
  onQuery,
  sort,
  onSort,
  source,
  onSource,
  onNewShelf,
  onClose,
  selecting,
  onToggleSelecting,
}: {
  view: LibraryView;
  onView: (v: LibraryView) => void;
  query: string;
  onQuery: (q: string) => void;
  sort: SortKey;
  onSort: (s: SortKey) => void;
  source: SourceId;
  onSource: (s: SourceId) => void;
  onNewShelf: () => void;
  /** Esc with nothing selected. */
  onClose: () => void;
  selecting: boolean;
  onToggleSelecting: () => void;
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      // An Esc that closed a menu or a dialog is not for the tools.
      if (e.key !== "Escape" || e.defaultPrevented) return;
      // The selection bar ends the selection itself.
      if (e.target instanceof Element && e.target.closest(".k-selectbar")) return;
      if (selecting) onToggleSelecting();
      else onClose();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  return (
    <div className="lib-tools" id="lib-tools">
      <Tabs
        aria-label="View"
        value={view}
        onValueChange={(v) => onView(v as LibraryView)}
        items={[
          { value: "shelves", label: "Shelves" },
          { value: "all", label: "All texts" },
        ]}
      />
      <div className="lib-search">
        <Search size={18} aria-hidden />
        <input
          id="lib-search"
          className="k-input"
          type="search"
          aria-label="Search"
          value={query}
          placeholder="Title, author, note"
          onChange={(e) => onQuery(e.target.value)}
          // Esc with a word in the field empties it and nothing else.
          onKeyDown={(e) => {
            if (e.key !== "Escape" || !query) return;
            e.preventDefault();
            onQuery("");
          }}
        />
      </div>
      <div className="lib-tr">
        <Select
          label="Sort"
          value={sort}
          onValueChange={(v) => onSort(v as SortKey)}
          options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({
            value: k,
            label: SORT_LABEL[k],
          }))}
        />
        {view === "all" ? (
          <Select
            label="Source"
            value={source}
            onValueChange={(v) => onSource(v as SourceId)}
            options={SOURCES.map((s) => ({ value: s.id, label: s.id === "all" ? "All" : s.name }))}
          />
        ) : null}
      </div>
      <div className="lib-tools-acts">
        <button
          type="button"
          className="k-link k-link--sm"
          aria-pressed={selecting}
          onClick={onToggleSelecting}
        >
          Select texts
        </button>
        {/* On the shelves, New shelf is in the shelf row. */}
        {view === "all" ? (
          <button type="button" className="k-link k-link--sm" onClick={onNewShelf}>
            New shelf
          </button>
        ) : null}
      </div>
    </div>
  );
}

export function NoMatch({ query, onClear }: { query: string; onClear: () => void }) {
  return (
    <div className="lib-none">
      <SearchX size={20} aria-hidden />
      <p role="status">
        No text matches “<span lang="nl">{query}</span>”.
      </p>
      <button type="button" className="k-link k-link--sm" onClick={onClear}>
        Clear the search
      </button>
    </div>
  );
}

export function LibrarySelectionBar({
  count,
  onMove,
  onDone,
}: {
  count: number;
  onMove: () => void;
  onDone: () => void;
}) {
  return (
    <SelectBar
      count={count === 0 ? "Tap covers to select them" : plural(count, "text", "texts")}
      onCancel={onDone}
    >
      <Button variant="primary" disabled={count === 0} onClick={onMove}>
        Move to a shelf
      </Button>
    </SelectBar>
  );
}
