import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockMatchMedia } from "../test-fixtures.js";
import { CoastMap, type MapStop } from "./CoastMap.js";
import { groundSizes, groundView, youAt } from "./groundLabels.js";
import { RouteStrip, type StopLook } from "./RouteStrip.js";

const NAMES = ["Westkapelle", "Scheveningen", "Egmond aan Zee", "Terschelling"];
const LEVELS = ["A1", "A2", "B1", "B2"] as const;
const stops = (...looks: StopLook[]): MapStop[] =>
  LEVELS.map((stop, i) => ({ stop, name: NAMES[i]!, look: looks[i]! }));
const all = (c: HTMLElement, sel: string) => [...c.querySelectorAll(sel)];

afterEach(() => vi.unstubAllGlobals());

it("four lighthouses with their looks", () => {
  const { container } = render(
    <CoastMap stops={stops("lit", "next", "later", "later")} at={0.5} />,
  );
  expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
  expect(all(container, ".cm-tower").map((t) => t.getAttribute("data-look"))).toEqual([
    "lit",
    "next",
    "later",
    "later",
  ]);
  expect(all(container, ".cm-tower .co-fire")).toHaveLength(1);
  expect(all(container, ".cm-tower .co-lh--faint")).toHaveLength(2);
  expect(all(container, ".cm-beam")).toHaveLength(2);
  expect(all(container, ".cm-tag").map((t) => t.textContent)).toEqual(
    LEVELS.map((l, i) => l + NAMES[i]),
  );
  expect(all(container, ".cm-water").map((t) => [t.textContent, t.getAttribute("lang")])).toEqual([
    ["Noordzee", "nl"],
    ["Waddenzee", "nl"],
    ["IJsselmeer", "nl"],
  ]);
  expect(container.querySelector(".cm-you")).not.toBeNull();
});

it("no place of yours at the end", () => {
  const { container } = render(<CoastMap stops={stops("lit", "lit", "lit", "lit")} at={1} end />);
  expect(container.querySelector(".cm-you, .cm-you-ring")).toBeNull();
  // 12 px more sea above, for B2's beam.
  expect(container.querySelector("svg")!.getAttribute("viewBox")).toMatch(/^0 -12 380 /);
});

it("the strip on Today is the same as before", () => {
  const looks = ["past", "next", "later", "lit"] as const;
  const { container } = render(
    <RouteStrip stops={LEVELS.map((stop, i) => ({ stop, look: looks[i]! }))} at={0.5} />,
  );
  const before = readFileSync(join(import.meta.dirname, "RouteStrip.before.txt"), "utf8");
  expect(container.innerHTML).toBe(before);
});

describe("lighting", () => {
  const map = (props: { movement?: boolean } = {}) =>
    render(
      <CoastMap stops={stops("lit", "lit", "next", "later")} at={0} lighting="A2" {...props} />,
    ).container;

  it("lights that one lighthouse in motion", () => {
    mockMatchMedia({});
    const lit = all(map(), "[data-lighting]");
    expect(lit).toHaveLength(1);
    expect(lit[0]!.querySelector(".co-glass")).not.toBeNull();
    expect(lit[0]!.querySelectorAll(".cm-beam")).toHaveLength(2);
  });

  it("is just lit with Movement off", () => {
    mockMatchMedia({});
    expect(map({ movement: false }).querySelector("[data-lighting]")).toBeNull();
  });

  it("is just lit under reduced motion", () => {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": true });
    expect(map().querySelector("[data-lighting]")).toBeNull();
  });
});

