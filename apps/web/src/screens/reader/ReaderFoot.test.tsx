import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import type { ReadingView } from "../../services/types.js";
import { ReaderFoot } from "./ReaderFoot.js";

const data = { tokens: [] } as unknown as ReadingView;
const foot = (props: Partial<Parameters<typeof ReaderFoot>[0]>) =>
  render(
    <ReaderFoot
      book
      data={data}
      flowPlans={[]}
      flowChar={undefined}
      minutes={3}
      bookAt={{ screen: 3, screens: 7 }}
      ticks={[]}
      onJump={() => {}}
      {...props}
    />,
  );

describe("ReaderFoot", () => {
  it("Scroll's line has a comma and no dot", () => {
    const { container } = foot({ book: false, flowChar: 0 });
    expect(container.querySelector(".book-left")).toHaveTextContent(/^0% read, 3 min left$/);
  });

  it("at the very bottom Scroll says that all is read", () => {
    const scroller = document.body.appendChild(document.createElement("div"));
    scroller.className = "scroll-flow";
    Object.defineProperties(scroller, {
      scrollHeight: { value: 1000 },
      clientHeight: { value: 400 },
    });
    const { container } = foot({ book: false, flowChar: 0 });
    const line = container.querySelector(".book-left")!;
    scroller.scrollTop = 600;
    fireEvent.scroll(scroller);
    expect(line).toHaveTextContent(/^100% read, 0 min left$/);
    // Up again: the place says it, as before.
    scroller.scrollTop = 500;
    fireEvent.scroll(scroller);
    expect(line).toHaveTextContent(/^0% read, 3 min left$/);
    scroller.remove();
  });

  it("Book's line has the page and the time apart, with no dot", () => {
    const { container } = foot({});
    const parts = [...container.querySelectorAll(".book-left > span")].map((s) => s.textContent);
    expect(parts).toEqual(["Page 4 of 7", "3 min left"]);
    expect(container.querySelector(".book-left")!.textContent).not.toContain("·");
  });

  it("1 min left", () => {
    foot({ minutes: 1 });
    expect(screen.getByText("1 min left")).toBeInTheDocument();
  });

  it("the bubble names the bookmark", () => {
    foot({ ticks: [4] });
    fireEvent.change(screen.getByRole("slider"), { target: { value: "5" } });
    expect(screen.getByRole("status")).toHaveTextContent("Page 5 of 7, bookmark");
  });
});
