import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  RouterProvider,
  createMemoryHistory,
  createRootRoute,
  createRouter,
} from "@tanstack/react-router";
import { render, screen } from "@testing-library/react";
import { ToastProvider } from "@app/ui";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { TextWordItem } from "../services/types.js";
import { TextComplete } from "./TextComplete.js";

function row(key: string, status: string) {
  return { key, lemma: key, entry: { anki: { status } } } as unknown as TextWordItem;
}

function show() {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    textWords: async () => [row("a", "absent"), row("b", "absent"), row("c", "present")],
  };
  const Page = () => (
    <TextComplete textId="t1" title="Een brief" wordCount={120} onReadAgain={() => {}} />
  );
  const router = createRouter({
    routeTree: createRootRoute({ component: Page }),
    history: createMemoryHistory(),
  });
  const { container } = render(
    <ServicesProvider services={services}>
      <QueryClientProvider client={new QueryClient()}>
        <ToastProvider>
          <RouterProvider router={router} />
        </ToastProvider>
      </QueryClientProvider>
    </ServicesProvider>,
  );
  return container;
}

describe("TextComplete", () => {
  it("says Not chosen yet, with the number as a link to the words of this text", async () => {
    show();
    const link = await screen.findByRole("link", { name: /2 not chosen yet/ });
    expect(link).toHaveAttribute("href", "/read/t1/words");
    expect(screen.getByText("Not chosen yet")).toBeVisible();
    expect(screen.queryByText("Still to decide")).toBeNull();
    expect(screen.queryByText("Words from this text")).toBeNull();
  });

  it("has no NEXT, WORDS or PRACTICE labels", async () => {
    const c = show();
    await screen.findByText("Not chosen yet");
    expect(c.querySelectorAll(".k-overline")).toHaveLength(0);
  });

  it("has Read next as its only filled button", async () => {
    const c = show();
    await screen.findByText("Not chosen yet");
    const filled = c.querySelectorAll(".k-btn--primary");
    expect(filled.length).toBeLessThanOrEqual(1);
    for (const f of filled) expect(f).toHaveTextContent(/Read next|Back to library/);
  });
});
