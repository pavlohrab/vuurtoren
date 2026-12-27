import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayMonth } from "../../format.js";
import type { ShelfEntry } from "../../services/todayTypes.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { readPrefs, writePrefs } from "../reader/readerPrefs.js";
import { demo, renderApp } from "./testKit.js";

beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const day = (patch: Partial<AppServices> = {}) => ({ ...demo({ day: "normal" }), ...patch });
const BOTH = "Today's story and news";
const part = (name = BOTH) => screen.findByRole("region", { name });
const button = (o: HTMLElement, name: RegExp) => within(o).findByRole("button", { name });
const heading = () => screen.queryByRole("heading", { name: /^(Today's|Latest) (story|news)/ });
const SHAPE = "vuurtoren.today.noShelf";
const never = () => new Promise<ShelfEntry[]>(() => {});
const waiting = async (stored: string | null) => {
  cleanup();
  if (stored !== null) localStorage.setItem(SHAPE, stored);
  renderApp("/", day({ todayShelf: never }));
  await screen.findByRole("link", { name: "Start lesson" });
  return document.querySelector<HTMLElement>(".dp");
};

/** The demo's shelf, with the story and `count` news items. */
async function shelf(count: number, patch: Partial<ShelfEntry> = {}) {
  const [story, news] = await demo({ day: "normal" }).todayShelf();
  const items = Array.from({ length: count }, (_, n) => ({
    ...news!,
    slug: `n${n + 1}`,
    title: `Bericht ${n + 1}`,
    words: 76,
    known: 0.88,
    sources: ["RTL Nieuws", "NU.nl", "RTL Nieuws"],
    ...patch,
  }));
  return { story: { ...story!, ...patch }, items };
}
const giving = (entries: ShelfEntry[]) => day({ todayShelf: async () => entries });

describe("Today's story and news", () => {
  it("has the story with its cover, then the news as rows", async () => {
    const { story, items } = await shelf(2);
    renderApp("/", giving([story, ...items]));
    const o = await part();
    const book = await button(o, /De kat van Sem/);
    expect(book).toHaveTextContent("Today's story, A2");
    expect(book).toHaveTextContent("90 words, you know 96%");
    expect(book.querySelector(".dp-cover .k-cover")).not.toBeNull();
    expect(await button(o, /Bericht 1/)).toHaveTextContent(
      "RTL Nieuws, NU.nl, 76 words, you know 88%",
    );
    expect(within(o).queryByRole("button", { name: /more news/ })).toBeNull();
  });

  it("shows three news items, and the rest in place after a press", async () => {
    const { story, items } = await shelf(5);
    renderApp("/", giving([story, ...items]));
    const o = await part();
    await button(o, /Bericht 3/);
    expect(within(o).queryByRole("button", { name: /Bericht 4/ })).toBeNull();
    await userEvent.click(await button(o, /^2 more news items$/));
    expect(await button(o, /Bericht 4/)).toHaveFocus();
    expect(within(o).getByRole("button", { name: /Bericht 5/ })).toBeVisible();
    expect(within(o).queryByRole("button", { name: /more news/ })).toBeNull();
  });

  it("says 1 more news item", async () => {
    const { story, items } = await shelf(4);
    renderApp("/", giving([story, ...items]));
    expect(await button(await part(), /^1 more news item$/)).toBeVisible();
  });

  it.each([
    ["Latest story and news", true, 1],
    ["Latest story", true, 0],
    ["Latest news", false, 1],
  ])("of an older day says %s, with the date on each", async (name, withStory, count) => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    const { story, items } = await shelf(count, { date: "2026-12-01" });
    renderApp("/", giving(withStory ? [story, ...items] : items));
    const o = await part(name);
    if (withStory) {
      const book = await button(o, /De kat van Sem/);
      expect(book).toHaveTextContent(dayMonth("2026-12-01"));
      expect(book).not.toHaveTextContent("Today's story");
    }
    if (count)
      expect(await button(o, /Bericht 1/)).toHaveTextContent(
        `${dayMonth("2026-12-01")}, RTL Nieuws, NU.nl, 76 words, you know 88%`,
      );
  });

  it("with only news of today says Today's news, with no date on them", async () => {
    const { items } = await shelf(1);
    renderApp("/", giving(items));
    const item = await button(await part("Today's news"), /Bericht 1/);
    expect(item).not.toHaveTextContent(dayMonth(items[0]!.date));
  });

  it.each([
    ["nothing", async (): Promise<ShelfEntry[]> => []],
    ["a failure", async (): Promise<ShelfEntry[]> => Promise.reject(new Error("no"))],
  ])("is not there with %s", async (_, todayShelf) => {
    const services = day({ todayShelf });
    const asked = vi.spyOn(services, "todayShelf");
    renderApp("/", services);
    await screen.findByRole("link", { name: "Start lesson" });
    await waitFor(() => expect(asked).toHaveBeenCalled());
    await waitFor(() => expect(document.querySelector(".dp")).toBeNull());
    expect(heading()).toBeNull();
  });

  it("keeps its room while it loads, unless the last time had none", async () => {
    const room = await waiting(null);
    expect(room).toHaveAttribute("aria-hidden");
    expect(heading()).toBeNull();
    expect(room!.querySelector(".dp-story .dp-cover")).not.toBeNull();
    expect(room!.querySelectorAll(".dp-list > li")).toHaveLength(3);
    expect(room!.querySelector(".dp-more")).toBeNull();
    // "1" is what an earlier version wrote for none.
    expect(await waiting("1")).toBeNull();
  });

  it.each([
    [true, 5, 3, true],
    [true, 0, 0, false],
    [false, 2, 2, false],
  ])(
    "keeps the shape of the last part: story %s, %i news",
    async (withStory, count, rows, more) => {
      const { story, items } = await shelf(count);
      renderApp("/", giving(withStory ? [story, ...items] : items));
      await screen.findByRole("region", { name: /^Today's/ });
      await waitFor(() => expect(localStorage.getItem(SHAPE)).not.toBeNull());
      const room = (await waiting(null))!;
      expect(room.querySelector(".dp-story") !== null).toBe(withStory);
      expect(room.hasAttribute("data-story")).toBe(withStory);
      expect(room.querySelectorAll(".dp-list > li")).toHaveLength(rows);
      expect(room.querySelector(".dp-more") !== null).toBe(more);
      expect(room.querySelector("button")).toBeNull();
    },
  );

  it.each([
    "{broken",
    "",
    "null",
    "5",
    "{}",
    '{"story":"yes","news":2}',
    '{"story":true,"news":"2"}',
  ])("with a stored shape of %j keeps the usual room", async (stored) => {
    const room = (await waiting(stored))!;
    expect(room.querySelector(".dp-story")).not.toBeNull();
    expect(room.querySelectorAll(".dp-list > li")).toHaveLength(3);
    expect(room.querySelector(".dp-more")).toBeNull();
  });

  it.each(['"300"', "-5", "0", "1e999"])("ignores a stored height of %s", async (height) => {
    const stored = `{"story":true,"news":2,"height":${height},"width":${window.innerWidth}}`;
    expect((await waiting(stored))!.style.height).toBe("");
  });

  it("has on a computer the computer's form while it loads", async () => {
    layout("computer");
    const room = (await waiting(null))!;
    expect(room).toHaveAttribute("data-desk");
    expect(room.querySelector(".dp-body > .dp-story")).not.toBeNull();
  });

  it("keeps the height of the last part, at the same window width", async () => {
    const shape = { story: true, news: 2, height: 321, width: window.innerWidth };
    expect((await waiting(JSON.stringify(shape)))!.style.height).toBe("321px");
    const other = { ...shape, width: window.innerWidth + 1 };
    expect((await waiting(JSON.stringify(other)))!.style.height).toBe("");
  });

  it("keeps the part and its room when reading it again fails", async () => {
    const services = demo({ day: "normal" });
    let fail = false;
    const todayShelf = vi.fn(async () => {
      if (fail) throw new Error("no");
      return services.todayShelf();
    });
    const app = renderApp("/", { ...services, todayShelf });
    await part();
    await waitFor(() => expect(localStorage.getItem(SHAPE)).not.toBeNull());
    const stored = localStorage.getItem(SHAPE);
    const asked = todayShelf.mock.calls.length;
    fail = true;
    await app.hideAndShow();
    await waitFor(() => expect(todayShelf.mock.calls.length).toBeGreaterThan(asked));
    await new Promise((done) => setTimeout(done, 50));
    expect(await part()).toBeVisible();
    expect(localStorage.getItem(SHAPE)).toBe(stored);
  });

  it("with Daily off, is not there and asks for nothing", async () => {
    writePrefs({ ...readPrefs(), daily: false });
    const services = day();
    const asked = vi.spyOn(services, "todayShelf");
    renderApp("/", services);
    await screen.findByRole("region", { name: "Optional" });
    expect(asked).not.toHaveBeenCalled();
    expect(document.querySelector(".dp")).toBeNull();
  });

  it("stands before Optional, which has no covers", async () => {
    renderApp("/", day());
    const o = await part();
    const optional = await screen.findByRole("region", { name: "Optional" });
    expect(o.compareDocumentPosition(optional)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(within(optional).queryByText("De kat van Sem")).toBeNull();
  });

  it("on a computer stands after Continue reading and before the part used last", async () => {
    layout("computer");
    renderApp("/", day());
    const o = await part();
    const last = await screen.findByRole("link", { name: /Exam.*Lezen/ });
    const reading = o.parentElement!.querySelector(".td-reading")!;
    expect(reading.compareDocumentPosition(o)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
    expect(o.compareDocumentPosition(last)).toBe(Node.DOCUMENT_POSITION_FOLLOWING);
  });

  it("opens a text once when pressed twice, and says it is in your texts", async () => {
    const services = day();
    const open = vi.spyOn(services, "openNews");
    const { history } = renderApp("/", services);
    await userEvent.dblClick(await button(await part(), /Nieuwe brug in Utrecht/));
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
    expect(open).toHaveBeenCalledTimes(1);
    history.push("/");
    await waitFor(async () =>
      expect(await button(await part(), /Nieuwe brug in Utrecht/)).toHaveTextContent(
        "In your texts",
      ),
    );
  });

  it("lets the others wait while one opens, and frees them after a failure", async () => {
    let fail!: () => void;
    const open = vi.fn(
      () => new Promise<string>((_, no) => (fail = () => no(new Error("The file is gone.")))),
    );
    renderApp("/", day({ openNews: open }));
    const o = await part();
    const story = await button(o, /De kat van Sem/);
    const news = await button(o, /Nieuwe brug in Utrecht/);
    await userEvent.click(news);
    await waitFor(() => expect(story).toHaveAttribute("aria-disabled", "true"));
    await userEvent.click(story);
    expect(open).toHaveBeenCalledTimes(1);
    fail();
    expect(await screen.findByText("Could not open it")).toBeVisible();
    await waitFor(() => expect(story).not.toHaveAttribute("aria-disabled"));
    await userEvent.click(story);
    expect(open).toHaveBeenCalledTimes(2);
  });

  it("a story whose cover you chose shows that picture, and keeps its name", async () => {
    vi.stubGlobal("URL", Object.assign(URL, { createObjectURL: () => "blob:own" }));
    const services = day();
    for (const s of (await services.newsShelf())[0]!.stories)
      await services.setTextCover(
        await services.openNews(s.date, s.slug),
        new Blob(["x"], { type: "image/png" }),
      );
    renderApp("/", services);
    const story = await button(await part(), /De kat van Sem/);
    await waitFor(() =>
      expect(story.querySelector(".dp-cover img")).toHaveAttribute("src", "blob:own"),
    );
    expect(story.querySelector(".lib-cover-artwork")).toBeNull();
  });

  it("asks again when the page shows again", async () => {
    const services = demo({ day: "normal" });
    const todayShelf = vi.fn(services.todayShelf);
    const app = renderApp("/", { ...services, todayShelf });
    await screen.findByRole("link", { name: "Start lesson" });
    await waitFor(() => expect(todayShelf).toHaveBeenCalled());
    const asked = todayShelf.mock.calls.length;
    await app.hideAndShow();
    await waitFor(() => expect(todayShelf.mock.calls.length).toBeGreaterThan(asked));
  });
});
