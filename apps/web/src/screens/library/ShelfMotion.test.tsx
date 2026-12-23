import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TextListItem } from "../../services/types.js";
import { Covers } from "./Covers.js";
import { ShelfMotion, forgetPlaces } from "./ShelfMotion.js";

const text = (id: string, finishedAt?: number) =>
  ({ id, title: id, lastSegment: 0, pages: null, ...(finishedAt ? { finishedAt } : {}) }) as never;

type Shelves = [string, string[]][];

/** Library in small: shelves of covers with a section under them. */
function Page({
  shelves,
  done = [],
  moves = true,
  viewKey = "all",
  first = false,
}: {
  shelves: Shelves;
  done?: string[];
  moves?: boolean;
  viewKey?: string;
  first?: boolean;
}) {
  const ids = [...new Set(shelves.flatMap(([, t]) => t))];
  const key = JSON.stringify([ids, done]);
  const texts = (cache[key] ??= ids.map((id) => text(id, done.includes(id) ? 1 : 0)));
  return (
    <div className="library">
      <ShelfMotion texts={texts} viewKey={viewKey} moves={moves} />
      <section className="lib-own">
        {shelves.map(([id, own]) => (
          <section key={id} data-shelf-id={id}>
            <Covers first={first}>
              {own.map((t) => (
                <li key={t} data-leave-key={t}>
                  <a href="#x">{t}</a>
                </li>
              ))}
            </Covers>
          </section>
        ))}
      </section>
      <section id="below" />
    </div>
  );
}
const cache: Record<string, TextListItem[]> = {};

/** Every shelf is 200 high and every cover 100 wide, so a place says where a cover stands. */
function box(this: Element): DOMRect {
  if (this.matches(".library")) return new DOMRect(0, 0, 400, 2000);
  if (this.matches("[data-shelf-id]"))
    return new DOMRect(0, [...this.parentElement!.children].indexOf(this) * 200, 400, 200);
  if (this.matches("#below"))
    return new DOMRect(0, document.querySelectorAll("[data-shelf-id]").length * 200, 400, 200);
  if (this.matches("li")) {
    const shelf = box.call(this.closest("[data-shelf-id]")!);
    return new DOMRect([...this.parentElement!.children].indexOf(this) * 100, shelf.top, 90, 180);
  }
  return new DOMRect(0, 0, 400, 2000);
}

interface Played {
  el: Element;
  frames: Keyframe[];
  opts: KeyframeAnimationOptions;
  end: () => void;
}
let played: Played[] = [];
const of = (id: string) =>
  played.filter((p) => p.el.matches(`[data-leave-key="${id}"]`) || p.el.id === id);

beforeEach(() => {
  played = [];
  forgetPlaces();
  vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(box);
  Element.prototype.animate = function (this: Element, frames, opts) {
    const a = { cancel: () => {}, onfinish: null as null | (() => void), oncancel: null };
    played.push({
      el: this,
      frames: frames as Keyframe[],
      opts: opts as KeyframeAnimationOptions,
      end: () => a.onfinish?.(),
    });
    return a as never;
  };
});
afterEach(() => {
  vi.restoreAllMocks();
  delete (Element.prototype as Partial<Element>).animate;
});

const BEFORE: Shelves = [
  ["auto:new", ["a", "b"]],
  ["auto:done", ["x", "y"]],
];
const AFTER: Shelves = [
  ["auto:new", ["b"]],
  ["auto:done", ["a", "x", "y"]],
];

