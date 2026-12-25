import type { StopGoals } from "@app/core";
import { Goals } from "@app/ui";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { goalsOf } from "./routeGoals.js";

const stop = {
  stop: "A2",
  words: { have: 1202, need: 1600, started: 30, parts: [] },
  grammar: { have: 9, need: 17 },
  reading: { have: 2350, need: 5000 },
  done: false,
} as unknown as StopGoals;

const countGoals = (goals: StopGoals) => {
  const view = render(<Goals goals={goalsOf(goals)} link={(g) => <a href={`#${g.key}`} />} />);
  const said = screen.getAllByRole("link").map((a) => a.textContent);
  view.unmount();
  return said.length;
};

describe("the goals of the route in Goals", () => {
  it("has the numbers that Progress has", () => {
    render(<Goals goals={goalsOf(stop)} link={(g) => <a href={`#${g.key}`} />} />);
    const links = screen.getAllByRole("link");
    expect(links[0]).toHaveAccessibleName("Words for A2 1,202 of 1,600 30 started");
    expect(links[1]).toHaveAccessibleName("Grammar 9 of 17 topics");
    expect(links[2]).toHaveAccessibleName("Reading 2,350 of 5,000 words");
  });

  it("has two goals with words in Anki", () => {
    expect(countGoals({ ...stop, words: null })).toBe(2);
  });
});
