import { render } from "@testing-library/react";
import { StrictMode, useEffect, useState } from "react";
import { expect, it } from "vitest";
import { isFirstVisit, markVisited } from "./firstVisit.js";

function Probe({ seen }: { seen: (b: boolean) => void }) {
  const [first] = useState(() => isFirstVisit("probe"));
  useEffect(() => markVisited("probe"), []);
  seen(first);
  return null;
}

it("a StrictMode render reads the first visit as first, every time it renders", () => {
  const seen: boolean[] = [];
  const { unmount } = render(
    <StrictMode>
      <Probe seen={(b) => seen.push(b)} />
    </StrictMode>,
  );
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.every(Boolean)).toBe(true);
  unmount();
  seen.length = 0;
  render(
    <StrictMode>
      <Probe seen={(b) => seen.push(b)} />
    </StrictMode>,
  );
  expect(seen.some(Boolean)).toBe(false);
});

it("marking is per key and can be repeated", () => {
  expect(isFirstVisit("other")).toBe(true);
  markVisited("other");
  markVisited("other");
  expect(isFirstVisit("other")).toBe(false);
  expect(isFirstVisit("another")).toBe(true);
});
