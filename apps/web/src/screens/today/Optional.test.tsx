import { cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { dayMonth } from "../../format.js";
import type { AppServices } from "../../services/types.js";
import { layout } from "../../shell/testLayout.js";
import { readPrefs, writePrefs } from "../reader/readerPrefs.js";
import { demo, renderApp } from "./testKit.js";

// A computer leaves out two of its parts (TodayComputer.test.tsx).
beforeEach(() => layout("phone"));
afterEach(() => {
  vi.unstubAllGlobals();
  cleanup();
  localStorage.clear();
  vi.useRealTimers();
});

const day = (patch: Partial<AppServices> = {}) => ({ ...demo({ day: "normal" }), ...patch });
const optional = () => screen.findByRole("region", { name: "Optional" });
const cover = (o: HTMLElement, name: RegExp) => within(o).findByRole("button", { name });
const NONE = { met: null, mistakes: null, more: null, topics: [] };

describe("Today, Optional", () => {
  it("covers, slips and the last part", async () => {
    renderApp("/", day());
    const o = await optional();
    const story = await cover(o, /De kat van Sem/);
    expect(story).toHaveTextContent("Today's story");
    expect(story).toHaveTextContent("A2 90 words, you know 96%");
    const news = await cover(o, /Nieuwe brug in Utrecht/);
    expect(news).toHaveTextContent("News");
    expect(news).toHaveTextContent(/Polderkrant, \d+ words, you know 93%/);
    const links = within(o).getAllByRole("link");
    expect(links.map((l) => l.textContent?.match(/^[A-Z][a-z]+( [a-z]+)*/)?.[0])).toHaveLength(5);
    const met = within(o).getByRole("link", { name: /Words you met while reading/ });
    const to = new URL(met.getAttribute("href")!, "http://x");
    expect(to.pathname).toBe("/practice");
    expect([...to.searchParams.keys()].sort()).toEqual(["from", "start", "words"]);
    expect(within(o).getByRole("link", { name: /Your mistakes this week/ })).toBeVisible();
    const more = within(o).getByRole("link", { name: /More new words \+10/ });
    const lesson = new URL(more.getAttribute("href")!, "http://x");
    expect(lesson.pathname).toBe("/lesson");
    expect([...lesson.searchParams.keys()].sort()).toEqual(["from", "more"]);
    expect(within(o).getByRole("link", { name: /Grammar, \d+% right/ })).toHaveAttribute(
      "href",
      expect.stringContaining("/grammar/"),
    );
    expect(within(o).getByRole("link", { name: /Exam.*Lezen/ })).toHaveAttribute(
      "href",
      "/exam/lezen",
    );
    expect(o.querySelector(".k-btn--primary")).toBeNull();
  });

  it("no words to meet: the slip is gone", async () => {
    renderApp("/", day({ slips: async () => NONE, lastPart: async () => ({ kind: "talk" }) }));
    const o = await optional();
    expect(await within(o).findByRole("link", { name: "Talk" })).toBeVisible();
    expect(within(o).queryByText("Words you met while reading")).toBeNull();
  });

  it("nothing at all: no Optional", async () => {
    const services = day({
      slips: async () => NONE,
      lastPart: async () => null,
      todayShelf: async () => [],
    });
    const shelf = vi.spyOn(services, "todayShelf");
    renderApp("/", services);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(shelf).toHaveResolved());
    await waitFor(() => expect(screen.queryByRole("region", { name: "Optional" })).toBeNull());
  });

  it("asks for the slips only after the day is known", async () => {
    let give!: () => void;
    const held = new Promise<void>((done) => (give = done));
    const services = day();
    const today = services.today.bind(services);
    const slips = vi.spyOn(services, "slips");
    renderApp("/", Object.assign(services, { today: async () => (await held, today()) }));
    await screen.findByRole("heading", { level: 1 });
    expect(slips).not.toHaveBeenCalled();
    give();
    await waitFor(() => expect(slips).toHaveBeenCalled());
  });

  it("a finished day has no More new words", async () => {
    renderApp("/", demo({ day: "done" }));
    const o = await optional();
    await within(o).findByRole("link", { name: /Your mistakes this week/ });
    expect(within(o).queryByRole("link", { name: /More new words/ })).toBeNull();
  });

  it("a slow story does not hold back the slips", async () => {
    renderApp("/", day({ todayShelf: () => new Promise(() => {}) }));
    const o = await optional();
    expect(await within(o).findByRole("link", { name: /Your mistakes this week/ })).toBeVisible();
  });

  it("a story that fails leaves the slips", async () => {
    renderApp("/", day({ todayShelf: async () => Promise.reject(new Error("no")) }));
    const o = await optional();
    expect(await within(o).findByRole("link", { name: /Your mistakes this week/ })).toBeVisible();
    await waitFor(() => expect(o.querySelector(".opt-shelf")).toBeNull());
  });

  it("opens a daily text once when pressed twice, and says it is in your texts", async () => {
    const services = day();
    const open = vi.spyOn(services, "openNews");
    const { history } = renderApp("/", services);
    const news = await cover(await optional(), /Nieuwe brug in Utrecht/);
    await userEvent.dblClick(news);
    await waitFor(() => expect(history.location.pathname).toMatch(/^\/read\//));
    expect(open).toHaveBeenCalledTimes(1);
    history.push("/");
    await waitFor(async () =>
      expect(await cover(await optional(), /Nieuwe brug in Utrecht/)).toHaveTextContent(
        "In your texts",
      ),
    );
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
    const story = await cover(await optional(), /De kat van Sem/);
    await waitFor(() =>
      expect(story.querySelector(".opt-cover img")).toHaveAttribute("src", "blob:own"),
    );
    expect(story.querySelector(".lib-cover-artwork")).toBeNull();
    vi.unstubAllGlobals();
  });

  it("says why a daily text can't open, and the page stays (T29)", async () => {
    const { history } = renderApp(
      "/",
      day({
        openNews: async () => {
          throw new Error("The news file is gone.");
        },
      }),
    );
    await userEvent.click(await cover(await optional(), /Nieuwe brug in Utrecht/));
    expect(await screen.findByText("Could not open it")).toBeVisible();
    expect(screen.getByText("The news file is gone.")).toBeVisible();
    expect(history.location.pathname).toBe("/");
  });

  it("shows no story while the shelf is read for the level, then that one (T30)", async () => {
    let give!: () => void;
    const held = new Promise<void>((done) => (give = done));
    const services = day();
    const shelf = services.todayShelf.bind(services);
    services.todayShelf = async () => (await held, shelf());
    renderApp("/", services);
    const o = await optional();
    expect(within(o).queryByText("De kat van Sem")).toBeNull();
    give();
    expect(await cover(o, /De kat van Sem/)).toBeVisible();
  });

  it("names an older day's story by its date (T31)", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 3, 12));
    const services = day();
    const fetched = await services.todayShelf();
    services.todayShelf = async () => fetched.map((e) => ({ ...e, date: "2026-12-01" }));
    renderApp("/", services);
    const story = await cover(await optional(), /De kat van Sem/);
    expect(story).toHaveTextContent(dayMonth("2026-12-01"));
    expect(story).not.toHaveTextContent("Today's story");
  });

  it("with Daily off, shows no cover and asks for none (T32)", async () => {
    writePrefs({ ...readPrefs(), daily: false });
    const services = day();
    const shelf = vi.spyOn(services, "todayShelf");
    renderApp("/", services);
    const o = await optional();
    await within(o).findByRole("link", { name: /Your mistakes this week/ });
    expect(shelf).not.toHaveBeenCalled();
    expect(o.querySelector(".opt-shelf")).toBeNull();
  });
});

it("asks for the texts again when the page shows again", async () => {
  const services = demo({ day: "normal" });
  const todayShelf = vi.fn(services.todayShelf);
  const app = renderApp("/", { ...services, todayShelf });
  await screen.findByRole("link", { name: "Start lesson" });
  await waitFor(() => expect(todayShelf).toHaveBeenCalled());
  const asked = todayShelf.mock.calls.length;
  await app.hideAndShow();
  await waitFor(() => expect(todayShelf.mock.calls.length).toBeGreaterThan(asked));
});

it("on a day with nothing only the card offers new words", async () => {
  renderApp("/", demo({ day: "none" }));
  expect(await screen.findByRole("link", { name: /Learn 10 new words/ })).toBeVisible();
  await screen.findByRole("region", { name: "Optional" });
  expect(screen.queryByRole("link", { name: /More new words/ })).toBeNull();
});
