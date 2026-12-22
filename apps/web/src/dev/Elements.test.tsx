import { fireEvent, render, screen } from "@testing-library/react";
import { expect, it } from "vitest";
import { ToastProvider } from "@app/ui";
import { Elements } from "./Elements.js";
import { elementsEnabled } from "./elementsEnabled.js";

const HEADINGS = [
  "Springs",
  "Sort card",
  "Review card",
  "Menu sheet",
  "Drag sheet",
  "Menu",
  "Switch and Checkbox",
  "Page head",
  "Count",
  "Buttons",
  "Fields",
  "Select",
  "Chips",
  "Tabs",
  "Rows",
  "Toast",
  "Links",
  "Slider",
];
const draw = () =>
  render(
    <ToastProvider>
      <Elements />
    </ToastProvider>,
  );

it("only the dev server and VITE_ELEMENTS=1 have the gallery", () => {
  expect(elementsEnabled({ DEV: true })).toBe(true);
  expect(elementsEnabled({ DEV: false, VITE_ELEMENTS: "1" })).toBe(true);
  expect(elementsEnabled({ DEV: false })).toBe(false);
  expect(elementsEnabled({ DEV: false, VITE_ELEMENTS: "0" })).toBe(false);
});
it("shows every shared part, and no page head takes focus", () => {
  draw();
  for (const h of HEADINGS) expect(screen.getByRole("heading", { name: h })).toBeInTheDocument();
  expect(document.activeElement).toBe(document.body);
  expect(document.querySelector('[data-gallery="elements"]')).toHaveAttribute("data-look", "0.5");
});
it.each(["Open the menu sheet", "Open the card sheet"])(
  "what '%s' opens has the 0.5.0 look too",
  (name) => {
    draw();
    fireEvent.click(screen.getByRole("button", { name }));
    expect(screen.getByRole("dialog").querySelector('[data-look="0.5"]')).not.toBeNull();
  },
);
it("has a disabled row with its reason, and a play button in each of its two colors", () => {
  draw();
  const row = screen.getByRole("button", { name: /Talk about a text/ });
  expect(row).toHaveAttribute("aria-disabled", "true");
  expect(row).toHaveTextContent("Talking needs a connection.");
  expect(screen.getByRole("button", { name: "Play in a lesson" }).style.color).toBe(
    "var(--accent)",
  );
  expect(screen.getByRole("button", { name: "Play on the word card" }).style.color).toBe(
    "var(--ink)",
  );
});
