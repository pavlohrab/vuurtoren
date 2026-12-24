import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TextCover } from "./TextCover.js";

const cover = (el: HTMLElement) => el.querySelector<HTMLElement>(".k-cover")!;

describe("a small cover whose title has a word wider than the cover", () => {
  /** The title has 60 px for its letters, between 11 px and 5 px. */
  const show = (word: number, size: "sm" | "md" = "sm") => {
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockReturnValue(76);
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockReturnValue(11 + word);
    const { container } = render(
      <TextCover
        title="De steenhouwer"
        kind="story"
        size={size}
        titleSlot={
          <span className="k-cover-title" style={{ padding: "0 5px 9px 11px" }}>
            De steenhouwer
          </span>
        }
      />,
    );
    const title = container.querySelector<HTMLElement>(".k-cover-title")!;
    expect(title).not.toHaveAttribute("data-measure");
    return title.style.getPropertyValue("--title-fit");
  };
  afterEach(() => vi.restoreAllMocks());

  it("has smaller letters until the word fits", () => {
    expect(Number(show(66))).toBeCloseTo(0.9, 2);
  });
  it("keeps its letters when the word fits, though a browser's scroll width is never less than the width inside", () => {
    const inside = (el: HTMLElement) => 76 - (parseFloat(el.style.borderRightWidth) || 0);
    vi.spyOn(HTMLElement.prototype, "clientWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return inside(this);
    });
    vi.spyOn(HTMLElement.prototype, "scrollWidth", "get").mockImplementation(function (
      this: HTMLElement,
    ) {
      return Math.max(inside(this), 11 + 40);
    });
    const { container } = render(
      <TextCover
        title="De kat"
        kind="story"
        size="sm"
        titleSlot={
          <span className="k-cover-title" style={{ padding: "0 5px 9px 11px" }}>
            De kat
          </span>
        }
      />,
    );
    const title = container.querySelector<HTMLElement>(".k-cover-title")!;
    expect(title.style.getPropertyValue("--title-fit")).toBe("");
    expect(title.style.paddingRight).toBe("5px");
    expect(title.style.borderRightWidth).toBe("");
  });
  it("keeps its letters when the word fits", () => {
    expect(show(60)).toBe("");
  });
  it("keeps its letters, and breaks the word, when they would be too small", () => {
    expect(show(90)).toBe("");
  });
  it("a larger cover is not measured", () => {
    expect(show(66, "md")).toBe("");
  });
});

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

