import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { examBank } from "@app/content";
import { App } from "../../App.js";
import { play } from "../../practice/feel.js";
import { createMockServices } from "../../services/mock.js";
import { systemBack } from "../../shell/backStack.js";
import { PHONE } from "../../shell/isComputer.js";
import { layout } from "../../shell/testLayout.js";
import type { AppServices } from "../../services/types.js";

vi.mock("../../practice/feel.js", async (load) => ({
  ...(await load<typeof import("../../practice/feel.js")>()),
  play: vi.fn(),
}));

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

function open(path: string, patch: Partial<AppServices> = {}) {
  const base = createMockServices({ latencyMs: 0 });
  const record = vi.fn(patch.recordExamAttempt ?? base.recordExamAttempt);
  const services: AppServices = { ...base, ...patch, recordExamAttempt: record };
  const history = createMemoryHistory({ initialEntries: [path] });
  render(<App services={services} history={history} />);
  return { user: userEvent.setup(), record, services, history };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const option = (text: string) => screen.getByRole("radio", { name: new RegExp(escape(text)) });
const handIn = () => screen.getAllByRole("button", { name: /^Hand in/ })[0]!;
/** Hand in while questions are open, and yes to the question about it. */
async function handInOpen(user: ReturnType<typeof userEvent.setup>) {
  await user.click(handIn());
  const ask = await screen.findByRole("alertdialog", { name: "Hand in your answers?" });
  await user.click(within(ask).getByRole("button", { name: "Hand in" }));
}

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

describe("an exam set that does not exist", () => {
  it("has its own title and no old top bar", async () => {
    open("/exam/lezen?mode=exam&set=99");
    expect(await screen.findByText("This practice set does not exist")).toBeVisible();
    expect(screen.getByRole("heading", { level: 1, name: "Lezen" })).toBeVisible();
    expect(document.querySelector(".topbar")).toBeNull();
  });
});

describe("a mock exam", () => {
  it("records one attempt at Hand in, with all its fields", async () => {
    const { user, record } = open("/exam/lezen?mode=exam&set=1");
    await screen.findByRole("timer");
    const [q] = lezen[0]!.questions;
    await user.click(option(q!.options[q!.answer]!));
    tick(90_000);
    await handInOpen(user);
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
      at: expect.any(Number) as number,
    });
    expect(got.durationMs).toBeGreaterThanOrEqual(90_000);
    expect(got.durationMs).toBeLessThan(100_000);
  });

  it.each(["computer", "phone"] as const)(
    "numbers the questions through the whole set, and says the count (%s)",
    async (kind) => {
      layout(kind);
      const { user } = open("/exam/lezen?mode=exam&set=1");
      await screen.findByRole("timer");
      const numbers = () =>
        [...document.querySelectorAll(".exam-q-text")].map((e) => Number.parseInt(e.textContent!));
      const first = lezen[0]!.questions.length;
      expect(numbers()).toEqual(lezen[0]!.questions.map((_, i) => i + 1));
      await user.click(screen.getByRole("button", { name: "Next" }));
      expect(numbers()).toEqual(lezen[1]!.questions.map((_, i) => first + i + 1));
      const count = kind === "computer" ? "0 of 25" : "0/25";
      expect(screen.getByRole("button", { name: `Hand in (${count})` })).toBeVisible();
    },
  );

  it("Hand in asks while questions have no answer", async () => {
    const { user, record } = open("/exam/lezen?mode=exam&set=1");
    await screen.findByRole("timer");
    await user.click(handIn());
    const ask = await screen.findByRole("alertdialog", { name: "Hand in your answers?" });
    expect(ask).toHaveTextContent("25 questions have no answer yet.");
    await user.click(within(ask).getByRole("button", { name: "Keep answering" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(record).not.toHaveBeenCalled();
    await user.click(handIn());
    await user.click(
      within(await screen.findByRole("alertdialog")).getByRole("button", { name: "Hand in" }),
    );
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    // The results say it in words.
    const answers = await screen.findAllByText("Your answer:");
    expect(answers).toHaveLength(25);
    for (const a of answers) expect(a.parentElement).toHaveTextContent("Your answer: No answer");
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

const EXAM = "/exam/lezen?mode=exam&set=1";
const first = lezen[0]!.questions[0]!;
const goOn = () => screen.findByRole("link", { name: "Continue the mock exam" });
const dialog = (name = "Leave the mock exam?") => screen.findByRole("alertdialog", { name });
const seconds = () => {
  const [, h = "0", m, s] = /(?:(\d+):)?(\d+):(\d+)/.exec(screen.getByRole("timer").textContent)!;
  return Number(h) * 3600 + Number(m) * 60 + Number(s);
};
/** The app is closed without a word, and opened again. */
function reopen(path: string, services?: AppServices) {
  cleanup();
  return open(path, services);
}

describe("leaving a mock exam", () => {
  it("a reload in the middle keeps answers, time and plays", async () => {
    voice();
    const { user } = open("/exam/luisteren?mode=exam&set=1");
    const q = luisteren[0]!.questions[0]!;
    await user.click(await screen.findByRole("radio", { name: new RegExp(escape(q.options[1]!)) }));
    await user.click(await screen.findByRole("button", { name: "Play" }));
    tick(60_000);
    const letters = () => screen.getAllByRole("radio").map((r) => r.closest("label")!.textContent);
    const order = letters();
    const left = seconds();
    reopen("/exam/luisteren");
    await user.click(await goOn());
    expect(
      await screen.findByRole("radio", { name: new RegExp(escape(q.options[1]!)) }),
    ).toBeChecked();
    expect(letters()).toEqual(order);
    expect(Math.abs(seconds() - left)).toBeLessThanOrEqual(5);
    expect(screen.getByText(/1 of 2 plays left/)).toBeInTheDocument();
    // The page of the session itself goes on too.
    reopen("/exam/luisteren?mode=exam&set=1");
    expect(
      await screen.findByRole("radio", { name: new RegExp(escape(q.options[1]!)) }),
    ).toBeChecked();
  });

  it("while it is closed the time does not run", async () => {
    const { user } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    tick(60_000);
    const left = seconds();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await dialog()).toHaveTextContent(
      "Your answers so far are kept, and the time stops. You can go on later.",
    );
    await user.click(screen.getByRole("button", { name: "Leave" }));
    await goOn();
    tick(3_600_000);
    await user.click(await goOn());
    await screen.findByRole("timer");
    expect(left - seconds()).toBeLessThan(5);
    expect(left - seconds()).toBeGreaterThanOrEqual(0);
  });

  it("Close, Android's Back, Esc and another page ask, and Stay keeps the focus where it was", async () => {
    const { user, history } = open("/exam");
    await screen.findByText("About the exam");
    act(() => history.push("/exam/lezen"));
    await screen.findByRole("heading", { name: "Sets" });
    act(() => history.push(EXAM));
    await screen.findByRole("timer");
    const radio = option(first.options[0]!);
    await user.click(radio);
    for (const go of [
      () => user.keyboard("{Escape}"),
      () => act(() => history.push("/grammar")),
      () => act(() => void systemBack("/exam/lezen", { toTab: () => {}, exit: () => {} })),
    ]) {
      act(() => radio.focus());
      await go();
      await user.click(within(await dialog()).getByRole("button", { name: "Stay" }));
      await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
      expect(radio).toHaveFocus();
      expect(history.location.search).toContain("mode=exam");
    }
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(within(await dialog()).getByRole("button", { name: "Leave" }));
    await goOn();
    // The session is not one Back away.
    act(() => history.back());
    expect(await screen.findByText("About the exam")).toBeInTheDocument();
  });

  it("keeps the place, and there is one open exam for each set", async () => {
    const { user } = open(EXAM);
    await user.click(await screen.findByRole("button", { name: "Next" }));
    expect(screen.getByText(`Text 2 of ${lezen.length}`)).toBeInTheDocument();
    reopen("/exam/lezen");
    expect(await screen.findAllByRole("link", { name: "Continue the mock exam" })).toHaveLength(1);
    expect(screen.getAllByRole("link", { name: "Mock exam" })).toHaveLength(1);
    await user.click(await goOn());
    expect(await screen.findByText(`Text 2 of ${lezen.length}`)).toBeInTheDocument();
  });

  it("the time runs out: one attempt is recorded, and nothing is left to continue", async () => {
    const { user, record } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[first.answer]!));
    tick(LIMIT - 2000);
    // Closed in the last seconds, and the time runs out after it is opened again.
    const again = reopen(EXAM);
    await screen.findByRole("timer");
    tick(8000);
    await waitFor(() => expect(again.record).toHaveBeenCalledTimes(1));
    expect(again.record.mock.calls[0]![0].correct).toBe(1);
    expect(record).not.toHaveBeenCalled();
    reopen("/exam/lezen");
    expect(await screen.findAllByRole("link", { name: "Mock exam" })).toHaveLength(2);
    expect(screen.queryByRole("link", { name: "Continue the mock exam" })).toBeNull();
  });

  it("Hand in twice, and as the time runs out, is one attempt", async () => {
    const { record } = open(EXAM);
    await screen.findByRole("timer");
    const button = handIn();
    act(() => {
      button.click();
      button.click();
      vi.advanceTimersByTime(LIMIT);
    });
    await screen.findByRole("heading", { level: 1, name: /Likely pass|Not there yet/ });
    tick(10_000);
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("an attempt that could not be saved is recorded at the next visit, once", async () => {
    const { user } = open(EXAM, { recordExamAttempt: () => Promise.reject(new Error("full")) });
    await screen.findByRole("timer");
    await handInOpen(user);
    expect(await screen.findByText("Could not save your result")).toBeInTheDocument();
    const { record } = reopen("/exam/lezen");
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    reopen("/exam/lezen");
    await screen.findByRole("heading", { name: "Sets" });
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("an attempt recorded at a later visit keeps the day it was handed in", async () => {
    const { user } = open(EXAM, { recordExamAttempt: () => Promise.reject(new Error("full")) });
    await screen.findByRole("timer");
    const day = Date.now();
    await handInOpen(user);
    await screen.findByText("Could not save your result");
    cleanup();
    vi.setSystemTime(day + 3 * 86_400_000);
    const { services, record } = open("/exam/lezen");
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    const last = (await services.examAttempts()).at(-1)!;
    expect(last.at - day).toBeLessThan(60_000);
  });

  it("a device that slept past the end records no more than the exam's time", async () => {
    const { record } = open(EXAM);
    await screen.findByRole("timer");
    tick(LIMIT + 8 * 3_600_000);
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    expect(record.mock.calls[0]![0].durationMs).toBe(LIMIT);
  });

  it("without the timer: no limit, no warning, and the attempt has its time", async () => {
    const { user } = open("/exam/lezen");
    await user.click(await screen.findByRole("switch", { name: "Without the timer" }));
    await user.click(screen.getAllByRole("link", { name: "Mock exam" })[0]!);
    expect(await screen.findByRole("timer")).toHaveTextContent("Time spent: 0:0");
    // A reload right away, before anything was answered.
    const again = reopen(EXAM);
    expect(await screen.findByRole("timer")).toHaveTextContent("Time spent: 0:0");
    tick(LIMIT * 2);
    expect(screen.queryByText(/Time left/)).toBeNull();
    await user.click(option(first.options[0]!));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await dialog("Leave the mock exam?")).toHaveTextContent(
      "Your answers so far are kept. You can go on later.",
    );
    await user.click(screen.getByRole("button", { name: "Stay" }));
    await handInOpen(user);
    await waitFor(() => expect(again.record).toHaveBeenCalledTimes(1));
    expect(again.record.mock.calls[0]![0].durationMs).toBeGreaterThanOrEqual(LIMIT * 2);
  });

  it("a set whose questions changed starts again", async () => {
    const { user } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    const before = first.q;
    try {
      first.q = "Een andere vraag?";
      reopen("/exam/lezen");
      expect(await screen.findAllByRole("link", { name: "Mock exam" })).toHaveLength(2);
      reopen(EXAM);
      await screen.findByRole("timer");
      expect(option(first.options[0]!)).not.toBeChecked();
    } finally {
      first.q = before;
    }
  });

  it("a blocked storage never stops the exam", async () => {
    const blocked = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new Error("blocked");
    });
    try {
      const { user, record } = open(EXAM);
      await screen.findByRole("timer");
      await user.click(option(first.options[first.answer]!));
      tick(20_000);
      await handInOpen(user);
      await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
      expect(record.mock.calls[0]![0].correct).toBe(1);
    } finally {
      blocked.mockRestore();
    }
  });

  it("another window that opens the exam takes it, and this one stops without an attempt", async () => {
    const { user, record } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    const key = Object.keys(localStorage).find((k) => k.startsWith("vuurtoren.exam.open"))!;
    const theirs = localStorage.getItem(key)!.replace(/"by":"[^"]*"/, '"by":"the other window"');
    localStorage.setItem(key, theirs);
    act(() => void window.dispatchEvent(new StorageEvent("storage", { key, newValue: theirs })));
    await goOn();
    tick(LIMIT);
    expect(record).not.toHaveBeenCalled();
    expect(localStorage.getItem(key)).toBe(theirs);
  });

  it("a window that slept as another one took the exam stops at its next save", async () => {
    const { user, record } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    const key = Object.keys(localStorage).find((k) => k.startsWith("vuurtoren.exam.open"))!;
    const theirs = localStorage.getItem(key)!.replace(/"by":"[^"]*"/, '"by":"the other window"');
    localStorage.setItem(key, theirs);
    tick(10_000);
    await goOn();
    expect(localStorage.getItem(key)).toBe(theirs);
    expect(record).not.toHaveBeenCalled();
  });

  it("Try again starts with all the time and no answers", async () => {
    const { user } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    tick(LIMIT - 500);
    tick(1000);
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("timer");
    expect(seconds()).toBeGreaterThan(65 * 60 - 5);
    expect(screen.getAllByRole("radio").filter((r) => (r as HTMLInputElement).checked)).toEqual([]);
  });

  it("says the time at five minutes and at one, and not every second", async () => {
    open(EXAM);
    await screen.findByRole("timer");
    const said = () => screen.getByRole("status").textContent;
    tick(LIMIT - 310_000);
    expect(said()).toBe("");
    tick(11_000);
    expect(said()).toMatch(/^Time left: (5:00|4:59)$/);
    tick(60_000);
    expect(said()).toMatch(/^Time left: (5:00|4:59)$/);
    tick(180_000);
    expect(said()).toMatch(/^Time left: (1:00|0:5\d)$/);
  });

  it("the page holds no answer before Hand in", async () => {
    open(EXAM);
    await screen.findByRole("timer");
    const page = document.body.innerHTML + JSON.stringify({ ...localStorage });
    for (const q of lezen[0]!.questions) expect(page).not.toContain(q.explain);
    expect(page).not.toMatch(/ex-choice--|"answer"|"correct"/);
  });
});

describe("a mock exam that was only opened", () => {
  it("is left without a question and is not offered to continue", async () => {
    const { user, history } = open(EXAM);
    await screen.findByRole("timer");
    tick(30_000);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
    expect(screen.queryByRole("alertdialog")).toBeNull();
    expect(screen.queryByRole("link", { name: "Continue the mock exam" })).toBeNull();
    expect(history.location.search).toBe("");
  });

  it("is kept once a step was taken, also back at the first text", async () => {
    const { user } = open(EXAM);
    await user.click(await screen.findByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Previous" }));
    await user.click(screen.getByRole("button", { name: "Close" }));
    await user.click(within(await dialog()).getByRole("button", { name: "Leave" }));
    await goOn();
  });
});

describe("the result", () => {
  it("has the verdict as its title with the focus, the two numbers and the rows", async () => {
    const { user, history } = open(EXAM);
    await screen.findByRole("timer");
    await user.click(option(first.options[first.answer]!));
    await handInOpen(user);
    const title = await screen.findByRole("heading", { level: 1, name: "Not there yet" });
    expect(title).toHaveFocus();
    const page = document.querySelector(".exam-results")!.textContent;
    expect(page).toContain("Lezen, set 1, mock exam");
    expect(page).toContain("4%your score, 1 of 25 right");
    expect(page).toContain("72%the pass mark, about 18 of 25");
    expect(page).toContain(
      "The pass mark is an estimate. The official pass marks are not published.",
    );
    expect(page).toContain("Each question with the right answer");
    expect(page).toMatch(/\d+ words from the texts where you missed a question/);
    expect(screen.queryByRole("heading", { name: "By theme" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Back to Lezen" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
    expect(history.location.search).toBe("");
  });
});

describe("a page with a result", () => {
  it.each(["exam", "practice"])("a reload leads to the part and starts no new %s", async (mode) => {
    const path = `/exam/lezen?mode=${mode}&set=1`;
    const { user, history, services, record } = open(path);
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    if (mode === "exam") await handInOpen(user);
    else await user.click(screen.getAllByRole("button", { name: "See results" })[0]!);
    await screen.findByRole("button", { name: "Try again" });
    cleanup();
    render(<App services={services} history={history} />);
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
    expect(screen.queryByRole("timer")).toBeNull();
    expect(screen.queryByRole("link", { name: "Continue the mock exam" })).toBeNull();
    expect(record).toHaveBeenCalledTimes(1);
  });

  it("after Try again a reload stays in the new round", async () => {
    const { user, history, services } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByRole("timer");
    await user.click(screen.getByRole("button", { name: "See results" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("timer");
    cleanup();
    render(<App services={services} history={history} />);
    expect(await screen.findByRole("timer")).toBeInTheDocument();
  });
});

describe("practice", () => {
  it("an arrow only moves between the options, and one answer is given", async () => {
    const { user } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByText(`Text 1 of ${lezen.length}`);
    const group = screen.getAllByRole("radiogroup")[0]!;
    const radios = within(group).getAllByRole<HTMLInputElement>("radio");
    const none = () => radios.every((r) => !r.checked);
    radios[0]!.focus();
    await user.keyboard("{ArrowDown}");
    expect(radios[1]).toHaveFocus();
    await user.keyboard("{ArrowRight}");
    expect(radios[2 % radios.length]).toHaveFocus();
    await user.keyboard("{ArrowUp}{ArrowLeft}");
    expect(radios[0]).toHaveFocus();
    await user.keyboard("{ArrowUp}");
    expect(radios.at(-1)).toHaveFocus();
    expect(none()).toBe(true);

    await user.keyboard("{Enter}");
    const chosen = radios.at(-1)!;
    expect(chosen).toBeChecked();
    expect(chosen).toHaveFocus();
    for (const r of radios) {
      expect(r).not.toBeDisabled();
      expect(r).toHaveAttribute("aria-disabled", "true");
    }
    // The names say which is right and which was wrong.
    const q = lezen[0]!.questions[0]!;
    expect(option(q.options[q.answer]!)).toHaveAccessibleName(/right answer$/);
    if (!chosen.closest("label")!.textContent.includes(q.options[q.answer]!))
      expect(chosen).toHaveAccessibleName(/wrong answer$/);

    await user.keyboard("{ArrowDown}");
    expect(radios[0]).toHaveFocus();
    await user.keyboard(" {Enter}");
    await user.click(radios[0]!);
    expect(chosen).toBeChecked();
    expect(radios[0]).not.toBeChecked();
  });

  it("Space answers too", async () => {
    const { user } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByText(`Text 1 of ${lezen.length}`);
    const first = screen.getAllByRole("radio")[0]!;
    first.focus();
    await user.keyboard(" ");
    expect(first).toBeChecked();
    expect(first).toHaveFocus();
  });

  it.each(["practice", "exam"])(
    "the sounds of a lesson in practice, none in a mock (%s)",
    async (mode) => {
      vi.mocked(play).mockClear();
      const { user } = open(`/exam/lezen?mode=${mode}&set=1`);
      await screen.findByRole("timer");
      const right = first.options[first.answer]!;
      await user.click(option(right));
      if (mode === "exam") return expect(play).not.toHaveBeenCalled();
      expect(vi.mocked(play).mock.calls).toEqual([["right"]]);
      await user.click(screen.getByRole("button", { name: "See results" }));
      expect(vi.mocked(play).mock.calls).toEqual([["right"], ["done"]]);
    },
  );

  it("Try again stores the time of its own round", async () => {
    const { user, record } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByRole("timer");
    tick(60_000);
    await user.click(screen.getByRole("button", { name: "See results" }));
    await user.click(await screen.findByRole("button", { name: "Try again" }));
    await screen.findByRole("timer");
    tick(20_000);
    await user.click(screen.getByRole("button", { name: "See results" }));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(2));
    expect(record.mock.calls[1]![0].durationMs).toBeGreaterThanOrEqual(20_000);
    expect(record.mock.calls[1]![0].durationMs).toBeLessThan(30_000);
  });

  it("See results pressed twice is one attempt", async () => {
    const { record } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByRole("timer");
    const button = screen.getByRole("button", { name: "See results" });
    act(() => {
      button.click();
      button.click();
    });
    await screen.findByRole("button", { name: "Try again" });
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
  });

  it("does not ask and is not kept", async () => {
    const { user } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByRole("timer");
    await user.click(option(first.options[0]!));
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
    expect(Object.keys(localStorage).filter((k) => k.startsWith("vuurtoren.exam"))).toEqual([]);
  });
});

describe("Schrijven", () => {
  it("does not ask about leaving any more once the time has run out", async () => {
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await user.type((await screen.findAllByRole("textbox"))[0]!, "Ik");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await dialog();
    tick(41 * 60_000);
    await screen.findByRole("button", { name: /^Save my score/ });
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});

describe("Spreken keeps nothing after leaving", () => {
  /** A microphone and a recorder that say what was stopped. */
  function mic(allow: Promise<void> = Promise.resolve()) {
    const stopped = vi.fn();
    const stream = { getTracks: () => [{ stop: stopped }] };
    class Recorder {
      state = "inactive";
      mimeType = "audio/webm";
      ondataavailable: ((e: { data: Blob }) => void) | null = null;
      onstop: (() => void) | null = null;
      start() {
        this.state = "recording";
      }
      stop() {
        this.state = "inactive";
        this.ondataavailable?.({ data: new Blob(["voice"]) });
        this.onstop?.();
      }
    }
    vi.stubGlobal("MediaRecorder", Recorder);
    Object.defineProperty(navigator, "mediaDevices", {
      configurable: true,
      value: { getUserMedia: () => allow.then(() => stream) },
    });
    const made = vi.fn(() => "blob:answer");
    const revoked = vi.fn();
    URL.createObjectURL = made;
    URL.revokeObjectURL = revoked;
    return { stopped, made, revoked };
  }
  const startAnswer = async (user: ReturnType<typeof open>["user"]) =>
    user.click(await screen.findByRole("button", { name: /Start answering/ }));

  it.each(["Close", "Back"])("%s in the middle of a recording", async (how) => {
    const { stopped, made } = mic();
    const { user, history } = open("/exam/spreken");
    act(() => history.push("/exam/spreken?mode=exam&set=1"));
    await startAnswer(user);
    await screen.findByText("Recording…");
    if (how === "Close") await user.click(screen.getByRole("button", { name: "Close" }));
    else act(() => history.back());
    await screen.findByRole("heading", { name: "Sets" });
    expect(stopped).toHaveBeenCalled();
    expect(made).not.toHaveBeenCalled();
  });

  it("left while the microphone is still being asked for", async () => {
    let allow = () => {};
    const { stopped, made } = mic(new Promise<void>((r) => (allow = r)));
    const { user } = open("/exam/spreken?mode=exam&set=1");
    await startAnswer(user);
    await user.click(screen.getByRole("button", { name: "Close" }));
    await screen.findByRole("heading", { name: "Sets" });
    await act(async () => allow());
    expect(stopped).toHaveBeenCalled();
    expect(made).not.toHaveBeenCalled();
  });

  it("Start pressed twice opens one microphone", async () => {
    let allow = () => {};
    mic(new Promise<void>((r) => (allow = r)));
    const ask = vi.spyOn(navigator.mediaDevices, "getUserMedia");
    const { user } = open("/exam/spreken?mode=exam&set=1");
    await startAnswer(user);
    await startAnswer(user);
    await act(async () => allow());
    await screen.findByText("Recording…");
    expect(ask).toHaveBeenCalledTimes(1);
  });

  it("a recorder that can't start closes the microphone", async () => {
    const { stopped } = mic();
    vi.stubGlobal(
      "MediaRecorder",
      class {
        constructor() {
          throw new Error("no recorder");
        }
      },
    );
    const { user } = open("/exam/spreken?mode=exam&set=1");
    await startAnswer(user);
    await screen.findByText("Speak now");
    expect(stopped).toHaveBeenCalled();
  });

  it("an answered question asks before it goes, by Close and by an address", async () => {
    mic();
    const { user, history } = open("/exam/spreken?mode=exam&set=1");
    await startAnswer(user);
    await user.click(await screen.findByRole("button", { name: /I'm done/ }));
    await screen.findByText(/^Question 2 of/);
    await user.click(screen.getByRole("button", { name: "Close" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave the mock exam?" });
    expect(ask).toHaveTextContent(
      "This attempt ends without a score, and your answers are not saved.",
    );
    await user.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(screen.getByText(/^Question 2 of/)).toBeVisible();
    act(() => history.push("/exam/spreken"));
    await user.click(within(await dialog()).getByRole("button", { name: "Leave" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeVisible();
  });

  it("asks before the score goes when the learner checks the answers", async () => {
    mic();
    const { user } = open("/exam/spreken?mode=practice&set=1");
    const prompts = bank.spreken.prompts.filter((p) => p.set === 1);
    await startAnswer(user);
    await user.click(await screen.findByRole("button", { name: /I'm done/ }));
    for (let i = 1; i < prompts.length; i++)
      await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "See results" }));
    await user.click((await screen.findAllByRole("checkbox"))[0]!);
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("alertdialog")).toHaveTextContent(
      "If you leave now, your score and your answers are not saved.",
    );
  });

  it("in practice the question is about the practice, and after I'm done the focus stays", async () => {
    mic();
    const { user } = open("/exam/spreken?mode=practice&set=1");
    await startAnswer(user);
    await user.click(await screen.findByRole("button", { name: /I'm done/ }));
    expect(await screen.findByText("Answered")).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("alertdialog", { name: "Leave the practice?" })).toBeVisible();
  });

  it("a recorded answer is released", async () => {
    const { made, revoked } = mic();
    const { user } = open("/exam/spreken?mode=practice&set=1");
    await startAnswer(user);
    await user.click(await screen.findByRole("button", { name: /I'm done/ }));
    await waitFor(() => expect(made).toHaveBeenCalled());
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(revoked).not.toHaveBeenCalled();
    const ask = await dialog("Leave the practice?");
    await user.click(within(ask).getByRole("button", { name: "Leave" }));
    await waitFor(() => expect(revoked).toHaveBeenCalledWith("blob:answer"));
  });
});

describe("the self-check of Schrijven", () => {
  const task = bank.schrijven.tasks.find((t) => t.kind === "email")!;
  const PRACTICE = `/exam/schrijven?mode=practice&theme=${task.id}`;
  const EXAM_SET = "/exam/schrijven?mode=exam&set=1";
  const save = () => screen.findByRole("button", { name: /^Save my score/ });

  it("Save pressed twice at once is one result", async () => {
    const { user, record } = open(PRACTICE);
    await user.type(await screen.findByLabelText("Your text"), "Beste meneer");
    await user.click(screen.getAllByRole("button", { name: "Check my answer" })[0]!);
    const button = await save();
    button.focus();
    act(() => {
      button.click();
      button.click();
    });
    const saved = await screen.findByText("Result saved");
    expect(record).toHaveBeenCalledTimes(1);
    expect(saved).toHaveFocus();
  });

  it("asks before the points go, and not once the score is saved", async () => {
    const { user, history } = open(EXAM_SET);
    await user.type((await screen.findAllByRole("textbox"))[0]!, "Olena");
    await handInOpen(user);
    const point = (await screen.findAllByRole("checkbox"))[0]!;
    await user.click(point);
    await user.click(screen.getByRole("button", { name: "Close" }));
    const ask = await screen.findByRole("alertdialog", { name: "Leave the mock exam?" });
    expect(ask).toHaveTextContent(
      "Your score is not saved yet. Your answers stay here as a draft for next time.",
    );
    await user.click(within(ask).getByRole("button", { name: "Stay" }));
    expect(point).toBeChecked();
    act(() => history.push("/grammar/modal-verbs"));
    await user.click(within(await dialog()).getByRole("button", { name: "Stay" }));
    await user.click(await save());
    await screen.findByText("Result saved");
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeVisible();
  });

  it("a practice asks only once a point was ticked", async () => {
    const { user } = open(PRACTICE);
    const check = async () =>
      user.click((await screen.findAllByRole("button", { name: "Check my answer" }))[0]!);
    await check();
    await user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeVisible();
    cleanup();
    const again = open(PRACTICE);
    await check();
    await again.user.click(screen.getAllByRole("checkbox")[0]!);
    await again.user.click(screen.getByRole("button", { name: "Close" }));
    expect(await screen.findByRole("alertdialog", { name: "Leave the practice?" })).toBeVisible();
  });

  it.each(["phone", "computer"] as const)("says that the time is up (%s)", async (kind) => {
    const line = "The time is up, so your answers were handed in.";
    layout(kind);
    const { user } = open(EXAM_SET);
    await screen.findAllByRole("textbox");
    tick(41 * 60_000);
    expect(await screen.findByText(line)).toBeVisible();
    expect(document.activeElement).toHaveAccessibleDescription(line);
    cleanup();
    open(EXAM_SET);
    await screen.findAllByRole("textbox");
    if (kind === "phone") await user.click(handIn());
    else await handInOpen(user);
    await save();
    expect(screen.queryByText(line)).toBeNull();
  });

  it("the time that is left is said while a question is open", async () => {
    const { user } = open(EXAM_SET);
    await user.type((await screen.findAllByRole("textbox"))[0]!, "Ik");
    await user.click(screen.getByRole("button", { name: "Close" }));
    await dialog();
    tick(36 * 60_000);
    const said = await screen.findByText(/^Time left: \d/);
    expect(said.closest("[aria-hidden='true']")).toBeNull();
  });
});

describe("a window that changes size", () => {
  /** A window that starts as a phone or a computer, and a way to make it the other. */
  function sized(start: "phone" | "computer") {
    let phone = start === "phone";
    const listeners = new Set<() => void>();
    vi.stubGlobal("matchMedia", (q: string) => ({
      get matches() {
        return phone && (q === PHONE || q === "(max-width: 699px)");
      },
      media: q,
      addEventListener: (_: string, l: () => void) => void listeners.add(l),
      removeEventListener: (_: string, l: () => void) => void listeners.delete(l),
    }));
    return (to: "phone" | "computer") =>
      act(() => {
        phone = to === "phone";
        listeners.forEach((l) => l());
      });
  }

  it("wider while typing: the task stays, with its keyboard", async () => {
    const resize = sized("phone");
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText("4 tasks");
    const field = screen.getAllByRole("textbox").at(-1)!;
    await user.type(field, "Hoi Sanne");
    resize("computer");
    expect(await screen.findByText("Task 4 of 4")).toBeVisible();
    expect(field).toHaveFocus();
    await user.keyboard(", bedankt");
    expect(field).toHaveValue("Hoi Sanne, bedankt");
  });

  it("narrower: the task comes into view, with the field that has the focus", async () => {
    const resize = sized("computer");
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText("Task 1 of 4");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    const seen: Element[] = [];
    const scroll = vi.spyOn(Element.prototype, "scrollIntoView").mockImplementation(function (
      this: Element,
    ) {
      seen.push(this);
      return undefined as never;
    });
    const field = screen.getByRole("textbox");
    resize("phone");
    expect(seen).toEqual([field.closest("section")]);
    resize("computer");
    await user.type(field, "Beste");
    seen.length = 0;
    resize("phone");
    expect(field).toHaveFocus();
    expect(seen).toEqual([field]);
    scroll.mockRestore();
  });
});

describe("on a computer", () => {
  beforeEach(() => layout("computer"));
  const tasks = bank.schrijven.tasks.filter((t) => t.set === 1);
  const heading = (n: number) => screen.queryByRole("heading", { level: 2, name: tasks[n]!.title });

  it("a mark stands with the right answer and the wrong one, in practice only", async () => {
    const { user } = open("/exam/lezen?mode=practice&set=1");
    await screen.findByRole("timer");
    await user.click(option(first.options[(first.answer + 1) % first.options.length]!));
    expect(document.querySelectorAll(".exam-option .ex-mark--right")).toHaveLength(1);
    expect(document.querySelectorAll(".exam-option .ex-mark--wrong")).toHaveLength(1);
    cleanup();
    const mock = open(EXAM);
    await screen.findByRole("timer");
    await mock.user.click(option(first.options[0]!));
    expect(document.querySelector(".exam-option .ex-mark")).toBeNull();
  });

  it("Schrijven shows one task at a time and keeps what was typed in each", async () => {
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText(`Task 1 of ${tasks.length}`);
    expect(heading(0)).toBeVisible();
    expect(heading(1)).toBeNull();
    await user.type(screen.getAllByRole("textbox")[0]!, "Olena");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(heading(0)).toBeNull();
    expect(heading(1)).toBeVisible();
    await user.type(screen.getAllByRole("textbox")[0]!, "Beste buren");
    expect(screen.getByText(/^2 words, at least/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Previous" }));
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Olena");
    // A closed window: both are still there.
    cleanup();
    open("/exam/schrijven?mode=exam&set=1");
    await screen.findByRole("button", { name: `Hand in (1 of ${tasks.length})` });
    expect(screen.getAllByRole("textbox")[0]).toHaveValue("Olena");
  });

  it("Schrijven asks before Hand in while a task is empty, and not when the time is up", async () => {
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText(`Task 1 of ${tasks.length}`);
    await user.click(handIn());
    const ask = await screen.findByRole("alertdialog", { name: "Hand in your answers?" });
    expect(ask).toHaveTextContent(`${tasks.length} tasks have no answer yet.`);
    await user.click(within(ask).getByRole("button", { name: "Keep writing" }));
    expect(screen.queryByRole("alertdialog")).toBeNull();
    await user.click(handIn());
    await screen.findByRole("alertdialog");
    tick(41 * 60_000);
    expect(await screen.findByRole("heading", { name: "Check your answers" })).toHaveFocus();
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });

  it("a practice set asks before it checks a task that is empty", async () => {
    const { user } = open("/exam/schrijven?mode=practice&set=1");
    await screen.findByText(`Task 1 of ${tasks.length}`);
    await user.type(screen.getAllByRole("textbox")[0]!, "Olena");
    await user.click(screen.getByRole("button", { name: "Check my answers" }));
    const ask = await screen.findByRole("alertdialog", { name: "Check all tasks now?" });
    // One field of six is no answer yet.
    expect(ask).toHaveTextContent("Task 1 still has empty fields. 3 tasks have no answer yet.");
    await user.click(within(ask).getByRole("button", { name: "Keep writing" }));
    for (const field of screen.getAllByRole("textbox").slice(1)) await user.type(field, "x");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByRole("textbox"), "Beste buren");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByRole("textbox"), "Hoi");
    await user.click(screen.getAllByRole("button", { name: "Check my answers" })[0]!);
    const one = await screen.findByRole("alertdialog", { name: "Check all tasks now?" });
    expect(one).toHaveTextContent("Task 3 has no answer yet.");
    await user.click(within(one).getByRole("button", { name: "Check my answers" }));
    expect(await screen.findByRole("heading", { name: "Check your answers" })).toHaveFocus();
  });

  it("a form with an empty field is not counted as an answer", async () => {
    const { user } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText(`Task 1 of ${tasks.length}`);
    const fields = screen.getAllByRole("textbox");
    await user.type(fields[0]!, "Olena");
    expect(screen.getByRole("button", { name: `Hand in (0 of ${tasks.length})` })).toBeVisible();
    for (const field of fields.slice(1)) await user.type(field, "x");
    expect(screen.getByRole("button", { name: `Hand in (1 of ${tasks.length})` })).toBeVisible();
  });

  it("AI feedback that fails says so and keeps the points", async () => {
    const { user } = open("/exam/schrijven?mode=exam&set=1", {
      examFeedback: () => Promise.reject(new Error("no answer from the provider")),
    });
    await screen.findByText(`Task 1 of ${tasks.length}`);
    await handInOpen(user);
    const point = (await screen.findAllByRole("checkbox"))[0]!;
    await user.click(point);
    await user.click(screen.getAllByRole("button", { name: /Get AI feedback/ })[0]!);
    expect(await screen.findByText(/no answer from the provider/)).toBeVisible();
    expect(point).toBeChecked();
  });

  it("the check has every task with its model answer, and a way back once the score is saved", async () => {
    const { user, record } = open("/exam/schrijven?mode=exam&set=1");
    await screen.findByText(`Task 1 of ${tasks.length}`);
    await handInOpen(user);
    await screen.findByRole("heading", { name: "Check your answers" });
    for (let i = 0; i < tasks.length; i++) expect(heading(i)).toBeVisible();
    expect(screen.getAllByText("Model answer")).toHaveLength(tasks.length);
    expect(screen.queryByRole("button", { name: "Back to Schrijven" })).toBeNull();
    await user.click(screen.getAllByRole("checkbox")[0]!);
    await user.click(screen.getByRole("button", { name: /^Save my score \(1\// }));
    await waitFor(() => expect(record).toHaveBeenCalledTimes(1));
    await user.click(await screen.findByRole("button", { name: "Back to Schrijven" }));
    expect(await screen.findByRole("heading", { name: "Sets" })).toBeInTheDocument();
  });

  it("a score that could not be saved can be saved again", async () => {
    const save = vi.fn().mockRejectedValueOnce(new Error("disk full")).mockResolvedValue(undefined);
    const { user } = open("/exam/schrijven?mode=exam&set=1", { recordExamAttempt: save });
    await screen.findByText(`Task 1 of ${tasks.length}`);
    await handInOpen(user);
    await user.click(await screen.findByRole("button", { name: /^Save my score/ }));
    expect(await screen.findByText("Not saved yet.")).toBeVisible();
    expect(screen.queryByRole("button", { name: "Back to Schrijven" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Result saved")).toBeVisible();
  });
});
