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
});
