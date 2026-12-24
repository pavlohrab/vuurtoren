/** The one-line notes above the lesson card. */
import { QueryClient } from "@tanstack/react-query";
import { act, cleanup, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_FEEL, writeFeel } from "../../practice/feel.js";
import { clearDegraded, reportDegraded } from "../../services/degraded.js";
import { notesOf } from "./notes.js";
import { demo, renderApp } from "./testKit.js";

afterEach(() => {
  clearDegraded("sync");
  vi.unstubAllGlobals();
  localStorage.clear();
});

const stop = (at = new Date(2026, 11, 23, 10, 42).getTime()) =>
  act(() => reportDegraded("sync", "why it stopped", undefined, at, { stopped: true }));

const line = () => document.querySelector(".sync-stopped-line");

describe("sync stopped", () => {
  it("shows its line on Words and not in the reader", async () => {
    stop();
    renderApp("/words", demo());
    // Words says it itself, under its title.
    const button = await screen.findByRole(
      "button",
      { name: "Open Your devices" },
      { timeout: 8000 },
    );
    expect(button.parentElement).toHaveTextContent("why it stopped");
    cleanup();
    const services = demo();
    const [text] = await services.listTexts();
    renderApp(`/read/${text!.id}`, services);
    await screen.findAllByRole("button");
    expect(line()).toBeNull();
  });
});

const all = {
  stoppedAt: 1,
  newer: true,
  upgrade: true,
  minutes: 20 as const,
  postcard: true,
  iphone: true,
};

it("the sync line first, then the newer line, then one more", () => {
  expect(notesOf(all)).toEqual(["stopped", "newer", "upgrade"]);
  const none = { ...all, stoppedAt: null, newer: false, upgrade: false };
  expect(notesOf(none)).toEqual(["minutes"]);
  expect(notesOf({ ...none, minutes: null, postcard: false })).toEqual(["iphone"]);
});

const BOOK = /Your book is under Continue reading/;
const MINUTES = /Vuurtoren now asks for minutes a day/;
const close = async (text: RegExp) => {
  const box = (await screen.findByText(text)).closest<HTMLElement>('[role="status"]')!;
  await userEvent.click(within(box).getByRole("button", { name: "Close" }));
  await waitFor(() => expect(screen.queryByText(text)).toBeNull());
};
/** Carried over from 0.4.x: the note on minutes is open until it is seen. */
function carried() {
  let seen = false;
  const services = demo();
  return {
    ...services,
    minutesNotice: async () => (seen ? null : (20 as const)),
    minutesNoticeSeen: vi.fn(async () => void (seen = true)),
  };
}

describe("the lines after an update", () => {
  it("closed once, gone for good, and no other takes its place this visit", async () => {
    const services = carried();
    renderApp("/", services);
    await close(BOOK);
    expect(screen.queryByText(MINUTES)).toBeNull();
    cleanup();
    renderApp("/", services);
    expect(await screen.findByText(MINUTES)).toHaveTextContent("Yours is set to 20 minutes.");
    expect(screen.queryByText(BOOK)).toBeNull();
    expect(screen.getByRole("link", { name: "Settings → Cards and new words" })).toHaveAttribute(
      "href",
      "/settings?section=words",
    );
  });

  it("the minutes line closed is seen, and the settings are read again", async () => {
    localStorage.setItem("vuurtoren.note050", "seen");
    const services = carried();
    renderApp("/", services);
    await screen.findByText(MINUTES);
    const again = vi.spyOn(QueryClient.prototype, "invalidateQueries");
    await close(MINUTES);
    expect(services.minutesNoticeSeen).toHaveBeenCalledOnce();
    await waitFor(() => expect(again).toHaveBeenCalledWith({ queryKey: ["settings"] }));
    again.mockRestore();
  });
});

describe("sync stopped on Today", () => {
  const LINE = /Sync stopped at 10:42\. What you do is saved on this (phone|computer)\./;

  it("says since when, has the way to Your devices, and goes when a sync works", async () => {
    localStorage.setItem("vuurtoren.note050", "seen");
    stop();
    const { history } = renderApp("/", demo());
    const box = (await screen.findByText(LINE)).closest<HTMLElement>('[role="status"]')!;
    expect(box).toHaveTextContent("on this computer");
    expect(document.querySelector(".sync-stopped-line")).toBeNull();
    act(() => clearDegraded("sync"));
    expect(screen.queryByText(LINE)).toBeNull();
    stop();
    await userEvent.click(screen.getByRole("button", { name: "Open Your devices" }));
    await waitFor(() => expect(history.location.search).toContain("section=devices"));
  });

  const card = () => screen.findByRole("link", { name: "Start lesson" });
  const under = (a: Element, b: Element) =>
    !!(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("that comes after the card goes under it and stays there", async () => {
    localStorage.setItem("vuurtoren.note050", "seen");
    renderApp("/", demo());
    const start = await card();
    stop();
    expect(under(start, screen.getByText(LINE))).toBe(true);
    act(() => clearDegraded("sync"));
    stop();
    expect(under(start, screen.getByText(LINE))).toBe(true);
  });

  it("at the top that goes away leaves its place", async () => {
    localStorage.setItem("vuurtoren.note050", "seen");
    stop();
    renderApp("/", demo());
    const start = await card();
    expect(under(screen.getByText(LINE), start)).toBe(true);
    expect(document.querySelector(".td-held")).toBeNull();
    act(() => clearDegraded("sync"));
    expect(document.querySelector(".td-held")).not.toBeNull();
  });
});

describe("a note that is closed", () => {
  afterEach(() => void delete (Element.prototype as Partial<Element>).animate);
  const watch = () => {
    const played: { el: Element; frames: Keyframe[] }[] = [];
    Element.prototype.animate = function (this: Element, frames: Keyframe[]) {
      played.push({ el: this, frames });
      return { finished: new Promise<never>(() => {}), finish() {}, pause() {} };
    } as unknown as Element["animate"];
    return played;
  };

  it("fades over the page like the postcard, and changes no height", async () => {
    renderApp("/", demo());
    await screen.findByText(BOOK);
    const played = watch();
    // The one that leaves stays until its fade is over, which this stand-in never says.
    await userEvent.click(screen.getByRole("button", { name: "Close" }));
    const note = played.filter((p) => p.el.classList.contains("td-leaves"));
    expect(note.map((p) => p.frames)).toEqual([[{ opacity: 1 }, { opacity: 0 }]]);
    expect(played.flatMap((p) => p.frames).some((f) => "height" in f)).toBe(false);
  });

  it("is gone at once with Movement off", async () => {
    writeFeel({ ...DEFAULT_FEEL, movement: false });
    renderApp("/", demo());
    const played = watch();
    await close(BOOK);
    expect(played).toEqual([]);
    expect(document.querySelector(".td-leaves")).toBeNull();
  });
});

it("the card waits for the notes", async () => {
  const services = demo();
  const minutesNotice = vi.fn(() => new Promise<never>(() => {}));
  renderApp("/", { ...services, minutesNotice });
  await screen.findByRole("link", { name: /Your mistakes this week/ });
  expect(screen.queryByRole("link", { name: "Start lesson" })).toBeNull();
});

it("after Close on a note the focus is on the page's title", async () => {
  renderApp("/", demo());
  await close(BOOK);
  expect(screen.getByRole("heading", { level: 1, name: "Today" })).toHaveFocus();
});