describe("a finished text", () => {
  it("moves to its place in 300 ms, and the covers it passes move over with it", () => {
    const { rerender, container } = render(<Page shelves={BEFORE} done={["x", "y"]} />);
    rerender(<Page shelves={AFTER} done={["x", "y", "a"]} />);
    const flight = played.find((p) => p.el.closest(".lib-flights"))!;
    expect(flight.frames[0]).toEqual({ transform: "translate(0px, -200px)" });
    expect(flight.opts).toMatchObject({ duration: 300, easing: "cubic-bezier(0.45, 0, 0.2, 1)" });
    expect(of("x")[0]!.frames[0]).toEqual({ transform: "translate(-100px, 0px)" });
    expect(of("x")[0]!.opts.duration).toBe(300);
    expect(of("b")[0]!.frames[0]).toEqual({ transform: "translate(100px, 0px)" });
    // The copy that flies is out of the way of a press, a reader and the keyboard, then it goes.
    const copy = container.querySelector(".lib-flights")!;
    expect(copy).toHaveAttribute("inert");
    expect(copy).toHaveAttribute("aria-hidden", "true");
    expect(copy.querySelector("[data-leave-key]")).toBeNull();
    flight.end();
    expect(container.querySelector(".lib-flights")).toBeNull();
  });

  it("what is below comes along when a shelf goes", () => {
    const { rerender } = render(
      <Page
        shelves={[
          ["auto:new", ["a"]],
          ["auto:done", ["x"]],
        ]}
        done={["x"]}
      />,
    );
    rerender(<Page shelves={[["auto:done", ["a", "x"]]]} done={["x", "a"]} />);
    expect(of("below")[0]!.frames[0]).toEqual({ transform: "translate(0px, 200px)" });
    expect(of("below")[0]!.opts.duration).toBe(300);
  });

  it("moves when Library opens again after the reader, and only then", () => {
    const first = render(<Page shelves={BEFORE} done={["x", "y"]} />);
    first.unmount();
    const second = render(<Page shelves={AFTER} done={["x", "y", "a"]} />);
    expect(played.some((p) => p.el.closest(".lib-flights"))).toBe(true);
    second.unmount();
    played = [];
    render(<Page shelves={AFTER} done={["x", "y", "a"]} />);
    expect(played).toEqual([]);
  });

  it("nothing plays when the texts are read again or another shelf is picked", () => {
    const { rerender } = render(<Page shelves={BEFORE} done={["x", "y"]} />);
    rerender(<Page shelves={[...BEFORE]} done={["y", "x"]} />);
    rerender(<Page shelves={AFTER} done={["x", "y", "a"]} viewKey="auto:done" />);
    expect(played).toEqual([]);
  });

  it("without motion it only fades in at its place", () => {
    const { rerender } = render(<Page shelves={BEFORE} done={["x", "y"]} moves={false} />);
    rerender(<Page shelves={AFTER} done={["x", "y", "a"]} moves={false} />);
    expect(played.map((p) => [p.el.getAttribute("data-leave-key"), p.frames])).toEqual([
      ["a", [{ opacity: 0 }, { opacity: 1 }]],
    ]);
  });
});

describe("a new text", () => {
  it("fades in for 200 ms where it stands", () => {
    const { rerender } = render(<Page shelves={[["auto:new", ["b"]]]} />);
    rerender(<Page shelves={[["auto:new", ["a", "b"]]]} />);
    expect(of("a")).toHaveLength(1);
    expect(of("a")[0]!.frames).toEqual([{ opacity: 0 }, { opacity: 1 }]);
    expect(of("a")[0]!.opts).toMatchObject({ duration: 200 });
  });

  it("comes in sight at the front of a row that stood at its start", () => {
    const { rerender, container } = render(<Page shelves={[["auto:new", ["b"]]]} />);
    const row = container.querySelector(".lib-row")!;
    let left = 0;
    // The browser snaps to the cover that was first, one place on now.
    Object.defineProperty(row, "scrollLeft", {
      get: () => (row.children.length > 1 && left === 0 ? 100 : Math.max(0, left)),
      set: (v: number) => (left = v === 0 ? -1 : v),
    });
    rerender(<Page shelves={[["auto:new", ["a", "b"]]]} />);
    expect(row.scrollLeft).toBe(0);
  });
});

describe("only covers in sight", () => {
  const many = Array.from({ length: 300 }, (_, i) => `t${i}`);

  it("300 texts: the first visit plays those in sight", () => {
    const { container } = render(<Page shelves={[["auto:new", many]]} first />);
    const items = [...container.querySelectorAll("li")];
    // The window is 1024 px wide and a cover takes 100.
    expect(items.filter((el) => !el.hasAttribute("data-still"))).toHaveLength(11);
  });

  it("300 texts: a move plays those in sight", () => {
    const { rerender } = render(<Page shelves={[["auto:new", many]]} />);
    rerender(<Page shelves={[["auto:new", ["new", ...many]]]} />);
    expect(played.length).toBeLessThan(13);
  });

  it("a cover that comes later is not in the first wave", () => {
    const { rerender, container } = render(<Page shelves={[["auto:new", ["b"]]]} first />);
    rerender(<Page shelves={[["auto:new", ["a", "b"]]]} first />);
    expect(container.querySelector('[data-leave-key="a"]')).toHaveAttribute("data-still");
    expect(container.querySelector('[data-leave-key="b"]')).not.toHaveAttribute("data-still");
  });
});
