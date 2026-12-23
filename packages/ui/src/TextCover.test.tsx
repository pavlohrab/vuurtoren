import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { TextCover } from "./TextCover.js";

const cover = (el: HTMLElement) => el.querySelector<HTMLElement>(".k-cover")!;

describe("TextCover, today's look", () => {
  it("B15 a cover with a known share has today's line", () => {
    const { container } = render(<TextCover title="Het weer" kind="paste" coverage={0.6} />);
    const line = cover(container).querySelector<HTMLElement>(".k-cover-meter > span")!;
    expect(line.style.transform).toBe("scaleX(0.6)");
  });

  it("B36 a text at page 3 of 6 has a bar at 50%", () => {
    const { container } = render(
      <TextCover title="Het weer" kind="paste" tone="deep" progress={3 / 6} />,
    );
    const bar = cover(container).querySelector<HTMLElement>(".k-cover-progress > span")!;
    expect(bar.style.transform).toBe("scaleX(0.5)");
  });
});
