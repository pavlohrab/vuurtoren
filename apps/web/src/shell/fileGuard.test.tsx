/** A file let go where no page takes it: the browser must not open it in the place of the app. */
import { createMemoryHistory } from "@tanstack/react-router";
import { cleanup, createEvent, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";

afterEach(() => {
  cleanup();
  for (const j of textImports.list()) textImports.remove(j.id);
  localStorage.clear();
  sessionStorage.clear();
});

const show = (path: string, patch: Partial<AppServices> = {}) =>
  render(
    <App
      services={{ ...createMockServices({ latencyMs: 0 }), ...patch }}
      history={createMemoryHistory({ initialEntries: [path] })}
    />,
  );
const pdf = new File(["%PDF"], "les.pdf", { type: "application/pdf" });

/** A file, or what a page drags itself, over `at` and let go: who stopped it, and the sign shown. */
function drop(at: Element, files: File[], data: Record<string, string> = {}) {
  const dataTransfer = {
    files,
    types: [...(files.length ? ["Files"] : []), ...Object.keys(data)],
    getData: (k: string) => data[k] ?? "",
    dropEffect: "unset",
  };
  const over = createEvent.dragOver(at, { dataTransfer });
  fireEvent(at, over);
  const sign = dataTransfer.dropEffect;
  const release = createEvent.drop(at, { dataTransfer });
  fireEvent(at, release);
  return { over: over.defaultPrevented, drop: release.defaultPrevented, sign };
}
const STOPPED = { over: true, drop: true, sign: "none" };

describe("a file dropped where nothing takes it", () => {
  it("is stopped on a page and on its menus", async () => {
    show("/library");
    const shelf = await screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
    expect(drop(shelf, [pdf])).toEqual(STOPPED);
    expect(drop(document.body, [pdf])).toEqual(STOPPED);
  });

  it("is stopped on the check screen, which stays", async () => {
    show("/import");
    await screen.findByRole("textbox");
    void textImports
      .start({ kind: "pdf", file: pdf }, async (_i, { review }) => {
        await review({ text: "De brug.", pages: [{ n: 1 }], flags: [] });
        return "t1";
      })
      .done.catch(() => {});
    const title = await screen.findByRole("heading", { name: "Check the text" });
    expect(drop(title, [pdf])).toEqual(STOPPED);
    expect(title).toBeVisible();
  });

  it("is stopped before the app has its menus", async () => {
    show("/welcome", { languageProfile: async () => null });
    await screen.findAllByRole("button");
    expect(drop(document.body, [pdf])).toEqual(STOPPED);
  });
});

describe("a drop that is taken", () => {
  it("Add text takes the file, with the sign of a copy", async () => {
    show("/import");
    await screen.findByRole("textbox");
    expect(drop(document.body, [pdf])).toEqual({ over: true, drop: true, sign: "copy" });
    expect(await screen.findByRole("heading", { name: "les.pdf" })).toBeVisible();
  });

  it("a course pack is read", async () => {
    const { json } = await createMockServices({ latencyMs: 0 }).exportCoursePack(
      "demo-course",
      "full",
    );
    show("/courses/import?tab=pack");
    const choose = await screen.findByRole("button", { name: "Choose or drop a course pack" });
    const pack = new File([json], "x.vuurtoren-course.json", { type: "application/json" });
    expect(drop(choose, [pack]).sign).toBe("unset");
    expect(await screen.findByTestId("pack-counts")).toHaveTextContent(/4 units/);
  });

  it("a cover goes to a shelf, and nothing is stopped where no shelf is", async () => {
    show("/library");
    const shelf = await screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
    const cover = { "application/x-vuurtoren-texts": '["t-weer"]' };
    const chip = screen.getByRole("button", { name: /New shelf/ });
    expect(drop(chip, [], cover)).toEqual({ over: true, drop: true, sign: "move" });
    expect(await screen.findByRole("dialog", { name: "New shelf" })).toBeVisible();
    expect(drop(shelf, [], cover).over).toBe(false);
  });

  it("a field that takes a file of itself keeps it, as for a deck", async () => {
    show("/library");
    await screen.findByRole("region", { name: "To read" }, { timeout: 5000 });
    const input = document.body.appendChild(document.createElement("input"));
    input.type = "file";
    expect(drop(input, [pdf])).toEqual({ over: false, drop: false, sign: "unset" });
    input.remove();
  });
});
