import { act, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ArmedButton } from "./ArmedButton.js";
import { LessonFrame, PinnedBar } from "./LessonFrame.js";
import { LessonTop, type LessonTopProps } from "./LessonTop.js";
import { type Rate, RateButtons } from "./RateButtons.js";
import { ComputerFrameContext } from "./mode.js";
import { ResultSheet } from "./ResultSheet.js";
import { Sheet } from "./Sheet.js";

// jsdom has no custom element that NumberFlow could update.
vi.mock("@number-flow/react", () => ({
  default: (p: { value: number }) => <span>{p.value}</span>,
}));

const now = () => performance.now();
/** Moves the clock that the arming rule reads. */
function advance(ms: number): void {
  const at = performance.now() + ms;
  vi.spyOn(performance, "now").mockReturnValue(at);
}
afterEach(() => vi.restoreAllMocks());

const press = (name: string | RegExp) => userEvent.click(screen.getByRole("button", { name }));

function Top({
  answered = 0,
  toRetry = 0,
  toGo = 0,
  unit = "exercise",
  ...rest
}: Partial<LessonTopProps["counts"]> & Partial<Omit<LessonTopProps, "counts">>) {
  return (
    <LessonTop
      close="Close the lesson"
      onClose={() => {}}
      share={0.6}
      barText="6 of 10"
      counts={{ answered, toRetry, toGo, unit }}
      {...rest}
    />
  );
}

function FrameWithSheet({ onLeave }: { onLeave: () => void }) {
  const [open, setOpen] = useState(true);
  return (
    <LessonFrame label="A lesson" top={null} onLeave={onLeave}>
      <p>The task</p>
      <Sheet kind="menu" open={open} onOpenChange={setOpen} label="A word">
        <button type="button">One</button>
      </Sheet>
    </LessonFrame>
  );
}

const RATES: Record<Rate, { interval: string }> = {
  again: { interval: "1d" },
  hard: { interval: "2d" },
  good: { interval: "5d" },
  easy: { interval: "12d" },
};

describe("the top of a lesson", () => {
  it("one row of counts, and 0 is left out", () => {
    render(
      <LessonTop
        close="Close the lesson"
        onClose={vi.fn()}
        share={0.6}
        barText="6 of 10"
        counts={{ answered: 6, toRetry: 0, toGo: 4, unit: "exercise" }}
      />,
    );
    expect(screen.getByRole("status")).toHaveTextContent("6 answered");
    expect(screen.getByRole("status")).toHaveTextContent("4 exercises to go");
    expect(screen.queryByText("to retry")).not.toBeVisible();
    expect(screen.getByRole("progressbar")).toHaveAttribute("aria-valuetext", "6 of 10");
  });

  it("the row is said as one line, without the count that is 0", () => {
    const { rerender } = render(<Top answered={6} toRetry={1} toGo={4} />);
    const said = () => screen.getByRole("status").textContent;
    expect(said()).toBe("6 answered, 1 to retry, 4 exercises to go");
    rerender(<Top answered={6} toGo={4} />);
    expect(said()).toBe("6 answered, 4 exercises to go");
  });

  it("one card, a thousand cards", () => {
    const { rerender } = render(<Top toGo={1} unit="card" />);
    expect(screen.getByRole("status")).toHaveTextContent("1 card to go");
    rerender(<Top toGo={1400} unit="card" />);
    expect(screen.getByRole("status")).toHaveTextContent("1,400 cards to go");
  });

  it("while a sound plays the row changes for the eye and is said after it", () => {
    const { rerender } = render(<Top answered={1} toGo={2} />);
    rerender(<Top answered={2} toGo={1} quiet />);
    expect(screen.getByText("exercise to go")).toBeVisible();
    expect(screen.getByRole("status")).toHaveTextContent("1 answered, 2 exercises to go");
    rerender(<Top answered={2} toGo={1} />);
    expect(screen.getByRole("status")).toHaveTextContent("2 answered, 1 exercise to go");
  });

  it("with Movement off the bar and the numbers do not move", () => {
    const { container } = render(<Top answered={6} toGo={4} motion={false} />);
    expect(container.querySelectorAll('[data-motion="on"]')).toHaveLength(0);
    expect(container.querySelector(".k-lesson-bar")).toHaveAttribute("data-motion", "off");
  });

  it("× closes, and Undo works once there is an answer to take back", async () => {
    const onClose = vi.fn();
    const onUndo = vi.fn();
    const { rerender } = render(
      <Top onClose={onClose} undo={{ onUndo, ready: false, showKey: true }} />,
    );
    await press("Close the lesson");
    expect(onClose).toHaveBeenCalledOnce();
    const undo = screen.getByRole("button", { name: "Undo" });
    expect(undo).toHaveAttribute("aria-disabled", "true");
    expect(undo).toHaveAttribute("aria-keyshortcuts", "Z");
    await userEvent.click(undo);
    expect(onUndo).not.toHaveBeenCalled();
    rerender(<Top undo={{ onUndo, ready: true, showKey: false }} />);
    expect(undo).not.toHaveAttribute("aria-disabled");
    expect(undo).not.toHaveAttribute("aria-keyshortcuts");
    await userEvent.click(undo);
    expect(onUndo).toHaveBeenCalledOnce();
  });
});

