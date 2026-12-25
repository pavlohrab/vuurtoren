// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { History } from "../../services/todayTypes.js";
import { demo } from "../today/testKit.js";
import { CountedDays } from "./CountedDays.js";
import { renderSection } from "./testRender.js";

// Tuesday 15 December 2026, as the mock.
beforeEach(() => vi.useFakeTimers({ toFake: ["Date"], now: new Date(2026, 11, 15, 12) }));
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const at = (d: number, month = 11) => new Date(2026, month, d, 4).getTime();
const marks = (days: number[], month = 11) =>
  Object.fromEntries(days.map((d) => [at(d, month), "counted" as const]));
const show = (history: History) =>
  renderSection(<CountedDays />, { ...demo(), todayHistory: async () => history });
/** The days are read, and the title stands. */
async function title(name: string) {
  await waitFor(() =>
    expect(document.querySelector(".ps-days:not([data-waiting])")).not.toBeNull(),
  );
  expect(screen.getByRole("heading", { name })).toBeInTheDocument();
}
const said = () =>
  within(screen.getByRole("list", { name: /./ }))
    .getAllByRole("listitem")
    .map((li) => li.querySelector(".k-sr")!.textContent);

describe("the days that counted", () => {
  it("a run from 2 shows its number", async () => {
    show({
      current: 13,
      marks: { ...marks([13, 14]), [at(12)]: "free" },
      display: { kind: "run", days: 13 },
    });
    await title("Days in a row");
    expect(document.querySelector(".ps-big")).toHaveTextContent("13days");
    expect(said()).toContain("12 December, your free day");
    expect(said()).toContain("14 December, a day that counts");
    expect(said()).toContain("15 December, today");
    // A missed day is blank and says only its date.
    expect(said()).toContain("9 December");
    expect(screen.getByText("Your free day")).toBeVisible();
  });

  it("a run of 1 shows the days of the month", async () => {
    show({ current: 1, marks: marks([2, 14]), display: { kind: "month", days: 2, month: 11 } });
    await title("Days that counted in December");
    expect(document.querySelector(".ps-big")).toHaveTextContent("2days");
  });

  it("the first of the month", async () => {
    vi.setSystemTime(new Date(2026, 11, 1, 12));
    show({ current: 0, marks: {}, display: { kind: "month", days: 0, month: 11 } });
    await title("Days that counted in December");
    expect(document.querySelector(".ps-big")).toBeNull();
    // It starts on its Monday, 30 November.
    expect(said()[0]).toBe("30 November");
    expect(said()).toHaveLength(32);
    expect(screen.queryByText("A day that counts")).toBeNull();
  });

  it("the switch off shows no free day and no run", async () => {
    show({ marks: marks([13, 14]), display: { kind: "month", days: 2, month: 11 } });
    await title("Days that counted in December");
    expect(screen.queryByText("Your free day")).toBeNull();
    expect(screen.queryByRole("heading", { name: "Days in a row" })).toBeNull();
    expect(screen.getByText("A day that counts")).toBeVisible();
  });

  it("the study day turns at 4:00, also on the night summer time begins", async () => {
    // Sunday 28 March 2027 at 3:30 is still Saturday's study day.
    vi.setSystemTime(new Date(2027, 2, 28, 3, 30));
    show({ marks: {}, display: { kind: "month", days: 0, month: 2 } });
    await title("Days that counted in March");
    expect(said()).toContain("27 March, today");
    expect(said().filter((s) => /^\d+ March/.test(s!))).toHaveLength(31);
  });

  it("no link without a postcard", async () => {
    renderSection(<CountedDays />, { ...demo(), weekPostcard: async () => null });
    await title("Days in a row");
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole("button", { name: /postcard/i })).toBeNull();
  });

  it("days that can't be read say so, with Try again", async () => {
    let fail = true;
    const services = demo();
    const read = vi.fn(async () => {
      if (fail) throw new Error("no");
      return services.todayHistory();
    });
    renderSection(<CountedDays />, { ...services, todayHistory: read });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByText("The history could not be loaded.")).toBeVisible();
    expect(screen.queryByRole("list")).toBeNull();
    await new Promise((r) => setTimeout(r, 100));
    expect(read.mock.calls.length).toBeLessThan(3);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await title("Days in a row");
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull();
  });

  it("only this month's day is today, not the same date of the month before", async () => {
    // The calendar of December begins on 30 November.
    vi.setSystemTime(new Date(2026, 11, 30, 12));
    show({ marks: {}, display: { kind: "month", days: 0, month: 11 } });
    await title("Days that counted in December");
    expect(said()[0]).toBe("30 November");
    expect(document.querySelectorAll("li[data-today]")).toHaveLength(1);
    expect(said().filter((s) => s!.includes("today"))).toEqual(["30 December, today"]);
  });
});
