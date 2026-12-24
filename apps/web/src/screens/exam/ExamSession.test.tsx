import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { examBank } from "@app/content";
import { App } from "../../App.js";
import { createMockServices } from "../../services/mock.js";
import type { AppServices } from "../../services/types.js";

const LIMIT = 65 * 60_000;
const bank = examBank();
const lezen = bank.lezen.filter((t) => t.set === 1);
const luisteren = bank.luisteren.filter((f) => f.set === 1);

beforeEach(() => {
  localStorage.clear();
  // Only the clock is held: everything else waits as it does in the app.
  vi.useFakeTimers({
    toFake: ["setInterval", "clearInterval", "Date", "performance"],
    shouldAdvanceTime: true,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const tick = (ms: number) => act(() => vi.advanceTimersByTime(ms));

function open(path: string, patch: Partial<AppServices> = {}, from: string[] = []) {
  const base = createMockServices({ latencyMs: 0 });
  const record = vi.fn(patch.recordExamAttempt ?? base.recordExamAttempt);
  const services: AppServices = { ...base, ...patch, recordExamAttempt: record };
  const history = createMemoryHistory({ initialEntries: [...from, path] });
  render(<App services={services} history={history} />);
  return { user: userEvent.setup(), record, services, history };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const option = (text: string) => screen.getByRole("radio", { name: new RegExp(escape(text)) });
const handIn = () => screen.getAllByRole("button", { name: /^Hand in/ })[0]!;

/** A Dutch voice that says every line at once. */
function voice() {
  const speak = vi.fn((u: { onend?: () => void }) => void queueMicrotask(() => u.onend?.()));
  vi.stubGlobal("SpeechSynthesisUtterance", class {});
  vi.stubGlobal("speechSynthesis", {
    getVoices: () => [{ lang: "nl-NL" }],
    speak,
    cancel: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
  });
  return speak;
}

describe("a mock exam", () => {
  it("records one attempt at Hand in, with all its fields", async () => {
    const { user, record } = open("/exam/lezen?mode=exam&set=1");
    await screen.findByRole("timer");
    const [q] = lezen[0]!.questions;
    await user.click(option(q!.options[q!.answer]!));
    tick(90_000);
    await user.click(handIn());
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    const got = record.mock.calls[0]![0];
    const all = lezen.flatMap((t) => t.questions.map((x) => x.id));
    expect(got).toEqual({
      part: "lezen",
      mode: "exam",
      setId: "set:1",
      correct: 1,
      total: 25,
      passMark: 18,
      durationMs: expect.any(Number) as number,
      missed: all.filter((id) => id !== q!.id),
      words: expect.arrayContaining(["aanvragen"]) as string[],
    });
    expect(got.durationMs).toBeGreaterThanOrEqual(90_000);
    expect(got.durationMs).toBeLessThan(100_000);
  });

  it("records one attempt when the time runs out", async () => {
    const { user, record } = open("/exam/lezen?mode=exam&set=1");
    await screen.findByRole("timer");
    const [q] = lezen[0]!.questions;
    await user.click(option(q!.options[q!.answer]!));
    tick(LIMIT - 500);
    tick(1000);
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    const got = record.mock.calls[0]![0];
    expect(got).toMatchObject({ mode: "exam", setId: "set:1", correct: 1, total: 25 });
    expect(got.durationMs).toBeGreaterThan(LIMIT - 1000);
    expect(screen.queryByRole("timer")).toBeNull();
  });

  it("a fragment plays twice", async () => {
    const speak = voice();
    const { user } = open("/exam/luisteren?mode=exam&set=1");
    await user.click(await screen.findByRole("button", { name: "Play" }));
    expect(screen.getByText(/1 of 2 plays left/)).toBeInTheDocument();
    await user.click(await screen.findByRole("button", { name: "Play again" }));
    const again = await screen.findByRole("button", { name: "Play again" });
    expect(screen.getByText(/0 of 2 plays left/)).toBeInTheDocument();
    await waitFor(() => expect(again).toBeDisabled());
    expect(speak).toHaveBeenCalledTimes(2 * luisteren[0]!.lines.length);
  });
});
