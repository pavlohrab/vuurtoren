import { render, screen } from "@testing-library/react";
import type { ReactElement, ReactNode } from "react";
import { describe, expect, it } from "vitest";
import { ComputerFrameContext } from "./mode.js";
import { PageHead } from "./PageHead.js";
import { PageSheet, PhoneSheet } from "./PageSheet.js";

const frame = (computer: boolean, page: ReactNode): ReactElement => (
  <ComputerFrameContext.Provider value={computer}>
    <div className="page">{page}</div>
  </ComputerFrameContext.Provider>
);
const head = {
  title: "Exam",
  line: "Questions like the official ones.",
  action: <button type="button">Menu of Exam</button>,
  back: <a href="/">Today</a>,
};
const sheet = () => document.querySelector(".k-psheet");
const h1 = () => screen.getByRole("heading", { level: 1 });

describe("PageSheet on a phone without a sheet", () => {
  it("is PageHead and the body after it, with nothing around them", () => {
    const { container, unmount } = render(
      frame(
        false,
        <>
          <PageHead {...head} />
          <p>Lezen</p>
        </>,
      ),
    );
    const today = container.innerHTML;
    unmount();
    const now = render(
      frame(
        false,
        <PageSheet {...head} phoneSheet={false} next={<p>Set 2</p>} aside={<p>The coast</p>}>
          <p>Lezen</p>
        </PageSheet>,
      ),
    );
    expect(now.container.innerHTML).toBe(today);
  });
  it("has its notice between the head and the body, where the page had it", () => {
    const notice = <p role="alert">No results</p>;
    const { container, unmount } = render(
      frame(
        false,
        <>
          <PageHead {...head} />
          {notice}
          <p>Lezen</p>
        </>,
      ),
    );
    const today = container.innerHTML;
    unmount();
    const now = render(
      frame(
        false,
        <PageSheet {...head} phoneSheet={false} notice={notice}>
          <p>Lezen</p>
        </PageSheet>,
      ),
    );
    expect(now.container.innerHTML).toBe(today);
  });
  it("draws no quiet bars while it waits", () => {
    render(frame(false, <PageSheet title="Exam" waiting />));
    expect(document.querySelector(".k-skeleton")).toBeNull();
  });
});

describe("PageSheet on a phone", () => {
  const phone = () => document.querySelector(".k-psheet-phone");
  it("has the head, the notice and that part on the sheet, and the body after it", () => {
    render(
      frame(
        false,
        <PageSheet {...head} notice={<p>No results</p>} next={<p>Set 2</p>} phone={<p>Lesson 1</p>}>
          <p>Lezen</p>
        </PageSheet>,
      ),
    );
    for (const el of [h1(), screen.getByText("No results"), screen.getByText("Lesson 1")])
      expect(phone()).toContainElement(el);
    expect(screen.getAllByText("No results")).toHaveLength(1);
    expect(screen.queryByText("Set 2")).toBeNull();
    expect(phone()!.nextElementSibling).toBe(screen.getByText("Lezen"));
    // The rules of the computer's sheet are not for this one.
    expect(sheet()).toBeNull();
  });
  it("without that part the sheet has the head alone", () => {
    render(frame(false, <PageSheet title="Exam" next={<p>Set 2</p>} />));
    expect([...phone()!.children]).toEqual([document.querySelector(".k-pagehead")]);
  });
  it("a computer does not draw it", () => {
    render(frame(true, <PageSheet title="Exam" phone={<p>Lesson 1</p>} />));
    expect(phone()).toBeNull();
    expect(screen.queryByText("Lesson 1")).toBeNull();
  });
});

describe("PhoneSheet", () => {
  it("is the same element in both frames, and a sheet on a phone only", () => {
    const { rerender } = render(frame(false, <PhoneSheet>Lesson done</PhoneSheet>));
    const el = screen.getByText("Lesson done");
    expect(el).toHaveClass("k-psheet-phone");
    rerender(frame(true, <PhoneSheet>Lesson done</PhoneSheet>));
    expect(screen.getByText("Lesson done")).toBe(el);
    expect(el).not.toHaveClass("k-psheet-phone");
  });
});

