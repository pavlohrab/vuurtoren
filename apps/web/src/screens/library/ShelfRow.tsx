// One shelf of Your texts: its header with the shelf's menu, and its covers in a row.
import { type KeyboardEvent, type ReactNode, useState } from "react";
import type { TextListItem } from "../../services/types.js";
import { Covers } from "./Covers.js";
import { type MenuItem, MenuButton } from "./MenuButton.js";
import { type DropHow, shelfDrop } from "./shelfDrop.js";
import type { ShelfRow } from "./shelving.js";
import "./shelfRow.css";

interface RovingProps {
  tabIndex: number;
  onFocus: () => void;
  onKeyDown: (e: KeyboardEvent<HTMLElement>) => void;
}

/** The cover a line up or down, the nearest one across; nothing on a single line. */
function lineMove(from: HTMLElement, key: string): number | undefined {
  const down = key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0;
  if (!down) return undefined;
  const covers = [...(from.closest(".lib-row")?.querySelectorAll<HTMLElement>(".lib-open") ?? [])];
  const boxes = covers.map((c) => c.getBoundingClientRect());
  const here = from.getBoundingClientRect();
  // Half a cover of play: a hovered cover stands a little higher than its line.
  const beyond = boxes.filter((b) => (b.top - here.top) * down > here.height / 2);
  if (!beyond.length) return undefined;
  const line =
    down > 0 ? Math.min(...beyond.map((b) => b.top)) : Math.max(...beyond.map((b) => b.top));
  let best: number | undefined;
  boxes.forEach((b, i) => {
    if (Math.abs(b.top - line) > here.height / 2) return;
    if (
      best === undefined ||
      Math.abs(b.left - here.left) < Math.abs(boxes[best]!.left - here.left)
    )
      best = i;
  });
  return best;
}

/**
 * One shelf: its name and menu, and its covers, which scroll sideways on a phone and wrap on a
 * computer. Arrow keys move between covers (one tab stop per shelf). A learner shelf accepts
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
    const to = moves[e.key] ?? lineMove(e.currentTarget, e.key);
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
          <h3 className="k-section-title lib-shelf-title" id={headingId} dir="auto">
            {row.name}
          </h3>
          {over ? (
            <span className="lib-drop-hint" role="status">
              Drop to move it here
            </span>
          ) : null}
          {shelfMenu ? (
            <MenuButton
              className="lib-shelf-menu"
              label={`Shelf ${row.name}`}
              title={<span dir="auto">{row.name}</span>}
              items={shelfMenu}
            />
          ) : null}
        </header>
        {row.texts.length ? (
          <Covers aria-labelledby={headingId} first={first}>
            {row.texts.map((t, i) =>
              renderItem(t, {
                tabIndex: i === current ? 0 : -1,
                onFocus: () => setActive(i),
                onKeyDown: keyFor(i),
              }),
            )}
          </Covers>
        ) : (
          <p className="lib-shelf-empty">
            Nothing here yet.<span className="lib-empty-drag"> Drag covers here.</span>
          </p>
        )}
      </section>
    </>
  );
}
