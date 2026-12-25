import { ToastProvider } from "@app/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ServicesProvider } from "../../../services/context.js";
import { createMockServices } from "../../../services/mock.js";
import type { AppServices } from "../../../services/types.js";
import { CardsCount, Study } from "./Study.js";

afterEach(cleanup);

const show = (over: Partial<AppServices>) =>
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider services={{ ...createMockServices({ latencyMs: 0 }), ...over }}>
        <ToastProvider>
          <CardsCount />
          <Study />
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  ).container;
const PARTS = [".cards-count p", ".mins", "#days-in-a-row", "#lesson-size"];

it("keeps the room of what is still loading, unseen", () => {
  const never = () => new Promise<never>(() => {});
  const container = show({
    getSettings: never,
    languageProfile: never,
    nativeDecks: never,
    learnerSummary: never,
  });
  for (const part of PARTS) {
    const found = container.querySelector(part);
    expect(found, part).not.toBeNull();
    expect(found!.closest('[style*="visibility: hidden"]'), part).not.toBeNull();
  }
});

it("keeps no room for what could not be read", async () => {
  const fails = () => Promise.reject(new Error("no"));
  // The count of the words comes from the list that Words shows.
  const container = show({ getSettings: fails, words: fails });
  await waitFor(() => {
    for (const part of PARTS) expect(container.querySelector(part), part).toBeNull();
  });
});
