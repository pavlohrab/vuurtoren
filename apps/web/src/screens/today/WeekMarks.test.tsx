// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { studyDayStart } from "@app/core";
import { cleanup, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { demo, renderApp } from "./testKit.js";

afterEach(cleanup);

const RUN = "Days in a row: 12. Open Progress";
const marksOf = (l: HTMLElement) =>
  [...l.querySelectorAll("[data-mark]")].map((m) => m.getAttribute("data-mark"));
const lettersOf = (l: HTMLElement) => [...l.querySelectorAll("i")].map((i) => i.textContent);
const weekday = (ago: number) => {
  const d = new Date(studyDayStart(Date.now()));
  d.setDate(d.getDate() - ago);
  return d.toLocaleDateString("en-GB", { weekday: "long" });
};
const week = [6, 5, 4, 3, 2, 1, 0].map(weekday);

it("a week with a free day and a run", async () => {
  renderApp("/", demo({ day: "normal" }));
  const l = await screen.findByRole("link", { name: RUN });
  expect(marksOf(l)).toEqual([
    "counted",
    "free",
    "counted",
    "counted",
    "counted",
    "counted",
    "today",
  ]);
  expect(l).toHaveAttribute("href", expect.stringContaining("/progress"));
});

it("one letter a day on the screen, and the names in full for a screen reader", async () => {
  renderApp("/", demo({ day: "normal" }));
  const l = await screen.findByRole("link", { name: RUN });
  expect(lettersOf(l)).toEqual(week.map((d) => d[0]));
  const said = [", a day that counts", ", your free day", "", "", "", "", ", today"];
  said.fill(", a day that counts", 2, 6);
  expect(l).toHaveAccessibleDescription(week.map((d, i) => d + said[i]).join(", "));
});

it("Days in a row off: no run in the name and no moon", async () => {
  renderApp("/", demo({ day: "normal", daysInARow: false }));
  const l = await screen.findByRole("link", { name: "Open Progress" });
  await waitFor(() => expect(marksOf(l)).toHaveLength(7));
  expect(marksOf(l)).toEqual([
    "counted",
    "missed",
    "counted",
    "counted",
    "counted",
    "counted",
    "today",
  ]);
});

it("the first day: the days before it are not missed days", async () => {
  renderApp("/", demo({ day: "first" }));
  const l = await screen.findByRole("link", { name: "Open Progress" });
  await waitFor(() => expect(marksOf(l)).toEqual(["today"]));
  expect(lettersOf(l)).toEqual(["", "", "", "", "", "", weekday(0)[0]]);
  expect(l).toHaveAccessibleDescription(`${weekday(0)}, today`);
});

it("the link stands before the days are read, and today changes once the day counts", async () => {
  const services = demo({ day: "normal" });
  const read = services.todayHistory;
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  let counts = false;
  services.todayHistory = async () => {
    await held;
    const history = await read();
    if (counts) history.marks[studyDayStart(Date.now())] = "counted";
    return history;
  };
  const page = renderApp("/", services);
  const l = await screen.findByRole("link", { name: "Open Progress" });
  expect(marksOf(l)).toEqual([]);
  answer();
  await waitFor(() => expect(marksOf(l).at(-1)).toBe("today"));
  counts = true;
  await page.hideAndShow();
  await waitFor(() => expect(marksOf(l).at(-1)).toBe("counted"));
});

it("on a day back, only the days that counted and today are there", async () => {
  const services = demo({ day: "back" });
  // The note about the lighthouse covers the page until it is read.
  await services.weatherNoteSeen();
  renderApp("/", services);
  const l = await screen.findByRole("link", { name: "Open Progress" });
  await waitFor(() => expect(marksOf(l)).toEqual(["today"]));
  expect(lettersOf(l).filter(Boolean)).toEqual([weekday(0)[0]]);
});

it("on a day back, no missed day shows before the day is read", async () => {
  const services = demo({ day: "back" });
  await services.weatherNoteSeen();
  const { today } = services;
  let answer = () => {};
  const held = new Promise<void>((done) => (answer = done));
  services.today = async (...args) => {
    await held;
    return today(...args);
  };
  const missed = vi.fn();
  const watch = new MutationObserver(() => {
    if (document.querySelector('[data-mark="missed"]')) missed();
  });
  watch.observe(document.body, { childList: true, subtree: true, attributes: true });
  renderApp("/", services);
  // One bar in the place of the marks while the day is read.
  await waitFor(() => expect(document.querySelector(".td-week-wait")).toBeVisible());
  expect(document.querySelector("[data-mark]")).toBeNull();
  answer();
  const l = await screen.findByRole("link", { name: "Open Progress" });
  await waitFor(() => expect(marksOf(l).at(-1)).toBe("today"));
  expect(marksOf(l)).not.toContain("missed");
  watch.disconnect();
  expect(missed).not.toHaveBeenCalled();
});