describe("PageSheet on a computer", () => {
  it("has the head, the next thing and the aside on the sheet, and the body after it", () => {
    render(
      frame(
        true,
        <PageSheet {...head} next={<p>Set 2</p>} aside={<p>The coast</p>}>
          <p>Lezen</p>
        </PageSheet>,
      ),
    );
    expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
    for (const el of [
      h1(),
      screen.getByRole("link", { name: "Today" }),
      screen.getByRole("button", { name: "Menu of Exam" }),
      screen.getByText("Set 2"),
      screen.getByText("The coast"),
    ])
      expect(sheet()).toContainElement(el);
    expect(sheet()!.nextElementSibling).toBe(screen.getByText("Lezen"));
  });
  it("has its notice on the sheet, right after the head and before the next thing", () => {
    render(frame(true, <PageSheet title="Exam" notice={<p>No results</p>} next={<p>Set 2</p>} />));
    const notice = screen.getByText("No results");
    expect(notice.parentElement).toBe(sheet());
    expect(notice.previousElementSibling).toHaveClass("k-pagehead");
    expect(notice.nextElementSibling).toHaveTextContent("Set 2");
  });
  it("gives no space to what a page does not have", () => {
    render(frame(true, <PageSheet title="Exam" />));
    expect(sheet()!.children).toHaveLength(1);
  });
  it("the title takes the focus as the page opens, unless asked not to", () => {
    const { unmount } = render(frame(true, <PageSheet title="Exam" />));
    expect(h1()).toHaveFocus();
    unmount();
    render(frame(true, <PageSheet title="Exam" focusOnOpen={false} />));
    expect(h1()).not.toHaveFocus();
  });
  it("the title's focus stays without a ring when the page is drawn again", () => {
    const { rerender } = render(frame(true, <PageSheet title="Exam" />));
    rerender(frame(true, <PageSheet title="Exam" next={<p>Set 2</p>} />));
    expect(h1()).toHaveAttribute("data-focus-from-open");
  });
  it("holds the place of the next thing while it waits, and says that it is busy", () => {
    const { rerender } = render(
      frame(true, <PageSheet title="Exam" waiting next={<p>Set 2</p>} />),
    );
    expect(sheet()).toHaveAttribute("aria-busy", "true");
    expect(document.querySelectorAll(".k-skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByText("Set 2")).toBeNull();
    rerender(frame(true, <PageSheet title="Exam" next={<p>Set 2</p>} />));
    expect(sheet()).not.toHaveAttribute("aria-busy");
    expect(document.querySelector(".k-skeleton")).toBeNull();
    expect(screen.getByText("Set 2")).toBeInTheDocument();
  });
  it("gives its bars the heights of a name, a line of Dutch and a large button", () => {
    render(frame(true, <PageSheet title="Exam" waiting />));
    const heights = [...document.querySelectorAll<HTMLElement>(".k-skeleton")].map(
      (bar) => bar.style.height,
    );
    expect(heights).toEqual(["24px", "38px", "48px"]);
  });
  it("draws the page's own bars in the place of the next thing, and is busy", () => {
    render(frame(true, <PageSheet title="Exam" waiting={<p>Own bars</p>} next={<p>Set 2</p>} />));
    expect(sheet()).toHaveAttribute("aria-busy", "true");
    expect(screen.getByText("Own bars").parentElement).toHaveClass("k-psheet-next");
    expect(document.querySelector(".k-skeleton")).toBeNull();
    expect(screen.queryByText("Set 2")).toBeNull();
  });
  it("holds two lines of Dutch beside a picture, where a sentence takes them", () => {
    render(frame(true, <PageSheet title="Exam" waiting aside={<p>The coast</p>} />));
    expect(document.querySelector<HTMLElement>(".k-psheet-wait-line")!.style.height).toBe("75px");
  });
});

describe("a window that changes between the two", () => {
  const page = (computer: boolean) =>
    frame(
      computer,
      <PageSheet title="Add text">
        <input aria-label="Text" />
      </PageSheet>,
    );
  it("keeps what was typed and leaves the focus where it is", () => {
    const { rerender } = render(page(true));
    const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Text" });
    field.focus();
    field.value = "Een zin";
    for (const computer of [false, true]) {
      rerender(page(computer));
      expect(screen.getByRole("textbox", { name: "Text" })).toBe(field);
      expect(field).toHaveFocus();
    }
  });
});

describe("PageSheet over a page with a title of its own", () => {
  it("has the area's name as text, and the page's title is the h1 with the focus", () => {
    render(
      frame(
        true,
        <PageSheet title="Settings" titleAs="p">
          <PageHead title="Reading" />
        </PageSheet>,
      ),
    );
    expect(sheet()).toHaveTextContent("Settings");
    expect(h1()).toHaveTextContent("Reading");
    expect(h1()).toHaveFocus();
  });
});
