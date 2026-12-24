import { Link } from "@tanstack/react-router";
import { CoverageMeter, WordStateChip } from "@app/ui";
import { Check } from "lucide-react";
import { type DragEvent, type FocusEvent, type KeyboardEvent, useRef } from "react";
import type { TextListItem } from "../../services/types.js";
import { type MenuItem, MenuButton } from "./MenuButton.js";
import { shelfLine } from "./coverLine.js";
import { LibraryTextCover, useFinishedText } from "./LibraryTextCover.js";
import { useBand } from "./useBand.js";
import { readingState } from "./shelving.js";
import { minutesLeft, readingWpm } from "../../textPages.js";
import { useCanAddTexts } from "../../platform/canAddTexts.js";
import { useLongPress } from "../../platform/useLongPress.js";
import { plural } from "../../format.js";

/** MIME type of a dragged cover from Your texts (JSON array of text ids). */
export const DRAG_TYPE = "application/x-vuurtoren-texts";
/** A dragged story (its slug): a drop adds it to your texts first, then to the shelf. */
export const STORY_TYPE = "application/x-vuurtoren-story";
/** The shelf a dragged cover comes from (a drop moves it off the shelves it was on). */
export const FROM_SHELF_TYPE = "application/x-vuurtoren-from-shelf";

export interface LibraryItemProps {
  text: TextListItem;
  /** "shelf": a cover in a bookshelf row; "grid": the All texts view, with more meta. */
  variant: "shelf" | "grid";
  menu: MenuItem[];
  /** Select mode: the cover toggles this text's selection instead of opening it. */
  onToggle: () => void;
  selecting: boolean;
  selected: boolean;
  /** Roving focus inside a shelf row: only the active cover is in the tab order. */
  tabIndex?: number;
  onFocus?: (e: FocusEvent<HTMLElement>) => void;
  onKeyDown?: (e: KeyboardEvent<HTMLElement>) => void;
  /** Ids to drag with this cover (the selection when it is part of it). */
  dragIds: () => string[];
  /** The learner's shelf this cover sits on, if any (dragging it away moves it). */
  fromShelf?: string | undefined;
  /** A long press with a finger (the phone): Move to…. */
  onLongPress?: (() => void) | undefined;
  /** Something on this page may move. */
  moves?: boolean;
}

/** One text of Your texts: the cover, a quiet line under it and a "…" menu. */
export function LibraryItem({
  text: t,
  variant,
  menu,
  onToggle,
  selecting,
  selected,
  tabIndex,
  onFocus,
  onKeyDown,
  dragIds,
  fromShelf,
  onLongPress,
  moves = true,
}: LibraryItemProps) {
  const press = useLongPress(onLongPress);
  const state = readingState(t);
  const canAdd = useCanAddTexts();
  // A phone without a server can't prepare a text: it waits for the computer to send it.
  const waiting = !t.analyzed && !canAdd;
  const read = useFinishedText(t.id, true);
  const finished = read !== undefined;
  const item = useRef<HTMLLIElement>(null);
  const band = useBand(item, t.id, read?.at, moves);
  const minutes = minutesLeft(t, readingWpm());
  const status =
    variant === "shelf"
      ? shelfLine({
          waiting,
          finished,
          newWords: t.newTypes,
          started: state.kind === "reading",
          minutes,
        })
      : waiting
        ? "Waiting for your computer"
        : finished
          ? "Finished"
          : state.kind === "reading"
            ? `${plural(minutes, "minute")} left`
            : `${t.wordCount.toLocaleString("en")} words`;
  const onDragStart = (e: DragEvent<HTMLElement>) => {
    e.dataTransfer.setData(DRAG_TYPE, JSON.stringify(dragIds()));
    if (fromShelf) e.dataTransfer.setData(FROM_SHELF_TYPE, fromShelf);
    e.dataTransfer.setData("text/plain", t.title);
    e.dataTransfer.effectAllowed = "move";
    // The page knows a drag is on, so the shelves that take nothing fade.
    e.currentTarget.closest(".library")?.setAttribute("data-dragging", "");
  };
  const onDragEnd = (e: DragEvent<HTMLElement>) => {
    e.currentTarget.closest(".library")?.removeAttribute("data-dragging");
  };
  const cover = (
    <LibraryTextCover
      text={t}
      look="mounted"
      band={band === "unroll" ? "unroll" : "still"}
      progress={state.kind === "reading" ? state.page / state.pages : null}
    />
  );
  return (
    <li
      ref={item}
      className="lib-item"
      data-variant={variant}
      data-selected={selected ? "" : undefined}
      data-leave-key={t.id}
      data-rm-fade=""
      data-band-waits={band === "waits" ? "" : undefined}
    >
      {/* While selecting, the drag sits on this box: Chromium starts no drag from a button. */}
      <div
        className="lib-item-cover"
        {...(selecting && selected ? { draggable: true, onDragStart, onDragEnd } : {})}
      >
        {selecting ? (
          <button
            type="button"
            className="lib-open"
            data-text-id={t.id}
            aria-label={t.title}
            aria-pressed={selected}
            {...(tabIndex !== undefined ? { tabIndex } : {})}
            onClick={onToggle}
            onFocus={onFocus}
            onKeyDown={onKeyDown}
          >
            {cover}
            <span className="lib-check" aria-hidden>
              {selected ? <Check size={14} /> : null}
            </span>
          </button>
        ) : (
          // A real link: middle-click and "Open in new tab" work.
          <Link
            to="/read/$textId"
            params={{ textId: t.id }}
            className="lib-open"
            data-text-id={t.id}
            aria-label={t.title}
            {...(tabIndex !== undefined ? { tabIndex } : {})}
            draggable
            onDragStart={onDragStart}
            onDragEnd={onDragEnd}
            onFocus={onFocus}
            onKeyDown={onKeyDown}
            {...press}
          >
            {cover}
          </Link>
        )}
        {selecting ? null : (
          <MenuButton
            className="lib-item-menu"
            label={`Menu of ${t.title}`}
            title={
              <span lang="nl" dir="auto">
                {t.title}
              </span>
            }
            items={menu}
          />
        )}
      </div>
      <div className="lib-item-meta">
        <span>{status}</span>
        {t.level && variant === "grid" ? <span className="lib-level">about {t.level}</span> : null}
        {/* Your own texts: a rough level from the common words (stories have their own). */}
        {variant === "grid" && !t.level && t.roughLevel ? (
          <span className="lib-level" title="How common its words are">
            about {t.roughLevel}
          </span>
        ) : null}
        {variant === "grid" && t.newTypes !== null ? (
          <WordStateChip state="unknown" count={t.newTypes} />
        ) : null}
      </div>
      {variant === "grid" ? (
        <>
          {[t.author, t.note].map((fact, i) =>
            fact ? (
              <p key={i} className="lib-item-note" dir="auto">
                {fact}
              </p>
            ) : null,
          )}
          <CoverageMeter value={t.coverage} block label="Whole text" />
        </>
      ) : null}
    </li>
  );
}
