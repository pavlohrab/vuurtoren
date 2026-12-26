/** Every page whose data cannot be read says so in its sheet, on a computer and on a phone. */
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
  ["/practice", { slips: fail }, "Practice", "The words could not be loaded."],
  ["/grammar", { grammarScores: fail }, "Grammar", "Your grammar scores could not be loaded."],
  ["/exam", { examAttempts: fail }, "Exam", "no"],
  ["/exam/lezen", { examAttempts: fail }, "", "no"],
  ["/lesson", { startToday: fail }, "Lesson", "The lesson could not be prepared."],
  ["/library", { listTexts: fail }, "Library", "Your texts could not be loaded."],
  ["/words/sort", { wordsGoal: fail }, "", "The words could not be loaded."],
  ["/words/map", { wordRungs: fail }, "", "Your words could not be loaded."],
  ["/progress", { route: fail }, "Progress", "could not load your goals"],
  ["/route", { route: fail }, "", "Your route could not be loaded."],
];

/**
 * On a phone Grammar shows its topics without the scores and Progress keeps the plate's room empty:
 * neither says it there.
 */
const NO_RETRY = new Set(["/grammar", "/progress"]);

describe.each(["computer", "phone"] as const)("a page whose data could not be loaded: %s", (on) => {
  beforeEach(() => layout(on));
  const pages = on === "computer" ? PAGES : PAGES.filter(([path]) => !NO_RETRY.has(path));
  it.each(pages)("%s says so, with Try again", async (path, patch, title, words) => {
    open(path, patch);
    const retry = await screen.findByRole("button", { name: "Try again" }, { timeout: 15_000 });
    const notice = retry.closest<HTMLElement>(".error-notice, .k-notice");
    expect(notice).not.toBeNull();
    expect(notice).toHaveTextContent(words);
    if (on === "phone") {
      expect(screen.queryByText(/not found/)).toBeNull();
      return;
    }
    expect(retry.closest(".error-notice")).toBe(notice);
    const sheet = notice!.closest<HTMLElement>(".k-psheet");
    expect(sheet).not.toBeNull();
    if (title) expect(within(sheet!).getByRole("heading", { level: 1 })).toHaveTextContent(title);
  });
});
