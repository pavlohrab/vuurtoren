/** An unknown URL shows a page inside the app shell, with a way back (R8-44). */
import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "./App.js";
import { createMockServices } from "./services/mock.js";

describe("not found", () => {
  it("shows a message and a link back to Read, with the tab bar kept", async () => {
    const services = createMockServices({ latencyMs: 0, synced: true });
    render(
      <App
        services={services}
        history={createMemoryHistory({ initialEntries: ["/nothing-here"] })}
      />,
    );
    expect(await screen.findByText("This page was not found.")).toBeVisible();
    const back = screen.getByRole("link", { name: "Back to Read" });
    expect(back.getAttribute("href")).toBe("/");
    expect(screen.getAllByRole("navigation").length).toBeGreaterThan(0);
  });
});
