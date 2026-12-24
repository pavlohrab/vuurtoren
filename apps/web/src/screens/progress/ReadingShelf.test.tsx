// @vitest-environment jsdom
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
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
});
