/** Tests for the 3 Dec review fixes in the app (U7, U9, U10, P1). */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, renderHook, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";
import { useStableHandler } from "./useStableHandler.js";

function open(path: string, native = false) {
  const services = createMockServices({ latencyMs: 0, synced: true, native });
  render(<App services={services} history={createMemoryHistory({ initialEntries: [path] })} />);
  return userEvent.setup();
}

describe("3 Dec review", () => {
  it("U7: the first Tab stop skips the sidebar to the page", async () => {
    const user = open("/");
    await screen.findByRole("heading", { level: 1, name: "Read" });
    await user.tab();
    const skip = document.activeElement as HTMLAnchorElement;
    expect(skip.tagName).toBe("A");
    expect(skip.getAttribute("href")).toBe("#content");
    expect(document.getElementById("content")?.tagName).toBe("MAIN");
  });

  it("U9: a shelf under Your texts is a level-3 heading", async () => {
    open("/");
    expect(await screen.findByRole("heading", { level: 2, name: "Your texts" })).toBeVisible();
    const shelves = await screen.findAllByRole("heading", { level: 3 });
    expect(shelves.map((h) => h.textContent)).toContain("To read");
    expect(screen.queryByRole("heading", { level: 2, name: "To read" })).toBeNull();
  });

  it("U10: card review has a page heading while cards show", async () => {
    open("/review", true);
    expect(await screen.findByRole("heading", { level: 1, name: "Review" })).toBeInTheDocument();
  });

  it("P1: a stable handler keeps its identity and runs the latest code", () => {
    const { result, rerender } = renderHook(({ n }) => useStableHandler(() => n), {
      initialProps: { n: 1 },
    });
    const first = result.current;
    rerender({ n: 2 });
    expect(result.current).toBe(first);
    expect(result.current()).toBe(2);
  });
});
