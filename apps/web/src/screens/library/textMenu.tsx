// The rows of a cover's menu and of a shelf's menu.
import {
  BookOpen,
  FolderPlus,
  GraduationCap,
  ImageIcon,
  ListChecks,
  MinusCircle,
  Pencil,
  Trash2,
} from "lucide-react";
import type { Shelf } from "../../services/libraryTypes.js";
import type { TextListItem } from "../../services/types.js";
import type { MenuItem } from "./MenuButton.js";
import { type ShelfRow, courseUnitOf } from "./shelving.js";

/** What a cover's menu can do with its text. */
export interface TextMenuActions {
  open: (t: TextListItem) => void;
  words: (t: TextListItem) => void;
  unit: (cu: NonNullable<ReturnType<typeof courseUnitOf>>) => void;
  details: (t: TextListItem) => void;
  cover: (t: TextListItem) => void;
  move: (t: TextListItem) => void;
  removeFromShelf: (t: TextListItem, row: ShelfRow) => void;
  remove: (t: TextListItem) => void;
}

export function textMenu(t: TextListItem, on: TextMenuActions, row?: ShelfRow): MenuItem[] {
  // A course text and its unit are one object: the text leads to its unit.
  const courseItem = (): MenuItem[] => {
    const cu = courseUnitOf(t.sourceRef);
    if (!cu) return [];
    return [
      {
        label: "Open its course unit",
        icon: <GraduationCap size={16} aria-hidden />,
        onSelect: () => on.unit(cu),
      },
    ];
  };

  return [
    { label: "Open", icon: <BookOpen size={16} aria-hidden />, onSelect: () => on.open(t) },
    {
      label: "Words from this text",
      icon: <ListChecks size={16} aria-hidden />,
      onSelect: () => on.words(t),
    },
    ...courseItem(),
    {
      label: "Edit details…",
      icon: <Pencil size={16} aria-hidden />,
      onSelect: () => on.details(t),
    },
    {
      label: "Change cover…",
      icon: <ImageIcon size={16} aria-hidden />,
      onSelect: () => on.cover(t),
    },
    {
      label: "Move to…",
      icon: <FolderPlus size={16} aria-hidden />,
      onSelect: () => on.move(t),
    },
    ...(row?.own
      ? [
          {
            label: `Remove from "${row.name}"`,
            icon: <MinusCircle size={16} aria-hidden />,
            onSelect: () => on.removeFromShelf(t, row),
          },
        ]
      : []),
    {
      label: "Delete…",
      icon: <Trash2 size={16} aria-hidden />,
      danger: true,
      onSelect: () => on.remove(t),
    },
  ];
}

/** The menu of one of the learner's shelves. */
export function shelfMenu(
  shelf: Shelf,
  on: { rename: (s: Shelf) => void; remove: (s: Shelf) => void },
): MenuItem[] {
  return [
    {
      label: "Rename…",
      icon: <Pencil size={16} aria-hidden />,
      onSelect: () => on.rename(shelf),
    },
    {
      label: "Delete shelf…",
      icon: <Trash2 size={16} aria-hidden />,
      danger: true,
      onSelect: () => on.remove(shelf),
    },
  ];
}
