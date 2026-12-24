/** The code of what Start opens is read ahead, once Today stands. */
import { act, cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { demo, renderApp } from "./testKit.js";

const read = vi.hoisted(() => vi.fn());
vi.mock("../lesson/LessonPage.js", async (original) => {
  read();
  return original();
});

/** What waits for a moment in which the browser has nothing to do. */
const waits = new Map<number, () => void>();
const idle = () => act(async () => waits.forEach((run) => run()));

beforeEach(() => {
  let id = 0;
  vi.stubGlobal("requestIdleCallback", (run: () => void) => (waits.set(++id, run), id));
  vi.stubGlobal("cancelIdleCallback", (n: number) => void waits.delete(n));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  waits.clear();
  localStorage.clear();
});

const start = () => screen.findByRole("link", { name: "Start lesson" });

describe("the lesson's code", () => {
  it("is not read on a day without a lesson", async () => {
    renderApp("/", demo({ day: "none" }));
    await screen.findByRole("heading", { level: 1, name: "Today" });
    await waitFor(() => expect(document.querySelector(".td-act-wait")).toBeNull());
    await idle();
    expect(waits.size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("is asked for no more when Today is left first", async () => {
    renderApp("/", demo({ day: "normal" }));
    await start();
    await waitFor(() => expect(waits.size).toBe(1));
    cleanup();
    expect(waits.size).toBe(0);
    expect(read).not.toHaveBeenCalled();
  });

  it("is read once the card stands and the browser has nothing to do", async () => {
    renderApp("/", demo({ day: "normal" }));
    await start();
    await waitFor(() => expect(waits.size).toBe(1));
    expect(read).not.toHaveBeenCalled();
    await idle();
    await waitFor(() => expect(read).toHaveBeenCalledOnce());
  });
});
