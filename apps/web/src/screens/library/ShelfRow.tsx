// One shelf of Your texts: its header with the shelf's menu, and its covers in a row.
import { type KeyboardEvent, type ReactNode, useState } from "react";
import type { TextListItem } from "../../services/types.js";
import { plural } from "../../format.js";
import { type MenuItem, MenuButton } from "./MenuButton.js";
import { type DropHow, shelfDrop } from "./shelfDrop.js";
import type { ShelfRow } from "./shelving.js";
import "./shelfRow.css";

interface RovingProps {
  tabIndex: number;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

/**
 * One bookshelf row: a header (name, count, the shelf's menu) and covers that scroll sideways
 * with snap. Arrow keys move between covers (one tab stop per row). A learner shelf accepts
 * dropped covers.
 */
export function ShelfRowView({
  row,
  first,
  renderItem,
  shelfMenu,
  onDropTexts,
}: {
  row: ShelfRow;
  /** The first visit of this app run: the covers cascade in. */
  first: boolean;
  renderItem: (t: TextListItem, extra: RovingProps) => ReactNode;
  shelfMenu: MenuItem[] | null;
  onDropTexts?: ((ids: string[], how: DropHow) => void) | undefined;
}) {
  const [active, setActive] = useState(0);
  const [over, setOver] = useState(false);
  const headingId = `shelf-${row.id.replace(/[^\w-]/g, "-")}`;
  const current = Math.min(active, Math.max(0, row.texts.length - 1));

  const focusAt = (from: HTMLElement, i: number) => {
    const covers = from.closest(".lib-row")?.querySelectorAll<HTMLElement>(".lib-open");
    if (!covers?.length) return;
    const j = Math.max(0, Math.min(covers.length - 1, i));
    setActive(j);
    covers[j]?.focus();
    covers[j]?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  };
  const keyFor = (i: number) => (e: KeyboardEvent<HTMLElement>) => {
    const moves: Record<string, number> = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: row.texts.length - 1,
    };
    const to = moves[e.key];
    if (to === undefined) return;
    e.preventDefault();
    focusAt(e.currentTarget, to);
  };

  const dropProps = onDropTexts ? shelfDrop(onDropTexts, setOver) : {};

  return (
    <>
      <section
        className="lib-shelf"
        aria-labelledby={headingId}
        data-shelf-id={row.id}
        data-own={row.own ? "" : undefined}
        data-drop={over ? "" : undefined}
        data-takes-drop={onDropTexts ? "" : undefined}
        {...dropProps}
      >
        <header className="lib-shelf-head">
          <h3 className="lib-shelf-title" id={headingId}>
            {row.name}
          </h3>
          <span className="lib-shelf-count">{plural(row.texts.length, "text", "texts")}</span>
          {over ? (
            <span className="lib-drop-hint" role="status">
              Drop to move it here
            </span>
          ) : null}
          {shelfMenu ? (
            <MenuButton className="lib-shelf-menu" label={`Shelf ${row.name}`} items={shelfMenu} />
          ) : null}
        </header>
        {row.texts.length ? (
          <ul className="lib-row" aria-labelledby={headingId} data-first={first ? "" : undefined}>
            {row.texts.map((t, i) =>
              renderItem(t, {
                tabIndex: i === current ? 0 : -1,
                onFocus: () => setActive(i),
                onKeyDown: keyFor(i),
              }),
            )}
          </ul>
        ) : (
          <p className="lib-shelf-empty">Nothing here yet. Drag covers here.</p>
        )}
      </section>
    </>
  );
}
