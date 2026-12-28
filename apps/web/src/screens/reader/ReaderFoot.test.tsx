import { render, screen, fireEvent } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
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

  describe("with a grammar topic", () => {
    const topic = { title: "Separable verbs", count: 3, onShow: () => {} };
    const named = () => screen.queryAllByRole("button", { name: /^Show grammar/ });

    for (const book of [true, false]) {
      const props = { book, flowChar: 0 };
      const mode = book ? "Book" : "Scroll";

      it(`${mode}: one button names the topic and how many are on screen`, () => {
        foot({ ...props, topic });
        expect(named()).toHaveLength(1);
        expect(named()[0]).toHaveAccessibleName("Show grammar: Separable verbs, 3 on screen");
        expect(named()[0]).toHaveTextContent(/^Separable verbs, 3$/);
      });

      it(`${mode}: none on screen`, () => {
        foot({ ...props, topic: { ...topic, count: 0 } });
        expect(named()[0]).toHaveAccessibleName("Show grammar: Separable verbs, none on screen");
        expect(named()[0]).toHaveTextContent(/^Separable verbs, none$/);
      });

      it(`${mode}: no button without a topic`, () => {
        foot({ ...props, topic: null });
        expect(named()).toHaveLength(0);
      });

      it(`${mode}: a press asks for the topic's bar`, () => {
        const onShow = vi.fn();
        foot({ ...props, topic: { ...topic, onShow } });
        fireEvent.click(named()[0]!);
        expect(onShow).toHaveBeenCalledOnce();
      });
    }

    /** The foot with Book's page beside it, and what that page hears. */
    const withPage = (onShow = vi.fn()) => {
      const page = document.createElement("div");
      page.className = "reader-page";
      page.innerHTML = '<div class="book"></div>';
      const heard: string[] = [];
      for (const type of ["pointerdown", "pointermove", "pointerup", "pointercancel"])
        page.firstElementChild!.addEventListener(type, (e) =>
          heard.push(`${type} ${(e as PointerEvent).clientX}`),
        );
      document.body.append(page);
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
          topic={{ ...topic, onShow }}
        />,
        { container: page.appendChild(document.createElement("div")) },
      );
      return { heard, onShow, button: named()[0]! };
    };
    const finger = (el: Element, type: string, clientX: number, pointerType = "touch") =>
      fireEvent(el, new PointerEvent(type, { bubbles: true, clientX, pointerType, pointerId: 1 }));

    it("Book: a swipe on the name goes to the page, and is no press", () => {
      const { heard, onShow, button } = withPage();
      finger(button, "pointerdown", 200);
      finger(button, "pointermove", 180);
      finger(button, "pointerup", 120);
      fireEvent.click(button, { detail: 1 });
      expect(heard).toEqual(["pointerdown 200", "pointermove 180", "pointerup 120"]);
      expect(onShow).not.toHaveBeenCalled();
      // The next tap is a press, and so is the keyboard.
      fireEvent.click(button);
      expect(onShow).toHaveBeenCalledOnce();
      finger(button, "pointerdown", 200);
      finger(button, "pointerup", 203);
      fireEvent.click(button, { detail: 1 });
      expect(onShow).toHaveBeenCalledTimes(2);
    });

    it("Book: a mouse on the name is only a press", () => {
      const { heard, onShow, button } = withPage();
      finger(button, "pointerdown", 200, "mouse");
      finger(button, "pointerup", 150, "mouse");
      fireEvent.click(button, { detail: 1 });
      expect(heard).toEqual([]);
      expect(onShow).toHaveBeenCalledOnce();
    });

    it("Book: a mouse press after a swipe is a press", () => {
      const { onShow, button } = withPage();
      finger(button, "pointerdown", 200);
      finger(button, "pointermove", 150);
      finger(button, "pointerup", 120);
      finger(button, "pointerdown", 200, "mouse");
      finger(button, "pointerup", 200, "mouse");
      fireEvent.click(button, { detail: 1 });
      expect(onShow).toHaveBeenCalledOnce();
    });

    it("Scroll: the share and the minutes stand at the ends, as in Book", () => {
      const { container } = foot({ book: false, flowChar: 0, topic });
      const line = container.querySelector(".book-left")!;
      expect([...line.children].map((e) => e.textContent)).toEqual([
        "0% read",
        "Separable verbs, 3",
        "3 min left",
      ]);
    });

    it("Scroll: they stand there for the chip too, without a button", () => {
      const { container } = foot({ book: false, flowChar: 0, chip: true });
      const line = container.querySelector(".book-left")!;
      expect([...line.children].map((e) => e.textContent)).toEqual(["0% read", "3 min left"]);
      expect(container.querySelector(".book-chrome")).toHaveAttribute("data-topic");
    });
  });
});
