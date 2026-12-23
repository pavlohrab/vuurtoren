/** The Practice page: the day's row, and the slips and rows that start a lesson. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
  vi.restoreAllMocks();
});

function open(more: Partial<AppServices> = {}) {
  const services = {
    ...createMockServices({ latencyMs: 0, native: true, day: "normal" }),
    lessonSources: async () => ({
      page: null,
      mistakes: ["fiets", "brug"],
      weak: null,
      tomorrow: [],
    }),
    ...more,
  } as AppServices;
  const history = createMemoryHistory({ initialEntries: ["/practice"] });
  render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup() };
}

const MISTAKES = /mistakes/i;
const never = () => new Promise<never>(() => undefined);

describe("Practice, what stays", () => {
  it("Mistakes this week starts a lesson of its words", async () => {
    const start = vi.fn(async () => []);
    const { user } = open({ startPractice: start });
    await user.click(await screen.findByRole("button", { name: MISTAKES }));
    await waitFor(() =>
      expect(start).toHaveBeenCalledWith(
        expect.objectContaining({ keys: expect.arrayContaining([expect.any(String)]) }),
      ),
    );
  });

  it("a failed start shows its line, and the page still works", async () => {
    const start = vi.fn(async () => {
      throw new Error("no");
    });
    const { user } = open({ startPractice: start });
    await user.click(await screen.findByRole("button", { name: MISTAKES }));
    expect(await screen.findByText("The lesson could not be prepared.")).toBeVisible();
    await user.click(screen.getByRole("button", { name: /try again/i }));
    await waitFor(() => expect(start.mock.calls.length).toBeGreaterThan(1));
    expect(screen.getByRole("heading", { level: 1 })).toBeVisible();
  });

  it("Enter with the focus on a link follows the link", async () => {
    const { user, history } = open();
    await screen.findByRole("heading", { level: 1, name: "Practice" });
    const link = await waitFor(() => {
      const a = document.querySelector<HTMLElement>(".practice-progress-link");
      expect(a).not.toBeNull();
      return a!;
    });
    link.focus();
    await user.keyboard("{Enter}");
    await waitFor(() => expect(history.location.pathname).toBe("/progress"));
  });

  it("the heading is there before the numbers are", async () => {
    open({ practiceOverview: never, today: never, slips: never });
    expect(await screen.findByRole("heading", { level: 1, name: "Practice" })).toBeVisible();
  });
});