describe("the frame", () => {
  it("Esc leaves, but closes an open sheet first", async () => {
    const leave = vi.fn();
    render(<FrameWithSheet onLeave={leave} />);
    await userEvent.keyboard("{Escape}");
    expect(leave).not.toHaveBeenCalled();
    await userEvent.keyboard("{Escape}");
    expect(leave).toHaveBeenCalledOnce();
  });

  it("an Esc that is held after closing a sheet does not leave", () => {
    const leave = vi.fn();
    render(
      <LessonFrame label="A lesson" top={null} onLeave={leave}>
        <p>The task</p>
      </LessonFrame>,
    );
    fireEvent.keyDown(document.body, { key: "Escape", repeat: true });
    expect(leave).not.toHaveBeenCalled();
  });

  it("the result sheet takes the place of the bottom bar", () => {
    const frame = (sheet: boolean) => (
      <LessonFrame
        label="A lesson"
        top={null}
        onLeave={vi.fn()}
        bottom={<PinnedBar>Check</PinnedBar>}
        sheet={
          sheet ? (
            <ResultSheet tone="right" title="Well done" actions="Continue" arrivedAt={0} />
          ) : undefined
        }
      >
        <p>The task</p>
      </LessonFrame>
    );
    const { rerender } = render(frame(false));
    expect(screen.getByRole("region", { name: "A lesson" })).toHaveTextContent("Check");
    rerender(frame(true));
    expect(screen.queryByText("Check")).toBeNull();
    expect(screen.getByText("Well done")).toBeVisible();
  });
});

describe("the result, said", () => {
  afterEach(() => vi.useRealTimers());
  const frame = (title?: string) => (
    <LessonFrame
      label="A lesson"
      top={null}
      onLeave={vi.fn()}
      sheet={title ? <ResultSheet tone="right" title={title} actions={null} arrivedAt={0} /> : null}
    >
      <p>The task</p>
    </LessonFrame>
  );
  const regions = () => document.querySelectorAll("[aria-live], [role=status], [role=alert]");

  it("one region that is there before the result says each result once", () => {
    vi.useFakeTimers();
    const { rerender } = render(frame());
    expect(regions()).toHaveLength(1);
    const region = regions()[0]!;
    expect(region).toHaveAttribute("aria-live", "polite");
    expect(region).toBeEmptyDOMElement();

    rerender(frame("Well done"));
    act(() => void vi.advanceTimersByTime(100));
    // The sheet's own title is no region, so the result is said once.
    expect(regions()).toHaveLength(1);
    expect(regions()[0]).toBe(region);
    expect(region).toHaveTextContent("Well done");
    // Later a screen reader that walks the page finds the title in the sheet only.
    act(() => void vi.advanceTimersByTime(1000));
    expect(region).toBeEmptyDOMElement();
    expect(screen.getAllByText("Well done")).toHaveLength(1);

    rerender(frame("5 right in a row"));
    act(() => void vi.advanceTimersByTime(100));
    expect(region).toHaveTextContent("5 right in a row");
  });

  it("a result that is gone before it was said is not said", () => {
    vi.useFakeTimers();
    const { rerender } = render(frame("Well done"));
    rerender(frame());
    act(() => void vi.advanceTimersByTime(2000));
    expect(regions()[0]).toBeEmptyDOMElement();
  });
});

