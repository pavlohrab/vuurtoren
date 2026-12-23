// The tools of Your texts (view, search, sort, source, new shelf, select) and the bar of a
// selection.
import { FolderPlus, SquareCheck } from "lucide-react";
import type { KeyboardEvent } from "react";
import { Button, Input, Select } from "@app/ui";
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
  selecting: boolean;
  onToggleSelecting: () => void;
}) {
  return (
    <div className="lib-tools" id="lib-tools">
      <div className="lib-toolbar" role="group" aria-label="View of your texts">
        <div className="lib-seg" role="radiogroup" aria-label="View">
          {(["shelves", "all"] as const).map((v) => (
            <button
              key={v}
              type="button"
              role="radio"
              aria-checked={view === v}
              className="lib-seg-btn"
              onClick={() => onView(v)}
            >
              {v === "shelves" ? "Shelves" : "All texts"}
            </button>
          ))}
        </div>
        <div className="lib-toolbar-fields">
          <div className="lib-search">
            <Input
              label="Search"
              type="search"
              value={query}
              placeholder="Title, author, note"
              onChange={(e) => onQuery(e.target.value)}
            />
          </div>
          <div className="lib-sort">
            <Select
              label="Sort"
              value={sort}
              onValueChange={(v) => onSort(v as SortKey)}
              options={(Object.keys(SORT_LABEL) as SortKey[]).map((k) => ({
                value: k,
                label: SORT_LABEL[k],
              }))}
            />
          </div>
          {view === "all" ? (
            <div className="lib-sort">
              <Select
                label="Source"
                value={source}
                onValueChange={(v) => onSource(v as SourceId)}
                options={SOURCES.map((s) => ({ value: s.id, label: s.name }))}
              />
            </div>
          ) : null}
          <div className="lib-toolbar-buttons">
            {/* On the shelves, + New shelf is in the shelf row. */}
            {view === "all" ? (
              <Button variant="ghost" aria-label="New shelf" onClick={onNewShelf}>
                <FolderPlus size={16} aria-hidden /> <span className="lib-wide">New shelf</span>
              </Button>
            ) : null}
            <button
              type="button"
              className="k-toggle"
              aria-pressed={selecting}
              onClick={onToggleSelecting}
            >
              <SquareCheck size={14} aria-hidden /> Select
            </button>
          </div>
        </div>
      </div>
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
    <div
      className="lib-bulk"
      role="region"
      aria-label="Selection"
      onKeyDown={(e: KeyboardEvent) => {
        if (e.key === "Escape") onDone();
      }}
    >
      <span className="lib-bulk-count" role="status">
        {count === 0 ? "Tap covers to select them" : `${plural(count, "text", "texts")} selected`}
      </span>
      <Button variant="primary" size="sm" disabled={count === 0} onClick={onMove}>
        <FolderPlus size={16} aria-hidden /> Move to
      </Button>
      <Button variant="ghost" size="sm" onClick={onDone}>
        Done
      </Button>
    </div>
  );
}
