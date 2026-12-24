import { describe, expect, it } from "vitest";
import type { TextListItem } from "../../services/types.js";
import type { ShelfRow } from "./shelving.js";
import { type TextMenuActions, shelfMenu, textMenu } from "./textMenu.js";

const text = { id: "t1", title: "Unit 3", sourceRef: "course:opmaat:3" } as TextListItem;
const on = {} as TextMenuActions;
const row = (own: boolean) =>
  ({ id: "s1", name: "News", own, group: "own", texts: [] }) as ShelfRow;
const labels = (items: { label: string }[]) => items.map((i) => i.label);

describe("a cover's menu", () => {
  it("the menu's rows in their order", () => {
    expect(labels(textMenu(text, on, row(true)))).toEqual([
      "Open",
      "Edit details",
      "Change the cover",
      "Move to a shelf",
      "Remove from “News”",
      "Words from this text",
      "Open its course unit",
      "Delete this text",
    ]);
  });

  it("Remove from a shelf only on your own shelf", () => {
    expect(labels(textMenu(text, on, row(false))).some((l) => l.startsWith("Remove"))).toBe(false);
    expect(labels(textMenu(text, on)).some((l) => l.startsWith("Remove"))).toBe(false);
  });
});

describe("a shelf's menu", () => {
  it("renames and deletes", () => {
    expect(labels(shelfMenu({} as never, {} as never))).toEqual(["Rename", "Delete shelf"]);
  });
});
