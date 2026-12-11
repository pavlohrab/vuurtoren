import { render, screen } from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import { LadderBlock } from "./PracticeLadder.js";

function show(at: number[]) {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    practiceLadder: async () => ({ stages: 3, at, newThisWeek: [0, 0, 0] }),
  };
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider services={services}>
        <LadderBlock />
      </ServicesProvider>
    </QueryClientProvider>,
  );
}

describe("the Practice ladder headline", () => {
  it("says 1 word for one word, in American spelling", async () => {
    show([1, 0, 0]);
    expect(await screen.findByText(/You.ve practiced understanding/)).toBeVisible();
    expect(screen.getByText("1 word")).toBeVisible();
  });

  it("says 3 words for three", async () => {
    show([3, 0, 0]);
    expect(await screen.findByText("3 words")).toBeVisible();
  });
});
