import { fireEvent, render, screen } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { StepSlider } from "./StepSlider.js";
import { cssRules } from "./test-fixtures.js";

const STEPS = [5, 10, 15, 20, 30, 45];
function draw(value = 20) {
  const on = vi.fn();
  render(
    <StepSlider
      aria-label="Minutes a day, at most"
      steps={STEPS}
      value={value}
      onValueChange={on}
      valueText={(m) => `${m} minutes`}
    />,
  );
  return { on, slider: screen.getByRole("slider", { name: "Minutes a day, at most" }) };
}

it("is a real range input that says its value in words", () => {
  const { slider } = draw();
  expect(slider).toHaveAttribute("type", "range");
  expect(slider).toHaveAttribute("max", "5");
  expect(slider).toHaveValue("3");
  expect(slider).toHaveAttribute("aria-valuetext", "20 minutes");
  expect(slider).toHaveStyle({ "--p": "0.6" });
});
it("a move gives the step's value, not its place", () => {
  const { on, slider } = draw();
  fireEvent.change(slider, { target: { value: "5" } });
  expect(on).toHaveBeenCalledExactlyOnceWith(45);
});
it("a tap on a number picks it, and the chosen one calls nothing", () => {
  const { on } = draw();
  fireEvent.click(screen.getByText("20"));
  expect(on).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("5"));
  expect(on).toHaveBeenCalledExactlyOnceWith(5);
});
it("marks only the chosen number, and the numbers are hidden from a screen reader", () => {
  draw(45);
  expect(document.querySelectorAll("[data-on]")).toHaveLength(1);
  expect(screen.getByText("45")).toHaveAttribute("data-on");
  expect(document.querySelector(".k-steps-labels")).toHaveAttribute("aria-hidden", "true");
});
it("has the mock's sizes, and system colors in forced colors", () => {
  expect(readFileSync("src/styles.css", "utf8")).toMatch(/@import "\.\/stepSlider\.css";/);
  const rules = cssRules(readFileSync("src/stepSlider.css", "utf8"));
  const body = (selector: string, forced = false) =>
    rules
      .filter((r) => r.selector === selector && r.at.length === (forced ? 1 : 0))
      .map((r) => r.body)
      .join(" ");
  expect(body(".k-steps-input")).toContain("height: 44px");
  for (const thumb of ["::-webkit-slider-thumb", "::-moz-range-thumb"])
    expect(body(`.k-steps-input${thumb}`)).toMatch(/width: 28px; height: 28px;/);
  // The ring is on the knob: round the whole input it strikes through the numbers.
  expect(body(".k-steps-input:focus-visible")).toContain("outline: none");
  for (const thumb of ["::-webkit-slider-thumb", "::-moz-range-thumb"])
    expect(body(`.k-steps-input:focus-visible${thumb}`)).toMatch(
      /outline: 2px solid var\(--steps-fill\); outline-offset: 2px;/,
    );
  expect(body(".k-steps-input", true)).toMatch(
    /--steps-fill: Highlight;.*forced-color-adjust: none/,
  );
});