describe("TextCover, mounted (element 20)", () => {
  const line = (el: HTMLElement) => cover(el).querySelector<HTMLElement>(".k-cover-line > span");
  const band = (el: HTMLElement) => cover(el).querySelector<HTMLElement>(".k-cover-band");

  it("the title cover has no tint", () => {
    const { container } = render(
      <TextCover look="mounted" title="Het weer" kind="course" tone="deep" hue="#123456" />,
    );
    const el = cover(container);
    expect(el).toHaveClass("k-cover--mounted");
    expect(el).not.toHaveAttribute("data-tone");
    expect(el).not.toHaveAttribute("data-image");
    expect(el).not.toHaveAttribute("data-picture");
    expect(el.getAttribute("style")).toBeNull();
    // The kind is an icon at the bottom, said once to a screen reader.
    expect(el.querySelector(".k-cover-kind")).toHaveTextContent("Course text");
    expect(el.querySelector(".k-cover-kind svg")).toHaveAttribute("width", "16");
  });

  it("the line is how far you read", () => {
    const { container } = render(
      <TextCover look="mounted" title="Het weer" kind="paste" coverage={0.9} progress={0.5} />,
    );
    expect(line(container)!.style.transform).toBe("scaleX(0.5)");
    expect(cover(container).querySelector(".k-cover-meter")).toBeNull();
    expect(band(container)).toBeNull();
  });

  it("a text not begun has no line", () => {
    const { container } = render(
      <TextCover look="mounted" title="Het weer" kind="paste" coverage={0.9} progress={0} />,
    );
    expect(line(container)).toBeNull();
  });

  it("a finished cover has the band and no line", () => {
    const { container } = render(
      <TextCover look="mounted" title="Het weer" kind="paste" progress={1} finished />,
    );
    expect(cover(container)).toHaveAttribute("data-finished");
    expect(band(container)).toHaveAttribute("data-band", "still");
    expect(line(container)).toBeNull();
  });

  it("the band unrolls only where motion is allowed", () => {
    const at = (less: boolean) => {
      vi.stubGlobal("matchMedia", () => ({
        matches: less,
        addEventListener: () => {},
        removeEventListener: () => {},
      }));
      const { container, unmount } = render(
        <TextCover look="mounted" title="Het weer" kind="paste" finished band="unroll" />,
      );
      const got = band(container)!.dataset.band;
      unmount();
      vi.unstubAllGlobals();
      return got;
    };
    expect(at(false)).toBe("unroll");
    expect(at(true)).toBe("still");
  });

  it("a title of one long word breaks and keeps its full name", () => {
    const long = "Arbeidsongeschiktheidsverzekering".repeat(3);
    const { container } = render(<TextCover look="mounted" title={long} kind="pdf" />);
    const title = cover(container).querySelector(".k-cover-title")!;
    expect(title).toHaveTextContent(long);
    expect(title).toHaveAttribute("lang", "nl");
    expect(title).toHaveAttribute("dir", "auto");
    const css = readFileSync(join(import.meta.dirname, "textCover.css"), "utf8");
    const rule = css.match(/\.k-cover-title \{[^}]*\}/)![0];
    expect(rule).toContain("hyphens: auto");
    expect(rule).toContain("overflow-wrap: anywhere");
    expect(rule).toContain("-webkit-line-clamp: 3");
  });

  it("a picture, drawn or your own, is a picture cover", () => {
    const own = render(
      <TextCover look="mounted" title="Het weer" kind="url" imageUrl="blob:own" />,
    );
    expect(cover(own.container)).toHaveAttribute("data-picture");
    expect(cover(own.container).querySelector("img")).toHaveAttribute("src", "blob:own");
    expect(cover(own.container).querySelector(".k-cover-kind")).toBeNull();
    const drawn = render(
      <TextCover look="mounted" title="Het weer" kind="story">
        <span className="drawn" />
      </TextCover>,
    );
    expect(cover(drawn.container)).toHaveAttribute("data-picture");
    expect(cover(drawn.container).querySelector(".drawn")).not.toBeNull();
  });

  it("a picture that does not load gives way to the title cover", () => {
    const at = (url: string) => (
      <TextCover look="mounted" title="Het weer" kind="url" imageUrl={url} />
    );
    const { container, rerender } = render(at("blob:gone"));
    fireEvent.error(cover(container).querySelector("img")!);
    expect(cover(container).querySelector("img")).toBeNull();
    expect(cover(container)).not.toHaveAttribute("data-picture");
    expect(cover(container).querySelector(".k-cover-room .k-cover-title")).not.toBeNull();
    expect(cover(container).querySelector(".k-cover-kind")).toHaveTextContent("Web page");
    // Another picture gets its own try.
    rerender(at("blob:new"));
    expect(cover(container).querySelector("img")).toHaveAttribute("src", "blob:new");
  });

  it("a title slot stands in place of the printed title", () => {
    const { container } = render(
      <TextCover
        look="mounted"
        title="Het weer"
        kind="paste"
        titleSlot={<button type="button">Open Het weer</button>}
      />,
    );
    expect(cover(container).querySelector("button")).toHaveTextContent("Open Het weer");
    expect(cover(container).querySelector(".k-cover-title")).toBeNull();
  });

  it("a share above 1 is a full line", () => {
    const { container } = render(
      <TextCover look="mounted" title="Het weer" kind="paste" progress={1.4} />,
    );
    expect(line(container)!.style.transform).toBe("scaleX(1)");
  });

  it("forced colors keep the line and the band", () => {
    const css = readFileSync(join(import.meta.dirname, "textCover.css"), "utf8");
    const rule = css.slice(css.indexOf("@media (forced-colors: active)"));
    expect(rule).toMatch(/\.k-cover-line > span,\s*\.k-cover-band \{/);
    expect(rule).toContain("forced-color-adjust: none;");
    expect(rule).toContain("background: Highlight;");
  });
});
