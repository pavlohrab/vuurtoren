import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { NewerSynced } from "./NewerSynced.js";

const NEWER = "A newer Vuurtoren synced to this device. Update to see the same numbers.";

function show(newer: boolean, as: "note" | "hint") {
  const base = createMockServices({ latencyMs: 0 });
  const services = {
    ...base,
    syncStatus: async () => ({ ...(await base.syncStatus()), newer }),
  };
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={qc}>
      <ServicesProvider services={services}>
        <NewerSynced as={as} />
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return qc;
}

describe("NewerSynced", () => {
  it("is a note with the sentence and no button", async () => {
    show(true, "note");
    expect(await screen.findByRole("note")).toHaveTextContent(NEWER);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a hint line in Settings", async () => {
    show(true, "hint");
    expect(await screen.findByText(NEWER)).toHaveClass("k-hint");
    expect(screen.queryByRole("note")).toBeNull();
  });

  it("is nothing when no newer app synced", async () => {
    const qc = show(false, "note");
    await expect.poll(() => qc.getQueryData(["sync", "status"])).toBeDefined();
    expect(screen.queryByText(NEWER)).toBeNull();
  });
});
