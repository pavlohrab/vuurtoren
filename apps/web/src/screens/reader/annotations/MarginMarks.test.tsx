/**
 * Scroll's margin marks find their words with one sweep over the text per layout, however many
 * bookmarks there are.
 */
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { WORD } from "../flowAnchor.js";
import { MarginMarks } from "./MarginMarks.js";

afterEach(() => vi.restoreAllMocks());

describe("MarginMarks", () => {
  it("sweeps the words once per measure, not once per bookmark", () => {
    const words = 40;
    const marks = Array.from({ length: 8 }, (_, k) => ({
      char: k * 50,
      annId: `b${k}`,
      quote: `w${k * 5}`,
    }));
    const all = vi.spyOn(Element.prototype, "querySelectorAll");
    const sweeps = () => all.mock.calls.filter(([sel]) => sel === WORD).length;
    const { container } = render(
      <div>
        <div className="k-reader">
          {Array.from({ length: words }, (_, i) => (
            <span key={i} className="k-tok" data-i={i}>
              w{i}{" "}
            </span>
          ))}
        </div>
        <MarginMarks
          marks={marks}
          topChar={0}
          removable
          onRemove={() => {}}
          charOf={(i) => (i < words ? i * 10 : undefined)}
        />
      </div>,
    );
    expect(sweeps()).toBe(1);
    expect(container.querySelectorAll(".margin-mark")).toHaveLength(7);
  });

  it("on a computer the mark stands 20 px right of the text and has its ×; a phone's has none", () => {
    // The text column ends at 500 px, the scroller at 600 px.
    vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      const right = this.classList.contains("k-reader") ? 500 : 0;
      const width = this.classList.contains("margin-marks") ? 600 : 0;
      return { left: 0, right: right || width, top: 0, width, height: 0 } as DOMRect;
    });
    const draw = (removable: boolean) =>
      render(
        <div>
          <div className="k-reader">
            <span className="k-tok" data-i={0}>
              w
            </span>
          </div>
          <MarginMarks
            marks={[{ char: 0, annId: "b", quote: "w" }]}
            topChar={99}
            removable={removable}
            onRemove={() => {}}
            charOf={() => 0}
          />
        </div>,
      );
    const computer = draw(true);
    const mark = computer.container.querySelector<HTMLElement>(".margin-mark")!;
    // The ribbon is 12 px wide in a 32 px button.
    expect(mark.style.left).toBe(`${500 + 20 + 6 - 16}px`);
    expect(mark.querySelector(".margin-mark-x svg")).toBeInTheDocument();
    computer.unmount();
    expect(draw(false).container.querySelector(".margin-mark-x")).toBeNull();
  });
});
