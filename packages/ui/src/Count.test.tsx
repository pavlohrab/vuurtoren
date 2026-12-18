import { render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Count } from "./Count.js";
import { mockMatchMedia } from "./test-fixtures.js";

const seen = vi.hoisted(() => [] as Record<string, unknown>[]);
vi.mock("@number-flow/react", () => ({
  default: (p: Record<string, unknown>) => (seen.push(p), (<span>{String(p.value)}</span>)),
}));
afterEach(() => vi.unstubAllGlobals());

it("rolls with the app's timing and goes up for counts that only rise", () => {
  render(<Count value={3} trend={1} />);
  expect(seen.at(-1)).toMatchObject({
    value: 3,
    trend: 1,
    animated: true,
    "aria-hidden": true,
    respectMotionPreference: true,
    locales: "en",
    transformTiming: { duration: 300, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    spinTiming: { duration: 300, easing: "cubic-bezier(0.23, 1, 0.32, 1)" },
    opacityTiming: { duration: 150, easing: "ease-out" },
  });
});

it("does not animate under reduced motion or when the caller turns it off", () => {
  mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
  render(<Count value={3} />);
  expect(seen.at(-1)).toMatchObject({ animated: false });
  vi.unstubAllGlobals();
  render(<Count value={4} animated={false} />);
  expect(seen.at(-1)).toMatchObject({ animated: false });
});

it("screen readers and tests read the number once, formatted", () => {
  const { container } = render(<Count value={1234} className="x" />);
  const root = container.querySelector(".k-count")!;
  expect(root).toHaveClass("x");
  expect(root).toHaveAttribute("data-motion", "on");
  expect(root.querySelector(".k-sr")).toHaveTextContent("1,234");
  expect(screen.getByText("1,234")).toBeInTheDocument();
});

it("a suffix is read with the number, as one text", () => {
  render(<Count value={2} suffix=" of 5" />);
  expect(screen.getByText("2 of 5")).toHaveClass("k-sr");
  expect(seen.at(-1)).toMatchObject({ value: 2, suffix: " of 5" });
});
