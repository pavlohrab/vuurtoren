import { afterEach, expect, it, vi } from "vitest";
import { createMockServices } from "./mock.js";

afterEach(() => void vi.useRealTimers());

it("the demo's texts have one order, also when all are made in the same millisecond", async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: Date.UTC(2026, 11, 24, 12) });
  const titles = (await createMockServices({ latencyMs: 0, demoLibrary: true }).listTexts()).map(
    (t) => t.title,
  );
  const at = (title: string) => titles.indexOf(title);
  expect(at("De verloren fiets")).toBeGreaterThanOrEqual(0);
  // The newest first, as on a slower computer.
  expect(at("De verloren fiets")).toBeLessThan(at("Unit 3: Wonen"));
});
