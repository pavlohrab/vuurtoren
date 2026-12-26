/** Every page whose data cannot be read says so in its sheet, on a computer. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import type { AppServices } from "../services/types.js";
import { layout } from "../shell/testLayout.js";

beforeAll(() => import("./courses/routes.js"));
beforeEach(() => layout("computer"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  vi.unstubAllGlobals();
});

const fail = () => Promise.reject(new Error("no"));

function open(path: string, patch: Partial<AppServices>) {
  const services: AppServices = { ...createMockServices({ latencyMs: 0 }), ...patch };
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
}

const PAGES: [string, Partial<AppServices>, string, string][] = [
  ["/courses", { courseList: fail }, "Courses", "The courses could not be loaded."],
  ["/courses/demo-course", { course: fail }, "Courses", "The courses could not be loaded."],
  ["/courses/demo-course/1", { unit: fail }, "Courses", "The courses could not be loaded."],
];

describe("a page whose data could not be loaded, on a computer", () => {
  it.each(PAGES)("%s has the notice in its sheet", async (path, patch, title, words) => {
    open(path, patch);
    const alert = await screen.findByRole("alert", {}, { timeout: 15_000 });
    expect(alert).toHaveTextContent(words);
    const sheet = alert.closest<HTMLElement>(".k-psheet");
    expect(sheet).not.toBeNull();
    expect(within(sheet!).getByRole("heading", { level: 1 })).toHaveTextContent(title);
    expect(within(alert).getByRole("button", { name: "Try again" })).toBeVisible();
  });
});