describe("the ground of a page", () => {
  it("has the names, the mark and no box", () => {
    const { container } = render(
      <CoastMap ground stops={stops("lit", "next", "later", "later")} at={0.5} />,
    );
    expect(container.querySelector(".cm-box")).toBeNull();
    expect(container.querySelector("svg")!.getAttribute("aria-hidden")).toBe("true");
    expect(all(container, ".cm-tag").map((t) => t.textContent)).toEqual(
      LEVELS.map((l, i) => l + NAMES[i]),
    );
    expect(all(container, ".cm-water")).toHaveLength(3);
    expect(container.querySelector(".cm-you-tag")!.textContent).toBe("You");
    expect(screen.queryAllByRole("button")).toHaveLength(0);
    expect(all(container, ".cm-beam")).toHaveLength(0);
  });

  it("has no mark at the end, and beams where they are asked for", () => {
    const { container } = render(
      <CoastMap ground beams end stops={stops("lit", "lit", "lit", "lit")} at={1} />,
    );
    expect(container.querySelector(".cm-you, .cm-you-ring, .cm-you-tag")).toBeNull();
    expect(all(container, ".cm-beam")).toHaveLength(8);
  });

  it("each lighthouse is a button, in the order of the route", () => {
    const onStop = vi.fn();
    render(
      <CoastMap
        ground
        stops={stops("lit", "next", "later", "later")}
        at={0.5}
        open="A2"
        onStop={onStop}
      />,
    );
    const buttons = screen.getAllByRole("button");
    expect(buttons.map((b) => b.getAttribute("aria-label"))).toEqual(
      LEVELS.map((l, i) => `${l} ${NAMES[i]}`),
    );
    // The open stop is the current one. A button does not say "expanded": a press never closes.
    expect(buttons.map((b) => b.getAttribute("aria-current"))).toEqual([null, "true", null, null]);
    expect(buttons.filter((b) => b.hasAttribute("aria-expanded"))).toEqual([]);
    fireEvent.click(buttons[2]!);
    expect(onStop).toHaveBeenCalledExactlyOnceWith("B1");
  });

  it("the land reaches the right edge of any box, and a wide one gets more sea", () => {
    for (const [w, h] of [
      [360, 300],
      [521, 438],
      [640, 538],
      [664, 848],
      [1600, 500],
    ] as const) {
      const v = groundView(w, h);
      expect(v.x + v.width).toBeLessThanOrEqual(378.3);
      expect(v.x).toBeLessThanOrEqual(-83);
      expect(v.width * v.scale).toBeCloseTo(w);
    }
  });

  it("names have 12 px at least", () => {
    for (let w = 370; w < 1600; w += 50) {
      const { scale } = groundView(w, w * 0.84);
      for (const size of Object.values(groundSizes(scale)))
        expect(size * scale).toBeGreaterThanOrEqual(11.999);
    }
  });

  it("You goes to the other side where a name or a lighthouse is in the way", () => {
    const sizes = groundSizes(1.13);
    expect(youAt({ x: 68, y: 258 }, NAMES, sizes)!.x).toBeGreaterThan(68);
    // West of the lighthouse of Westkapelle.
    expect(youAt({ x: 10, y: 298 }, NAMES, sizes)!.x).toBeLessThan(10);
  });
});

it("with glide the mark travels, and is there at once with reduced motion", async () => {
  const at = (c: HTMLElement) => c.querySelector(".cm-you")!.getAttribute("cx");
  for (const still of [false, true]) {
    mockMatchMedia({ "(prefers-reduced-motion: reduce)": still });
    const from = stops("next", "later", "later", "later");
    const to = stops("past", "past", "next", "later");
    const goal = at(render(<CoastMap ground stops={to} at={0} />).container);
    const { container, rerender } = render(<CoastMap ground glide stops={from} at={0} />);
    const start = at(container);
    rerender(<CoastMap ground glide stops={to} at={0} />);
    await vi.waitFor(() => expect(at(container)).not.toBe(start));
    if (still) {
      expect(at(container)).toBe(goal);
      expect(container.querySelector(".cm-you-tag")).not.toBeNull();
    } else expect(container.querySelector(".cm-you-tag")).toBeNull();
    await vi.waitFor(() => expect(at(container)).toBe(goal), { timeout: 3000 });
    // Its name comes with the drawing after the last step.
    await vi.waitFor(() => expect(container.querySelector(".cm-you-tag")).not.toBeNull());
  }
});
