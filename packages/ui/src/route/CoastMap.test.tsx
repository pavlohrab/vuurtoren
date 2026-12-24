import { readFileSync } from "node:fs";
import { join } from "node:path";
import { render } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { mockMatchMedia } from "../test-fixtures.js";
import { CoastMap, type MapStop } from "./CoastMap.js";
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

it("loads the italic under a family of its own, so nothing outside the map changes", () => {
  const css = readFileSync(join(import.meta.dirname, "coastMap.css"), "utf8");
  expect(css).not.toMatch(/@import[^;]*italic/);
  const [face] = css.match(/@font-face \{[^}]*\}/)!;
  expect(face).toContain('font-family: "Literata Map"');
  expect(face).toContain("literata-latin-wght-italic.woff2");
});
