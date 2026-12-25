import { readFileSync } from "node:fs";
import { afterEach, expect, it } from "vitest";
import { markApp } from "./markApp.js";

afterEach(() => {
  delete document.documentElement.dataset.app;
});

it("the page of the Android app says so, for the styles", () => {
  markApp("android");
  expect(document.documentElement.dataset.app).toBe("android");
});

it.each(["browser", "desktop"] as const)("the page of a %s has no mark", (kind) => {
  markApp(kind);
  expect(document.documentElement.dataset.app).toBeUndefined();
});

it("the page is marked before the first screen is drawn", () => {
  const main = readFileSync("src/main.tsx", "utf8");
  const marked = main.indexOf("markApp(currentDevice().kind)");
  expect(marked).toBeGreaterThan(-1);
  expect(marked).toBeLessThan(main.indexOf("createRoot(root)"));
});
