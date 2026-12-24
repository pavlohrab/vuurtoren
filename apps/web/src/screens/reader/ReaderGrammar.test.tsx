import { readFileSync } from "node:fs";
import { join } from "node:path";
import { act, render, screen, within, cleanup } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { grammarTopic, type GrammarTopic } from "@app/content";
import { suggestTopics } from "./grammarMarks.js";
import {
  FocusChip,
  GrammarTopics,
  MarkPop,
  type PickerTopic,
  useLeaving,
} from "./ReaderGrammar.js";

vi.mock("@tanstack/react-router", () => ({
  Link: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <a href="#topic" className={className}>
      {children}
    </a>
  ),
}));

const topic = (id: string): GrammarTopic => grammarTopic(id)!;
const separable = topic("separable-verbs");
const entry = (t: GrammarTopic, count: number): PickerTopic => ({ topic: t, count });

function picker(props: Partial<React.ComponentProps<typeof GrammarTopics>> = {}) {
  const onChange = vi.fn();
  render(
    <GrammarTopics
      topics={[entry(separable, 2)]}
      suggested={[]}
      value={null}
      onChange={onChange}
      {...props}
    />,
  );
  return onChange;
}

function chip(props: Partial<React.ComponentProps<typeof FocusChip>> = {}) {
  const fns = { onStep: vi.fn(), onClear: vi.fn(), onChange: vi.fn() };
  render(<FocusChip topic={separable} count={2} current={1} canStep {...fns} {...props} />);
  return fns;
}

describe("a mark's note", () => {
  it("has the topic, level, note, rule, Show in the text and Open the topic", () => {
    const el = document.body.appendChild(document.createElement("button"));
    render(
      <MarkPop
        openMark={{ sent: 0, el }}
        openMarkData={{
          sent: 0,
          topic: separable,
          hits: [
            { topic: "separable-verbs", sent: 0, tokens: [0], start: 0, end: 3, note: "bel … op" },
          ],
        }}
        setOpenMark={vi.fn()}
        chooseFocus={vi.fn()}
      />,
    );
    const note = screen.getByRole("dialog", { name: `Grammar: ${separable.title}` });
    for (const text of [separable.title, separable.level, "bel … op"])
      expect(within(note).getByText(text)).toBeInTheDocument();
    expect(note.querySelector(".gmark-card-rule")).not.toBeEmptyDOMElement();
    expect(within(note).getByRole("button", { name: "Show in the text" })).toBeInTheDocument();
    expect(within(note).getByRole("link", { name: "Open the topic" })).toBeInTheDocument();
  });
});

describe("the picker", () => {
  it("Enter picks the first match, and a search shows Matching", async () => {
    const onChange = picker();
    await userEvent.type(screen.getByRole("searchbox"), "separ");
    expect(screen.getByText("Matching")).toBeInTheDocument();
    await userEvent.keyboard("{Enter}");
    expect(onChange).toHaveBeenCalledWith(separable);
  });

  it("says when the server is away, nothing matches or nothing is found", async () => {
    picker({ topics: [], unavailable: true });
    expect(screen.getByText(/can’t reach it right now/)).toBeInTheDocument();
    picker({ topics: [] });
    expect(screen.getByText("No grammar found in this text yet.")).toBeInTheDocument();
    await userEvent.type(screen.getAllByRole("searchbox")[1]!, "zzz");
    expect(screen.getByText("No topic in this text matches.")).toBeInTheDocument();
  });

  it("offers Stop showing grammar while a topic shows", async () => {
    const onChange = picker({ value: separable });
    await userEvent.click(screen.getByRole("button", { name: "Stop showing grammar" }));
    expect(onChange).toHaveBeenCalledWith(null);
  });
});

describe("the chip", () => {
  it("has the topic as a button, ‹ › and ×", async () => {
    const fns = chip();
    await userEvent.click(screen.getByRole("button", { name: /Separable verbs. Change/ }));
    await userEvent.click(screen.getByRole("button", { name: "Previous one" }));
    await userEvent.click(screen.getByRole("button", { name: "Next one" }));
    await userEvent.click(screen.getByRole("button", { name: "Stop showing grammar (Esc)" }));
    expect(fns.onChange).toHaveBeenCalled();
    expect(fns.onStep.mock.calls).toEqual([[-1], [1]]);
    expect(fns.onClear).toHaveBeenCalled();
  });
});

