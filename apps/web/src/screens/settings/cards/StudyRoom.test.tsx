import { ToastProvider } from "@app/ui";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { cleanup, render } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { ServicesProvider } from "../../../services/context.js";
import { createMockServices } from "../../../services/mock.js";
import { CardsCount, Study } from "./Study.js";

afterEach(cleanup);

it("keeps the room of what is still loading, unseen", () => {
  const never = () => new Promise<never>(() => {});
  const { container } = render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider
        services={{
          ...createMockServices({ latencyMs: 0 }),
          getSettings: never,
          languageProfile: never,
          nativeDecks: never,
          learnerSummary: never,
        }}
      >
        <ToastProvider>
          <CardsCount />
          <Study />
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  for (const part of [".cards-count p", ".mins", "#days-in-a-row", "#lesson-size"]) {
    const found = container.querySelector(part);
    expect(found, part).not.toBeNull();
    expect(found!.closest('[style*="visibility: hidden"]'), part).not.toBeNull();
  }
});
