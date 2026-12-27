/** The beam when Mix flashcards and exercises is switched in the middle of a day. */
import { cleanup, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { piecesOf } from "../../todayText.js";
import { demo, renderApp } from "./testKit.js";

beforeEach(() => localStorage.setItem("vuurtoren.note050", "seen"));
afterEach(() => {
  cleanup();
  localStorage.clear();
  sessionStorage.clear();
});

type Demo = ReturnType<typeof demo>;
const review = async (s: Demo, n: number) => {
  const { cards } = await s.reviewQueue();
  for (const c of cards.slice(0, n)) await s.answerReview(c.cardId, 3, 1000);
};

const fills = () =>
  [...document.querySelectorAll<HTMLElement>(".td-beam-fill")].map((el) =>
    Number(el.style.getPropertyValue("--f")),
  );
const cone = () => document.querySelector<HTMLElement>(".td-beam-cone")!.style.width;
/** The share of the track that the cone of light reaches. */
const coneShare = () => Number(/([\d.]+)%/.exec(cone())![1]) / 100;

/**
 * Card, count, list and beam say the same day. `done` of each row of the list, as it should be.
 */
async function agrees(s: Demo, done: number[]) {
  const view = (await s.today())!;
  const pieces = piecesOf(view.parts);
  expect(pieces.map((p) => p.done)).toEqual(done);
  const all = done.reduce((a, n) => a + n, 0);
  const count = `${all} of ${view.progress.total} done`;
  await waitFor(() => expect(screen.getByRole("button", { name: count })).toBeVisible());
  const button = screen.getByRole("button", { name: count });
  if (button.getAttribute("aria-expanded") !== "true") await userEvent.click(button);

  const rows = [...document.querySelectorAll(".td-step")];
  expect(rows).toHaveLength(pieces.length);
  rows.forEach((row, i) => {
    const { done: d, total } = pieces[i]!;
    const line = row.querySelector("div > span")!.textContent!;
    if (d >= total) expect(line).toBe(`All ${total} done`);
    else if (d > 0) expect(line).toBe(`${d} of ${total} done`);
    else expect(line).not.toMatch(/done/);
  });

  // Each segment is filled by its own row, so the filled items are the count's.
  expect(fills()).toHaveLength(pieces.length);
  fills().forEach((f, i) => expect(f).toBeCloseTo(pieces[i]!.done / pieces[i]!.total, 10));
  const items = fills().reduce((a, f, i) => a + f * pieces[i]!.total, 0);
  expect(items).toBeCloseTo(view.progress.done, 8);

  // The card names what is left of the first open row.
  const open = pieces.find((p) => p.done < p.total)!;
  const line = document.querySelector(".td-plate .td-line")!.textContent!;
  const said = line.replace(/About \d+ minutes?( left)?/, "").match(/\d+/g)!;
  expect(said.reduce((a, n) => a + Number(n), 0)).toBe(open.total - open.done);
}

describe("the beam after a switch in the middle of a day", () => {
  it("off, on and off again, with 45 flashcards done", async () => {
    const s = demo({ day: "normal" });
    await review(s, 45);
    const app = renderApp("/", s);
    await screen.findByRole("heading", { level: 2, name: "Flashcards" });
    await agrees(s, [45, 0]);
    const plain = [fills(), cone()];

    await s.saveSettings({ mixRounds: true });
    await app.hideAndShow();
    await agrees(s, [20, 20, 5]);
    expect((await s.today())!.parts.map((p) => [p.done, p.total])).toEqual([
      [20, 20],
      [0, 4],
      [20, 20],
      [0, 3],
      [5, 19],
      [0, 6],
    ]);
    expect(fills()).toEqual([20 / 24, 20 / 23, 5 / 25]);

    await s.saveSettings({ mixRounds: false });
    await app.hideAndShow();
    await agrees(s, [45, 0]);
    expect([fills(), cone()]).toEqual(plain);
  });

  it("off in the middle of a round, and on again", async () => {
    const s = demo({ day: "normal" });
    await s.saveSettings({ mixRounds: true });
    await review(s, 20);
    s.finishDayLesson!((await s.startToday())!.lesson.index);
    await review(s, 10);
    const app = renderApp("/", s);
    await screen.findByRole("heading", { level: 2, name: "Flashcards" });
    await agrees(s, [24, 10, 0]);
    const mixed = [fills(), cone()];

    await s.saveSettings({ mixRounds: false });
    await app.hideAndShow();
    // The lesson's four exercises stay, after the flashcards that are still open.
    await agrees(s, [30, 4]);
    expect(fills()).toEqual([30 / 59, 4 / 13]);

    await s.saveSettings({ mixRounds: true });
    await app.hideAndShow();
    await agrees(s, [24, 10, 0]);
    expect([fills(), cone()]).toEqual(mixed);
  });

  it("the cone of light ends at the first open segment", async () => {
    const s = demo({ day: "normal" });
    await review(s, 45);
    renderApp("/", s);
    await screen.findByRole("heading", { level: 2, name: "Flashcards" });
    const flashcards = coneShare();
    cleanup();

    await s.saveSettings({ mixRounds: true });
    renderApp("/", s);
    await screen.findByRole("heading", { level: 2, name: "Lesson" });
    // Only the first round, 20 of its 24, though later rounds have work too.
    const [first] = piecesOf((await s.today())!.parts);
    const all = piecesOf((await s.today())!.parts).reduce((a, p) => a + p.seconds, 0);
    expect(coneShare()).toBeCloseTo((first!.seconds * (20 / 24)) / all, 3);
    expect(coneShare()).toBeLessThan(flashcards);
  });
});
