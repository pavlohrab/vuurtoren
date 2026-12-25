import { createMemoryHistory } from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../App.js";
import { createMockServices } from "../services/mock.js";

describe("page not found", () => {
  it("has its own head and one way out, without the old top bar", async () => {
    render(
      <App
        services={createMockServices({ latencyMs: 0 })}
        history={createMemoryHistory({ initialEntries: ["/nothing-here"] })}
      />,
    );
    expect(
      await screen.findByRole("heading", { level: 1, name: "Page not found" }),
    ).toBeInTheDocument();
    expect(document.querySelector(".topbar")).toBeNull();
    expect(screen.getByRole("link", { name: "Open Today" })).toBeInTheDocument();
  });
});
