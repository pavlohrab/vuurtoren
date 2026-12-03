import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { NewsCredit } from "./NewsCredit.js";

function show(sourceRef: string | undefined) {
  const router = createRouter({
    routeTree: createRootRoute({ component: () => <NewsCredit sourceRef={sourceRef} /> }),
    history: createMemoryHistory(),
  });
  const { container } = render(
    <ServicesProvider services={createMockServices({ latencyMs: 0 })}>
      <QueryClientProvider client={new QueryClient()}>
        <RouterProvider router={router} />
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return container;
}

describe("NewsCredit", () => {
  it("credits the reports with the date and links each one to Add text", async () => {
    show("news:2026-12-03:koud-weer-dit-weekend");
    expect(
      await screen.findByText(
        "Written for Vuurtoren from reports by NU.nl and RTL Nieuws, 3 December.",
      ),
    ).toBeVisible();
    expect(screen.getByRole("link", { name: "Read the full article on NU.nl" })).toHaveAttribute(
      "href",
      `/import?tab=web&url=${encodeURIComponent("https://example.com/nieuws/koud-weekend")}`,
    );
    expect(
      screen.getByRole("link", { name: "Read the full article on RTL Nieuws" }),
    ).toHaveAttribute(
      "href",
      `/import?tab=web&url=${encodeURIComponent("https://example.com/rtl/koud-weekend")}`,
    );
  });

  it("shows nothing under a text that is not news", async () => {
    const container = show("story:klaas-vaak");
    await new Promise((r) => setTimeout(r, 30));
    expect(container.textContent).toBe("");
  });
});
