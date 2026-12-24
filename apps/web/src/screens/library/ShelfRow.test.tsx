import { createEvent, fireEvent, render, screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { TextListItem } from "../../services/types.js";
import { ShelfPicker } from "./ShelfPicker.js";
import { ShelfRowView } from "./ShelfRow.js";
import type { ShelfRow } from "./shelving.js";

const texts = (n: number) =>
  Array.from({ length: n }, (_, i) => ({ id: `t${i}`, title: `Text ${i}` })) as TextListItem[];

const rowOf = (n: number): ShelfRow => ({
  id: "s1",
  name: "News",
  own: true,
  group: "own",
  texts: texts(n),
});

const view = (row: ShelfRow) => (
  <ShelfRowView
    row={row}
    first={false}
    shelfMenu={null}
    renderItem={(t, extra) => (
      <li key={t.id}>
        <button type="button" className="lib-open" {...extra}>
          {t.title}
        </button>
      </li>
    )}
  />
);

/** Covers that wrap `perLine` to a line, as a computer lays them out. */
function wrapped(perLine: number) {
  screen.getAllByRole("button").forEach((b, i) => {
    b.getBoundingClientRect = () =>
      new DOMRect((i % perLine) * 144, Math.floor(i / perLine) * 200, 128, 160);
  });
}

const key = (name: string) => fireEvent.keyDown(document.activeElement!, { key: name });

describe("a shelf", () => {
  it("End goes to the last cover when they wrap", () => {
    render(view(rowOf(5)));
    wrapped(3);
    screen.getByRole("button", { name: "Text 0" }).focus();
    key("End");
    expect(document.activeElement).toHaveTextContent("Text 4");
    key("Home");
    expect(document.activeElement).toHaveTextContent("Text 0");
  });

  it("up and down go a line when the covers wrap", () => {
    render(view(rowOf(5)));
    wrapped(3);
    screen.getByRole("button", { name: "Text 0" }).focus();
    key("ArrowRight");
    key("ArrowDown");
    expect(document.activeElement).toHaveTextContent("Text 4");
    key("ArrowUp");
    expect(document.activeElement).toHaveTextContent("Text 1");
  });

  it("has no count beside its name", () => {
    render(view(rowOf(2)));
    expect(screen.getByRole("heading", { name: "News" })).toBeVisible();
    expect(screen.queryByText("2 texts")).toBeNull();
  });

  it("a deleted cover leaves the shelf", () => {
    const { rerender } = render(view(rowOf(3)));
    rerender(view(rowOf(2)));
    expect(screen.queryByRole("button", { name: "Text 2" })).toBeNull();
  });

  it("an empty shelf says where covers go", () => {
    render(view(rowOf(0)));
    expect(screen.getByRole("region", { name: "News" })).toHaveTextContent(
      "Nothing here yet. Drag covers here.",
    );
  });
});

describe("the shelf chips", () => {
  const picker = (onNewShelfDrop = vi.fn()) => (
    <ShelfPicker
      rows={[rowOf(3)]}
      shelves={[]}
      picked="all"
      onPick={() => {}}
      onMove={() => {}}
      onNewShelf={() => {}}
      onNewShelfDrop={onNewShelfDrop}
    />
  );

  it("each shelf's chip has its count, New shelf last", () => {
    render(picker());
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "All shelves",
      "News 3",
      "New shelf",
    ]);
  });

  it("a cover dropped on New shelf is handed on, to ask for a name", () => {
    const drop = vi.fn();
    render(picker(drop));
    const chip = screen.getByRole("button", { name: "New shelf" });
    const e = createEvent.drop(chip);
    Object.defineProperty(e, "dataTransfer", {
      value: {
        types: ["application/x-vuurtoren-texts"],
        getData: (t: string) => (t === "application/x-vuurtoren-texts" ? '["t1"]' : ""),
      },
    });
    fireEvent(chip, e);
    expect(drop).toHaveBeenCalledWith(["t1"], expect.anything());
  });
});
