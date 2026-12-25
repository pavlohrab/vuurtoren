import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { NewerSynced } from "./NewerSynced.js";

const NEWER = "A newer Vuurtoren synced to this device. Update to see the same numbers.";

function show(newer: boolean | Error, as: "note" | "hint") {
  const services = {
    ...createMockServices({ latencyMs: 0 }),
    newerSynced: async () => {
      if (newer instanceof Error) throw newer;
      return newer;
    },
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
    expect(await screen.findByRole("status")).toHaveTextContent(NEWER);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("is a hint line in Settings", async () => {
    show(true, "hint");
    expect(await screen.findByText(NEWER)).toHaveClass("k-hint");
    expect(screen.queryByRole("status")).toBeNull();
  });

  it("is nothing when no newer app synced", async () => {
    const qc = show(false, "note");
    await expect.poll(() => qc.getQueryData(["sync", "newer"])).toBe(false);
    expect(screen.queryByText(NEWER)).toBeNull();
  });

  it("is nothing when the question fails", async () => {
    const qc = show(new Error("The database is busy."), "note");
    await expect.poll(() => qc.getQueryState(["sync", "newer"])?.status).toBe("error");
    expect(document.body).toHaveTextContent(/^$/);
  });
});
