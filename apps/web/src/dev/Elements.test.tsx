import {
  createMemoryHistory,
  createRootRoute,
  createRouter,
  Link,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { expect, it } from "vitest";
import { RowLink, Slip, ToastProvider } from "@app/ui";
import { Elements } from "./Elements.js";
import { elementsEnabled } from "./elementsEnabled.js";

const HEADINGS = [
  "Springs",
  "Sort card",
  "Review card",
  "Menu sheet",
  "Drag sheet",
  "Menu",
  "Switch, Checkbox and Radio",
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
  "Dialog",
  "Notices",
  "Word card footer",
  "Word card",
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
it("has the delete dialog, in the 0.5.0 look", () => {
  draw();
  fireEvent.click(screen.getByRole("button", { name: "Open the delete dialog" }));
  const dialog = screen.getByRole("alertdialog", { name: "Delete this text" });
  expect(dialog).toHaveAttribute("data-look", "0.5");
  expect(screen.getByRole("button", { name: "Cancel" })).toHaveFocus();
});
it("has the three notices", () => {
  draw();
  for (const part of [".error-notice", ".k-empty", ".k-notice"])
    expect(document.querySelector(part)).not.toBeNull();
});
it("has a field with an icon, a disabled select, and a play button playing and without a voice", () => {
  draw();
  expect(document.querySelector("svg + input.k-input")).not.toBeNull();
  expect(screen.getByRole("combobox", { name: "Disabled" })).toBeDisabled();
  expect(screen.getByRole("button", { name: "Playing" })).toHaveAttribute("data-playing");
  expect(screen.getByRole("button", { name: "No recording" })).toHaveClass("play-btn--none");
});
it.each([
  ["left", -60, 0, "Again", "var(--danger)"],
  ["down", 0, 60, "Hard", "#b7791f"],
  ["right", 60, 0, "Good", "var(--success)"],
  ["up", 0, -60, "Easy", "#2f6fa8"],
])("the Review card leans %s in the color of its answer, and rests on --tower", (...row) => {
  const [, dx, dy, label, color] = row;
  draw();
  const card = document.querySelector<HTMLElement>('[data-swipe-card="xy"]')!;
  const edge = () => card.style.getPropertyValue("--edge");
  const send = (kind: "pointerDown" | "pointerMove" | "pointerCancel", x: number, y: number) =>
    fireEvent[kind](card, {
      pointerId: 1,
      pointerType: "touch",
      isPrimary: true,
      buttons: 1,
      clientX: 200 + x,
      clientY: 300 + y,
    });
  expect(edge()).toBe("var(--tower)");
  send("pointerDown", 0, 0);
  send("pointerMove", dx, dy);
  expect(edge()).toBe(color);
  expect(card).toHaveTextContent(label);
  expect(screen.getByRole("button", { name: label }).style.color).toBe("var(--rate)");
  expect(screen.getByRole("button", { name: label }).style.getPropertyValue("--rate")).toBe(color);
  // It leans no more once it is back under 45 px.
  send("pointerMove", dx / 3, dy / 3);
  expect(edge()).toBe("var(--tower)");
  expect(card.style.border).toContain("var(--edge)");
});

it("a slip and a row take the router's own Link: a click goes there, a click for a new tab does not", async () => {
  const history = createMemoryHistory({ initialEntries: ["/start"] });
  const routeTree = createRootRoute({
    notFoundComponent: () => (
      <>
        <Slip title="More new words" link={<Link to="/practice" search={{ start: "1" }} />} />
        <RowLink label="Exam" link={<Link to="/exam" />} />
      </>
    ),
  });
  render(<RouterProvider router={createRouter({ routeTree, history }) as never} />);
  const slip = await screen.findByRole("link", { name: "More new words" });
  expect(slip).toHaveAttribute("href", expect.stringMatching(/^\/practice\?start=/));
  fireEvent.click(slip, { ctrlKey: true });
  fireEvent.click(slip, { button: 1 });
  expect(history.location.pathname).toBe("/start");
  fireEvent.click(slip);
  await waitFor(() => expect(history.location.pathname).toBe("/practice"));
  fireEvent.click(screen.getByRole("link", { name: "Exam" }));
  await waitFor(() => expect(history.location.pathname).toBe("/exam"));
});
