import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { BookScrub } from "./BookScrub.js";
import { closeReaderMenu } from "./menuScrim.js";

vi.mock("./menuScrim.js", () => ({ closeReaderMenu: vi.fn(() => false) }));

const label = (pages: number) => (n: number) => `Page ${n + 1} of ${pages}`;

/** The range is 214 px wide: with the 14 px thumb, 21 pages are 10 px apart, page 1 at x = 7. */
function track(input: HTMLElement) {
  input.getBoundingClientRect = () =>
    ({ left: 0, right: 214, width: 214, top: 0, bottom: 28, height: 28, x: 0, y: 0 }) as DOMRect;
}

afterEach(() => vi.restoreAllMocks());

describe("scrub ticks", () => {
  it("a tick stands at its page's share of the track, where the thumb's center would be", () => {
    const { container } = render(
      <BookScrub pages={11} current={0} onJump={() => {}} label={label(11)} ticks={[5, 2]} />,
    );
    const ticks = [...container.querySelectorAll<HTMLElement>(".book-scrub-tick")];
    expect(ticks.map((t) => t.style.left)).toEqual(["calc(50% + 0px)", "calc(20% + 4.2px)"]);
  });

  it("no ticks without bookmarks", () => {
    const { container } = render(
      <BookScrub pages={11} current={0} onJump={() => {}} label={label(11)} />,
    );
    expect(container.querySelector(".book-scrub-tick")).toBeNull();
  });

  it("a drag ending 6 px from a tick lands on it", () => {
    const onJump = vi.fn();
    render(<BookScrub pages={21} current={0} onJump={onJump} label={label(21)} ticks={[10]} />);
    const input = screen.getByRole("slider");
    track(input);
    // Page 11 (index 10) is at x = 107.
    fireEvent.pointerDown(input, { clientX: 50, pointerId: 1 });
    fireEvent.pointerMove(input, { clientX: 113, pointerId: 1 });
    expect(screen.getByText("Page 11 of 21, bookmark")).toBeInTheDocument();
    fireEvent.pointerUp(input, { clientX: 113, pointerId: 1 });
    expect(onJump).toHaveBeenCalledWith(10);
  });

  it("a drag ending 10 px from a tick does not", () => {
    const onJump = vi.fn();
    render(<BookScrub pages={21} current={0} onJump={onJump} label={label(21)} ticks={[10]} />);
    const input = screen.getByRole("slider");
    track(input);
    fireEvent.pointerDown(input, { clientX: 50, pointerId: 1 });
    fireEvent.pointerMove(input, { clientX: 117, pointerId: 1 });
    expect(screen.getByText("Page 12 of 21")).toBeInTheDocument();
    fireEvent.pointerUp(input, { clientX: 117, pointerId: 1 });
    expect(onJump).toHaveBeenCalledWith(11);
  });

  it("the native change of a drag is read from the pointer, so the snap holds", () => {
    const onJump = vi.fn();
    render(<BookScrub pages={21} current={0} onJump={onJump} label={label(21)} ticks={[10]} />);
    const input = screen.getByRole("slider");
    track(input);
    fireEvent.pointerDown(input, { clientX: 113, pointerId: 1 });
    // The browser's own value under the pointer is page 12.
    fireEvent.change(input, { target: { value: "12" } });
    expect(screen.getByText("Page 11 of 21, bookmark")).toBeInTheDocument();
    fireEvent.pointerUp(input, { clientX: 113, pointerId: 1 });
    expect(onJump).toHaveBeenCalledWith(10);
  });

  it("the bubble names the bookmark over a tick and nothing more elsewhere", () => {
    render(<BookScrub pages={40} current={0} onJump={() => {}} label={label(40)} ticks={[11]} />);
    const input = screen.getByRole("slider");
    // The keys move a page at a time, no snap.
    fireEvent.change(input, { target: { value: "12" } });
    expect(screen.getByText("Page 12 of 40, bookmark")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-valuetext", "Page 12 of 40, bookmark");
    fireEvent.change(input, { target: { value: "13" } });
    expect(screen.getByText("Page 13 of 40")).toBeInTheDocument();
    expect(input).toHaveAttribute("aria-valuetext", "Page 13 of 40");
  });

  for (const end of ["pointerUp", "pointerCancel"] as const) {
    it(`after a tap that closed a menu (${end}), a value set with no press or key is taken`, () => {
      vi.mocked(closeReaderMenu).mockReturnValueOnce(true);
      render(<BookScrub pages={21} current={0} onJump={() => {}} label={label(21)} />);
      const input = screen.getByRole("slider");
      track(input);
      fireEvent.pointerDown(input, { clientX: 113, pointerId: 1 });
      fireEvent[end](input, { clientX: 113, pointerId: 1 });
      // A screen reader sets the value.
      fireEvent.change(input, { target: { value: "5" } });
      expect(screen.getByText("Page 5 of 21")).toBeInTheDocument();
    });
  }

  it("ticks move when the screens are measured again", () => {
    const { container, rerender } = render(
      <BookScrub pages={11} current={0} onJump={() => {}} label={label(11)} ticks={[5]} />,
    );
    const left = () => container.querySelector<HTMLElement>(".book-scrub-tick")!.style.left;
    expect(left()).toBe("calc(50% + 0px)");
    rerender(<BookScrub pages={21} current={0} onJump={() => {}} label={label(21)} ticks={[15]} />);
    expect(left()).toBe("calc(75% - 3.5px)");
  });

  it("the bubble stays over the bar at its ends: it hangs right of the first page, left of the last", () => {
    render(<BookScrub pages={5} current={2} onJump={() => {}} label={label(5)} ticks={[0]} />);
    const input = screen.getByRole("slider");
    const bubble = () => document.querySelector<HTMLElement>(".book-scrub-bubble")!;
    fireEvent.change(input, { target: { value: "1" } });
    expect(bubble().style.transform).toBe("translateX(0%)");
    fireEvent.change(input, { target: { value: "3" } });
    expect(bubble().style.transform).toBe("translateX(-50%)");
    fireEvent.change(input, { target: { value: "5" } });
    expect(bubble().style.transform).toBe("translateX(-100%)");
  });
});