describe("presses that belong to the last screen", () => {
  it("a press as the button arrives does nothing", async () => {
    const go = vi.fn();
    render(
      <ArmedButton arrivedAt={now()} wait={200} onClick={go}>
        Continue
      </ArmedButton>,
    );
    await userEvent.click(screen.getByRole("button"));
    expect(go).not.toHaveBeenCalled();
    advance(301);
    await userEvent.click(screen.getByRole("button"));
    expect(go).toHaveBeenCalledOnce();
  });

  it("a press on the result sheet as it rises does nothing, whatever button it holds", async () => {
    const go = vi.fn();
    render(
      <ResultSheet
        tone="wrong"
        title="Not quite."
        arrivedAt={now()}
        actions={
          <button type="button" onClick={go}>
            Continue
          </button>
        }
      />,
    );
    await press("Continue");
    expect(go).not.toHaveBeenCalled();
    advance(401);
    await press("Continue");
    expect(go).toHaveBeenCalledOnce();
  });

  it("a finger that scrolls the sheet leaves nothing behind: the next Enter counts", () => {
    const go = vi.fn();
    render(
      <ResultSheet
        tone="wrong"
        title="Not quite."
        arrivedAt={now()}
        actions={
          <button type="button" onClick={go}>
            Continue
          </button>
        }
      />,
    );
    const button = screen.getByRole("button");
    fireEvent.pointerDown(button);
    // The browser takes the finger for its scroll.
    fireEvent.pointerCancel(button);
    // Enter on a focused button is a click with no pointerdown.
    fireEvent.click(button);
    expect(go).toHaveBeenCalledOnce();
  });

  it("a result sheet leaves the focus on Continue", () => {
    const sheet = (title: string) => (
      <ResultSheet
        tone="right"
        title={title}
        arrivedAt={0}
        actions={<button type="button">Continue</button>}
      />
    );
    const { rerender } = render(sheet("Well done"));
    const button = screen.getByRole("button");
    act(() => button.focus());
    rerender(sheet("5 right in a row"));
    expect(button).toHaveFocus();
  });
});

describe("the four answers", () => {
  const buttons = () => screen.getAllByRole("button");

  it("each rate has its word, its interval and its key with a mouse", () => {
    render(<RateButtons rates={RATES} onRate={vi.fn()} keys arrivedAt={0} />);
    expect(buttons().map((b) => b.textContent)).toEqual([
      expect.stringContaining("Again"),
      expect.stringContaining("Hard"),
      expect.stringContaining("Good"),
      expect.stringContaining("Easy"),
    ]);
    ["1d", "2d", "5d", "12d"].forEach((t, i) => expect(buttons()[i]).toHaveTextContent(t));
    expect(buttons().map((b) => b.getAttribute("aria-keyshortcuts"))).toEqual(["1", "2", "3", "4"]);
    expect(screen.getByRole("button", { name: "Good 5d" })).toBeVisible();
    expect(screen.getByRole("group", { name: "How well did you know it?" })).toBeVisible();
  });

  it("without keys no key is named", () => {
    render(<RateButtons rates={RATES} onRate={vi.fn()} keys={false} arrivedAt={0} />);
    expect(buttons()[0]).not.toHaveAttribute("aria-keyshortcuts");
    expect(document.querySelector("kbd")).toBeNull();
  });

  it("gives its rate, and nothing in the first 300 ms", async () => {
    const onRate = vi.fn();
    render(<RateButtons rates={RATES} onRate={onRate} keys arrivedAt={now()} />);
    await press(/^Hard/);
    expect(onRate).not.toHaveBeenCalled();
    advance(301);
    await press(/^Hard/);
    expect(onRate).toHaveBeenCalledExactlyOnceWith("hard");
  });

  it("the answer that the card leans to is marked", () => {
    render(<RateButtons rates={RATES} onRate={vi.fn()} keys lean="good" arrivedAt={0} />);
    expect(buttons().map((b) => b.hasAttribute("data-lean"))).toEqual([false, false, true, false]);
  });
});

describe("Review's card on a computer", () => {
  it("the frame sets no place for it, and the phone's frame stays as it was", () => {
    const frame = (computer: boolean) => (
      <ComputerFrameContext value={computer}>
        <LessonFrame label="Review" top={null} place="center" parts held onLeave={() => {}}>
          <article data-swipe-card="xy">de fiets</article>
        </LessonFrame>
      </ComputerFrameContext>
    );
    const { rerender } = render(frame(true));
    const region = screen.getByRole("region", { name: "Review" });
    const middle = screen.getByText("de fiets").parentElement!;
    expect(region).toHaveAttribute("data-parts");
    expect(middle.style.marginTop).toBe("");
    rerender(frame(false));
    expect(region).not.toHaveAttribute("data-parts");
    expect(middle.style.marginTop).toBe("0px");
  });
});
