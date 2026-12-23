// The shelf row on top of Your texts: a chip for each shelf, + New shelf and the search button.
import { Search } from "lucide-react";
import { useState } from "react";
import type { Shelf } from "../../services/libraryTypes.js";
import { type DropHow, shelfDrop } from "./shelfDrop.js";
import type { ShelfRow } from "./shelving.js";
import "./shelfPicker.css";

export function ShelfPicker({
  rows,
  shelves,
  picked,
  onPick,
  onMove,
  onNewShelf,
  onNewShelfDrop,
  toolsShown,
  onToggleTools,
}: {
  rows: ShelfRow[];
  /** The learner's own shelves: their chips take a dropped cover. */
  shelves: Shelf[];
  picked: string;
  onPick: (id: string) => void;
  onMove: (shelf: Shelf, ids: string[], how: DropHow) => void;
  onNewShelf: () => void;
  onNewShelfDrop: (ids: string[], how: DropHow) => void;
  toolsShown: boolean;
  onToggleTools: () => void;
}) {
  return (
    <nav className="lib-picker" aria-label="Shelves">
      <ShelfChip label="All shelves" active={picked === "all"} onPick={() => onPick("all")} />
      {rows.map((row) => {
        const shelf = shelves.find((s) => s.id === row.id);
        return (
          <ShelfChip
            key={row.id}
            label={row.name}
            count={row.texts.length}
            active={picked === row.id}
            onPick={() => onPick(row.id)}
            onDropTexts={shelf ? (ids, how) => onMove(shelf, ids, how) : undefined}
          />
        );
      })}
      <NewShelfChip onPick={onNewShelf} onDropTexts={onNewShelfDrop} />
      <button
        type="button"
        className="lib-chip lib-chip-search"
        aria-label="Search, sort and select"
        aria-expanded={toolsShown}
        aria-controls="lib-tools"
        onClick={onToggleTools}
      >
        <Search size={15} aria-hidden />
      </button>
    </nav>
  );
}

/** + New shelf at the end of the row; a cover dropped on it gets a new shelf of its own. */
function NewShelfChip({
  onPick,
  onDropTexts,
}: {
  onPick: () => void;
  onDropTexts: (ids: string[], how: DropHow) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className="lib-chip lib-chip-new"
      data-drop={over ? "" : undefined}
      onClick={onPick}
      {...shelfDrop(onDropTexts, setOver)}
    >
      + New shelf
    </button>
  );
}

function ShelfChip({
  label,
  count,
  active,
  onPick,
  onDropTexts,
}: {
  label: string;
  count?: number;
  active: boolean;
  onPick: () => void;
  onDropTexts?: ((ids: string[], how: DropHow) => void) | undefined;
}) {
  const [over, setOver] = useState(false);
  return (
    <button
      type="button"
      className="lib-chip"
      aria-pressed={active}
      data-drop={over ? "" : undefined}
      onClick={onPick}
      {...(onDropTexts ? shelfDrop(onDropTexts, setOver) : {})}
    >
      {label}
      {count !== undefined ? <span className="lib-chip-count">{count}</span> : null}
    </button>
  );
}
