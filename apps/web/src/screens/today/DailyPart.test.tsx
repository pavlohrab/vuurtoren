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
const heading = () => screen.queryByRole("heading", { name: /^Today's (story|news)/ });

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

  it("names an older story by its date", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    const { story } = await shelf(0, { date: "2026-12-01" });
    renderApp("/", giving([story]));
    const book = await button(await part("Today's story"), /De kat van Sem/);
    expect(book).toHaveTextContent(dayMonth("2026-12-01"));
    expect(book).not.toHaveTextContent("Today's story");
  });

  it("with only news says Today's news", async () => {
    const { items } = await shelf(1);
    renderApp("/", giving(items));
    expect(await button(await part("Today's news"), /Bericht 1/)).toBeVisible();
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
    const never = () => new Promise<ShelfEntry[]>(() => {});
    renderApp("/", day({ todayShelf: never }));
    await screen.findByRole("link", { name: "Start lesson" });
    expect(document.querySelector(".dp[aria-hidden]")).not.toBeNull();
    expect(heading()).toBeNull();
    cleanup();
    localStorage.setItem("vuurtoren.today.noShelf", "1");
    renderApp("/", day({ todayShelf: never }));
    await screen.findByRole("link", { name: "Start lesson" });
    expect(document.querySelector(".dp")).toBeNull();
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
