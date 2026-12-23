/** Monday's postcard: once for each week, true numbers, and a back that is hidden until it is turned. */
import { studyDayStart } from "@app/core";
import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Postcard } from "./Postcard.js";
import { postcardClosed } from "./usePostcard.js";
import { demo, renderApp } from "./testKit.js";

const at = (month: number, day: number) => new Date(2026, month, day, 4).getTime();
const card = {
  from: at(11, 7),
  to: at(11, 13),
  days: 6,
  words: 1212,
  finished: 1,
  sentence: { text: "In het dorp is maar één bakker.", title: "De laatste bakker" },
};
const TITLE = "Your week in Dutch";
const region = () => screen.getByRole("region", { name: TITLE });
const start = () => screen.findByRole("link", { name: "Start lesson" });
/** A new start of the app on the same device. */
const reopen = (services = demo({ day: "monday" })) => {
  cleanup();
  postcardClosed();
  return renderApp("/", services);
};

beforeEach(() => localStorage.setItem("vuurtoren.note050", "seen"));
afterEach(() => {
  postcardClosed();
  localStorage.clear();
});

describe("the card", () => {
  it("has the dates, the numbers and the sentence", async () => {
    render(<Postcard card={card} onClose={vi.fn()} />);
    expect(region()).toHaveTextContent("7 to 13 December");
    expect(region()).toHaveTextContent("6days that count1,212words practiced1story finished");
    const back = document.querySelector<HTMLElement>(".pc-back")!;
    const front = document.querySelector<HTMLElement>(".pc-front")!;
    const hidden = () => [front, back].map((side) => side.hasAttribute("inert"));
    expect(hidden()).toEqual([false, true]);
    await userEvent.click(screen.getByRole("button", { name: "Turn the card" }));
    expect(hidden()).toEqual([true, false]);
    expect(within(back).getByText(card.sentence.text)).toHaveAttribute("lang", "nl");
    expect(within(back).getByRole("button", { name: "Turn it back" })).toHaveFocus();
    await userEvent.click(within(back).getByRole("button", { name: "Turn it back" }));
    expect(screen.getByRole("button", { name: "Turn the card" })).toHaveFocus();
  });

  it("no sentence: no way to turn it", () => {
    render(<Postcard card={{ ...card, sentence: null, finished: 0 }} onClose={vi.fn()} />);
    expect(screen.queryByRole("button", { name: /Turn/ })).toBeNull();
    expect(screen.queryByText(/finished/)).toBeNull();
    expect(document.querySelector(".pc-back")).toBeNull();
  });

  it("one day, one word", () => {
    render(<Postcard card={{ ...card, days: 1, words: 1, finished: 1 }} onClose={vi.fn()} />);
    expect(region()).toHaveTextContent("1day that counts1word practiced1story finished");
  });

  it("a week over two months, and a first week that begins on a Thursday", () => {
    render(<Postcard card={{ ...card, from: at(10, 30), to: at(11, 6) }} onClose={vi.fn()} />);
    expect(region()).toHaveTextContent("30 November to 6 December");
    cleanup();
    const from = at(11, 10);
    const marks = { [from]: "counted", [at(11, 13)]: "free" } as const;
    render(<Postcard card={{ ...card, from }} marks={marks} onClose={vi.fn()} />);
    expect(region()).toHaveTextContent("10 to 13 December");
    const suns = [...document.querySelectorAll("[data-mark]")].map((s) =>
      s.getAttribute("data-mark"),
    );
    expect(suns).toEqual(["counted", "missed", "missed", "free"]);
  });
});

describe("on Today", () => {
  it("stands over the lesson, closes for good, and gives the focus to the title", async () => {
    renderApp("/", demo({ day: "monday" }));
    const go = await start();
    expect(region()).toHaveTextContent("6days that count212words practiced1story finished");
    expect(region().compareDocumentPosition(go) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(screen.getByRole("button", { name: /Turn the card/ }));
    expect(screen.getByText("A sentence you read this week")).toBeVisible();
    await userEvent.click(screen.getAllByRole("button", { name: "Close the postcard" }).at(-1)!);
    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
    expect(screen.getByRole("heading", { level: 1, name: "Today" })).toHaveFocus();
    reopen();
    await start();
    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it("stays while the app is open, comes once, and again in another week", async () => {
    const { history } = renderApp("/", demo({ day: "monday" }));
    await screen.findByText(TITLE);
    history.push("/library");
    await screen.findByRole("heading", { level: 1, name: "Library" });
    history.push("/");
    await screen.findByText(TITLE);
    reopen();
    await start();
    expect(screen.queryByText(TITLE)).toBeNull();
    localStorage.setItem("vuurtoren.postcard", "2026-11-30");
    reopen();
    expect(await screen.findByText(TITLE)).toBeVisible();
  });

  it("asks for the week before this one, from Monday", async () => {
    const services = demo({ day: "monday" });
    const weekPostcard = vi.fn(services.weekPostcard);
    renderApp("/", { ...services, weekPostcard });
    await screen.findByText(TITLE);
    const [week] = weekPostcard.mock.calls[0]!;
    expect(new Date(week).getDay()).toBe(1);
    const ago = Math.round((studyDayStart(Date.now()) - week) / 86_400_000);
    expect(ago).toBeGreaterThanOrEqual(7);
    expect(ago).toBeLessThan(14);
  });

  it("waits for another open when a note stands", async () => {
    localStorage.removeItem("vuurtoren.note050");
    renderApp("/", demo({ day: "monday" }));
    await screen.findByText(/Your book is under Continue reading/);
    await start();
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(localStorage.getItem("vuurtoren.postcard")).toBeNull();
    localStorage.setItem("vuurtoren.note050", "seen");
    reopen();
    expect(await screen.findByText(TITLE)).toBeVisible();
  });

  it("not beside the note about the weather", async () => {
    const services = demo({ day: "monday" });
    const weather = async () => ({ stage: 1, lit: false, days: 5, note: true }) as const;
    renderApp("/", { ...services, weather });
    await screen.findByRole("dialog", { name: /While you were away/ });
    expect(screen.queryByText(TITLE)).toBeNull();
    expect(localStorage.getItem("vuurtoren.postcard")).toBeNull();
  });

  it("a card that comes late waits for the next open, and holds nothing up", async () => {
    renderApp("/", {
      ...demo({ day: "monday" }),
      weekPostcard: () => new Promise<never>(() => {}),
    });
    await start();
    expect(localStorage.getItem("vuurtoren.postcard")).toBeNull();
  });

  it("never for a week without practice", async () => {
    renderApp("/", demo({ day: "normal" }));
    await start();
    expect(screen.queryByText(TITLE)).toBeNull();
  });
});
