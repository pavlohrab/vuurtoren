/// <reference types="node" />
import { readFileSync } from "node:fs";
import type { GoalTimes } from "@app/core";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { type Goal, Goals, goalTime } from "./Goals.js";

const words: Goal = { key: "words", name: "Words for A2", have: 1202, need: 1600, unit: "" };
const grammar: Goal = { key: "Grammar", name: "Grammar", have: 9, need: 17, unit: " topics" };
const reading: Goal = { key: "Reading", name: "Reading", have: 0, need: 5000, unit: " words" };
const link = (g: Goal) => <a href={`/${g.key}`} />;
const times: GoalTimes = { level: null, words: [2, 4], grammar: [1, 1], reading: [0, 0] };

const links = () => screen.getAllByRole("link");
const bar = (a: HTMLElement) => a.querySelector<HTMLElement>(".k-goal-bar > i")!;

describe("Goals", () => {
  it("each goal is a link named by its numbers, in the order given", () => {
    render(<Goals goals={[words, grammar, reading]} link={link} />);
    expect(links().map((a) => a.getAttribute("href"))).toEqual(["/words", "/Grammar", "/Reading"]);
    expect(links()[0]).toHaveAccessibleName("Words for A2 1,202 of 1,600");
    expect(links()[1]).toHaveAccessibleName("Grammar 9 of 17 topics");
    expect(links()[2]).toHaveAccessibleName("Reading 0 of 5,000 words");
    expect(screen.getByRole("list").children).toHaveLength(3);
  });

  it("the bar is the part that is there: none at zero, never more than full", () => {
    render(<Goals goals={[words, reading, { ...grammar, have: 20 }]} link={link} />);
    expect(links().map((a) => bar(a).style.width)).toEqual(["75.125%", "0%", "100%"]);
    expect(document.querySelector(".k-goal-bar")).toHaveAttribute("aria-hidden", "true");
  });

  it("waiting: bars in the places of the goals, no links, and nothing is read", () => {
    const { rerender } = render(<Goals waiting link={link} />);
    const box = document.querySelector(".k-goals")!;
    expect(box).toHaveAttribute("aria-busy", "true");
    expect(box.querySelectorAll("li > .k-goal > .k-goal-bar")).toHaveLength(3);
    expect(box.querySelector(".k-goal-note")).toBeNull();
    expect(screen.queryByRole("link")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
    rerender(<Goals waiting="note" link={link} />);
    expect(box.querySelectorAll(".k-goal-note")).toHaveLength(3);
    rerender(<Goals goals={[words]} link={link} />);
    expect(document.querySelector(".k-goals")).not.toHaveAttribute("aria-busy");
  });

  it("without a link each bar is a meter that says its numbers once", () => {
    render(<Goals as="stack" goals={[words, { ...grammar, have: 20 }]} fill={["Grammar"]} />);
    expect(screen.queryByRole("link")).toBeNull();
    const meter = screen.getByRole("meter", { name: "Words for A2" });
    expect(meter).toHaveAttribute("aria-valuetext", "1,202 of 1,600");
    expect(meter).toHaveAttribute("aria-valuemax", "1600");
    expect(screen.getByRole("meter", { name: "Grammar" })).toHaveAttribute("aria-valuenow", "17");
    expect(screen.getByRole("meter", { name: "Grammar" })).toHaveAttribute("data-fill");
    for (const line of document.querySelectorAll(".k-goal-head"))
      expect(line).toHaveAttribute("aria-hidden", "true");
  });

  it("two goals with words in Anki", () => {
    render(<Goals goals={[grammar, reading]} link={link} />);
    expect(links()).toHaveLength(2);
  });

  it("a goal that is done has a tick; a goal that asks nothing has none", () => {
    render(
      <Goals goals={[{ ...words, have: 1600 }, grammar, { ...reading, need: 0 }]} link={link} />,
    );
    expect(links().map((a) => a.querySelector(".k-goal-tick") !== null)).toEqual([
      true,
      false,
      false,
    ]);
  });

  it("long numbers have their digit groups", () => {
    render(<Goals goals={[{ ...reading, have: 123456, need: 1500000 }]} link={link} />);
    expect(links()[0]).toHaveAccessibleName("Reading 123,456 of 1,500,000 words");
  });

  it("says the words that were started, and the time when it is asked for", () => {
    const { rerender } = render(
      <Goals goals={[{ ...words, started: 12 }, grammar, reading]} link={link} />,
    );
    expect(links()[0]).toHaveAccessibleName("Words for A2 1,202 of 1,600 12 started");
    expect(screen.queryByText(/about/)).not.toBeInTheDocument();
    rerender(
      <Goals
        as="stack"
        goals={[{ ...words, started: 12 }, grammar, reading]}
        times={times}
        link={link}
      />,
    );
    expect(within(links()[0]!).getByText("12 started, about 2 to 4 months")).toBeInTheDocument();
    expect(links()[1]).toHaveAccessibleName("Grammar 9 of 17 topics about 1 month");
    expect(links()[2]).toHaveAccessibleName("Reading 0 of 5,000 words");
  });

  it("is a row unless it is stacked", () => {
    const { container, rerender } = render(<Goals goals={[grammar]} link={link} />);
    expect(container.firstChild).toHaveAttribute("data-as", "row");
    rerender(<Goals as="stack" goals={[grammar]} link={link} />);
    expect(container.firstChild).toHaveAttribute("data-as", "stack");
  });

  it("marks the bars that fill once", () => {
    render(<Goals goals={[words, grammar]} fill={["words"]} link={link} />);
    expect(links().map((a) => a.querySelector("[data-fill]") !== null)).toEqual([true, false]);
  });

  it("a time for a goal that is done, or none, is not said", () => {
    expect(goalTime(times, "Reading")).toBeNull();
    expect(goalTime(null, "words")).toBeNull();
    expect(goalTime({ ...times, words: null }, "words")).toBeNull();
    expect(goalTime(times, "words")).toBe("about 2 to 4 months");
  });

  it("goes to one column by its own width, so large text does too", () => {
    const css = readFileSync("src/goals.css", "utf8");
    expect(css).toMatch(/container:\s*k-goals \/ inline-size/);
    expect(css).toMatch(/@container k-goals \(width < \d+em\)/);
    expect(readFileSync("src/styles.css", "utf8")).toMatch(/@import "\.\/goals\.css";/);
  });
});
