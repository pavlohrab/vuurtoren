// A cover dragged onto a shelf: what the drag carries and the handlers that take it.
import type { DragEvent } from "react";
import { DRAG_TYPE, FROM_SHELF_TYPE, STORY_TYPE } from "./LibraryItem.js";

/** Ids carried by a drag of covers in Your texts, or null for anything else. */
function draggedIds(e: DragEvent): string[] | null {
  try {
    const ids = JSON.parse(e.dataTransfer.getData(DRAG_TYPE)) as unknown;
    return Array.isArray(ids) && ids.every((x) => typeof x === "string") ? ids : null;
  } catch {
    return null;
  }
}

/**
 * How a cover was dropped on a shelf: from which shelf, or a story (its slug, no text yet).
 * A drop moves it.
 */
export interface DropHow {
  from: string | null;
  story?: string;
}

/** Drag-and-drop handlers for a shelf (its row, or its chip in the picker). */
export function shelfDrop(
  onDrop: (ids: string[], how: DropHow) => void,
  setOver: (on: boolean) => void,
) {
  return {
    onDragOver: (e: DragEvent) => {
      const types = e.dataTransfer.types;
      if (!types.includes(DRAG_TYPE) && !types.includes(STORY_TYPE)) return;
      e.preventDefault();
      e.dataTransfer.dropEffect = "move";
      setOver(true);
    },
    onDragLeave: (e: DragEvent) => {
      if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(false);
    },
    onDrop: (e: DragEvent) => {
      setOver(false);
      const story = e.dataTransfer.getData(STORY_TYPE);
      if (story) {
        e.preventDefault();
        onDrop([], { from: null, story });
        return;
      }
      const ids = draggedIds(e);
      if (!ids?.length) return;
      e.preventDefault();
      onDrop(ids, { from: e.dataTransfer.getData(FROM_SHELF_TYPE) || null });
    },
  };
}
