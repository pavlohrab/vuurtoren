/** Tests for review fixes in the app. */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, renderHook, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";
import { useStableHandler } from "./useStableHandler.js";

function open(path: string, native = false) {
  const services = createMockServices({ latencyMs: 0, synced: true, native });
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

describe("accessibility and redraws", () => {
  it("the first Tab stop skips the sidebar to the page", async () => {
    const user = open("/");
    await screen.findByRole("heading", { level: 1, name: "Read" });
    await user.tab();
    const skip = document.activeElement as HTMLAnchorElement;
    expect(skip.tagName).toBe("A");
    expect(skip.getAttribute("href")).toBe("#content");
    expect(document.getElementById("content")?.tagName).toBe("MAIN");
  });

  it("a shelf under Your texts is a level-3 heading", async () => {
    open("/");
    expect(await screen.findByRole("heading", { level: 2, name: "Your texts" })).toBeVisible();
    const shelves = await screen.findAllByRole("heading", { level: 3 });
    expect(shelves.map((h) => h.textContent)).toContain("To read");
    expect(screen.queryByRole("heading", { level: 2, name: "To read" })).toBeNull();
  });

  it("card review has a page heading while cards show", async () => {
    open("/review", true);
    expect(await screen.findByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
  });

  it("a stable handler keeps its identity and runs the latest code", () => {
    const { result, rerender } = renderHook(({ n }) => useStableHandler(() => n), {
      initialProps: { n: 1 },
    });
    const first = result.current;
    rerender({ n: 2 });
    expect(result.current).toBe(first);
    expect(result.current()).toBe(2);
  });
});

/** Every dialog that confirms a loss (delete, replace, leave a timed exam). */
const CONFIRM_DIALOGS = [
  ["screens/Read.tsx", "Delete this text"],
  ["screens/Read.tsx", "Delete this shelf"],
  ["screens/courses/Courses.tsx", "Delete this course"],
  ["screens/import/SavedScans.tsx", "Delete this scan?"],
  ["screens/settings/DataSettings.tsx", "Replace your data with this backup?"],
  ["screens/exam/WritingSession.tsx", "Leave the timed exam?"],
] as const;

describe("dialogs that confirm a loss", () => {
  it.each(CONFIRM_DIALOGS)("%s: %s is an alert", (file, title) => {
    const source = readFileSync(`src/${file}`, "utf8");
    const dialog = source
      .split("<Dialog")
      .slice(1)
      .map((part) => part.slice(0, part.indexOf("</Dialog>")))
      .find((part) => part.includes(`title="${title}"`))!;
    expect(dialog).toMatch(/^\s+alert$/m);
    expect(dialog).toContain("data-dialog-cancel");
  });

  it.each([
    ["/", /^Menu of /, /^Delete…$/, "Delete this text"],
    ["/", "Shelf News", "Delete shelf…", "Delete this shelf"],
    ["/courses", "Menu of Nederlands voor beginners", "Delete course…", "Delete this course"],
  ] as const)("%s, from the menu %s: Cancel has the focus", async (path, menu, item, title) => {
    const services = createMockServices({ latencyMs: 0, synced: true });
    await services.createShelf("News", []);
    render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
    const user = userEvent.setup();
    await user.click((await screen.findAllByRole("button", { name: menu }))[0]!);
    await user.click(await screen.findByRole("menuitem", { name: item }));
    const dialog = await screen.findByRole("alertdialog", { name: title });
    const cancel = within(dialog).getByRole("button", { name: "Cancel" });
    await waitFor(() => expect(cancel).toHaveFocus());
    await user.keyboard("{Enter}");
    await waitFor(() => expect(screen.queryByRole("alertdialog")).toBeNull());
  });
});