describe("Show grammar in the new look", () => {
  it("frequent topics are last in Suggested", () => {
    // The present tense is a frequent topic at A1: it would score above an A2 topic.
    const topics = [entry(topic("present-tense"), 3), entry(separable, 2)];
    picker({ topics, suggested: suggestTopics(topics, { level: "A1" }) });
    const [first, second] = screen.getAllByRole("option");
    expect(first).toHaveTextContent(separable.title);
    expect(first).not.toHaveAttribute("data-freq");
    expect(second).toHaveAttribute("data-freq");
    expect(within(first!).getByText(separable.level).tagName).toBe("B");
    expect(first).toHaveTextContent(`${separable.level} 2`);
  });

  it("none has no arrows", () => {
    chip({ count: 0, current: null, canStep: false });
    const group = screen.getByRole("group", { name: "Show grammar" });
    expect(within(group).getByText("none")).toBeInTheDocument();
    expect(within(group).getAllByRole("button")).toHaveLength(2);
  });

  it("every target of the chip is 44 px", () => {
    // jsdom lays nothing out: the sizes are read from the stylesheet.
    const css = readFileSync(join(__dirname, "styles/grammar.css"), "utf8");
    const rule = (selector: string) => css.split(`\n${selector} {`)[1]?.split("}")[0] ?? "";
    expect(rule(".gfocus-btn")).toContain("width: 44px");
    expect(rule(".gfocus-btn")).toContain("height: 44px");
    expect(rule(".gfocus-topic")).toContain("min-height: 44px");
  });

  it("the look is set on the chip, the picker and the note", () => {
    chip();
    picker();
    expect(screen.getByRole("group", { name: "Show grammar" })).toHaveAttribute("data-look", "0.5");
    expect(screen.getByRole("searchbox").closest("[data-look='0.5']")).not.toBeNull();
  });
});

describe("the chip once it is closed (F21)", () => {
  function Host({ open }: { open: boolean }) {
    const { shown, gone } = useLeaving(open ? { topic: separable } : null);
    return shown ? <p data-gone={gone}>{shown.topic.title}</p> : null;
  }

  it("stays 150 ms to fade out, and goes at once with reduced motion", () => {
    vi.useFakeTimers();
    const { rerender, unmount } = render(<Host open />);
    rerender(<Host open={false} />);
    expect(screen.getByText(separable.title)).toHaveAttribute("data-gone", "true");
    act(() => vi.advanceTimersByTime(150));
    expect(screen.queryByText(separable.title)).toBeNull();
    unmount();
    vi.stubGlobal("matchMedia", () => ({ matches: true }));
    const again = render(<Host open />);
    again.rerender(<Host open={false} />);
    expect(screen.queryByText(separable.title)).toBeNull();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
});

describe("the chip and a place at the foot", () => {
  it("goes above a line it would cover, and stays put otherwise", () => {
    const box = (top: number, bottom: number) => ({ top, bottom }) as DOMRect;
    let line = box(100, 120);
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      return this.classList.contains("gfocus") ? box(700, 746) : line;
    });
    const page = document.body.appendChild(document.createElement("div"));
    page.innerHTML = '<div class="k-reader"><span class="k-tok--spot-current">op</span></div>';
    chip();
    const bar = screen.getByRole("group", { name: "Show grammar" });
    expect(bar.style.translate).toBe("");
    // The line ‹ › led to is at the foot: the bar stands 8 px above it.
    line = box(720, 740);
    act(() => void document.dispatchEvent(new Event("scroll")));
    expect(bar.style.translate).toBe("0px -34px");
    rect.mockRestore();
    page.remove();
  });

  it("goes above the button to practice on the page of a book, and above a line over it", () => {
    const box = (top: number, bottom: number, left = 0) =>
      ({ top, bottom, left, right: left + 300 }) as DOMRect;
    let button = box(690, 734, 1000);
    let line = box(100, 120);
    const rect = vi.spyOn(Element.prototype, "getBoundingClientRect").mockImplementation(function (
      this: Element,
    ) {
      if (this.classList.contains("gfocus")) return box(700, 746);
      return this.classList.contains("k-btn") ? button : line;
    });
    const page = document.body.appendChild(document.createElement("div"));
    page.innerHTML = `<div class="k-reader"><span class="k-tok--spot-current">op</span></div>
      <div class="book-flow"><section class="page-end"><a class="k-btn">Practice</a></section></div>`;
    chip({ current: null });
    const bar = screen.getByRole("group", { name: "Show grammar" });
    // On a page further on, to the right of the screen, it is in nobody's way.
    expect(bar.style.translate).toBe("");
    button = box(690, 734);
    act(() => void document.dispatchEvent(new Event("transitionend")));
    expect(bar.style.translate).toBe("0px -64px");
    cleanup();
    chip();
    line = box(650, 670);
    act(() => void document.dispatchEvent(new Event("scroll")));
    expect(screen.getByRole("group", { name: "Show grammar" }).style.translate).toBe("0px -104px");
    rect.mockRestore();
    page.remove();
  });
});
