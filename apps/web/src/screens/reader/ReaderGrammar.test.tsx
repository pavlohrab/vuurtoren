import { render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { grammarTopic, type GrammarTopic } from "@app/content";
import { FocusChip, GrammarTopics, MarkPop, type PickerTopic } from "./ReaderGrammar.js";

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
          hits: [{ topic: "separable-verbs", sent: 0, tokens: [0], note: "bel … op" }],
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
