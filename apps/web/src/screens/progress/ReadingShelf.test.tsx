// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { TextListItem } from "../../services/types.js";
import { demo } from "../today/testKit.js";
import { ReadingShelf } from "./ReadingShelf.js";
import { renderSection } from "./testRender.js";

afterEach(() => {
  cleanup();
  localStorage.clear();
});

const text = (id: string, o: Partial<TextListItem>) =>
  ({
    id,
    title: id,
    sourceKind: "paste",
    wordCount: 600,
    lastSegment: 0,
    pages: 3,
    coverage: 0.9,
    createdAt: 1,
    ...o,
  }) as TextListItem;
const done = (id: string, finishedAt: number) => text(id, { finishedAt, readAt: finishedAt });
const show = (texts: TextListItem[]) =>
  renderSection(<ReadingShelf />, { ...demo(), listTexts: async () => texts });
const books = () => screen.getAllByRole("link").map((l) => [l.getAttribute("href"), l.textContent]);

describe("reading", () => {
  it("the text finished last and the text opened last", async () => {
    localStorage.setItem("vuurtoren-last-text", "bakker");
    show([done("oud", 1), done("texel", 2), text("bakker", { place: { segment: 0, char: 9 } })]);
    await screen.findByRole("heading", { name: "Reading" });
    expect(books()).toEqual([
      ["/read/texel", expect.stringMatching(/Finished$/)],
      ["/read/bakker", expect.stringMatching(/\d+ minutes? left$/)],
    ]);
  });

  it("a finished text is not shown twice", async () => {
    localStorage.setItem("vuurtoren-last-text", "texel");
    show([done("texel", 2)]);
    await screen.findByRole("heading", { name: "Reading" });
    expect(books()).toHaveLength(1);
  });

  it("without either the section is left out", async () => {
    show([text("new", {})]);
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByRole("heading", { name: "Reading" })).toBeNull();
  });

  it("texts that can't be read say so, with Try again", async () => {
    let fail = true;
    const services = demo();
    const read = vi.fn(async () => {
      if (fail) throw new Error("no");
      return [done("texel", 2)];
    });
    renderSection(<ReadingShelf />, { ...services, listTexts: read });
    expect(await screen.findByRole("button", { name: "Try again" })).toBeVisible();
    expect(screen.getByText("Your texts could not be loaded.")).toBeVisible();
    await new Promise((r) => setTimeout(r, 100));
    expect(read.mock.calls.length).toBeLessThan(3);
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(books()).toHaveLength(1));
  });
});
