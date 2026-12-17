import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useOcrAvailable } from "../desktop/DesktopSetup.js";
import { ServicesProvider } from "../services/context.js";
import { createMockServices } from "../services/mock.js";
import type { ComputerState } from "../services/types.js";
import { useImportServer } from "./importServer.js";
import { currentDevice } from "./index.js";

vi.mock("./index.js", async (load) => {
  const real = await load<typeof import("./index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

afterEach(() => vi.mocked(currentDevice).mockReset());

function Probe() {
  const server = useImportServer();
  const ocr = useOcrAvailable();
  return (
    <p>
      {typeof server === "object" ? "away" : server} {ocr ? "photo" : "no photo"}
    </p>
  );
}

describe("a phone paired with its computer", () => {
  it("offers Photo again as soon as the computer is back", async () => {
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, kind: "android" });
    let back = false;
    const services = {
      ...createMockServices({ latencyMs: 0 }),
      syncStatus: async () =>
        ({ place: { kind: "server", label: "Your computer", computer: true } }) as never,
      computerState: async (): Promise<ComputerState> =>
        back ? { ready: true } : { ready: false, message: "away" },
      // The computer's language server reads photos; while it is away, nothing does.
      ocrAvailable: async () => back,
    };
    const client = new QueryClient();
    render(
      <ServicesProvider services={services}>
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      </ServicesProvider>,
    );
    expect(await screen.findByText("away no photo")).toBeInTheDocument();
    back = true;
    // The next check (every 15 s) finds the computer.
    await act(() => client.refetchQueries({ queryKey: ["import", "computer"] }));
    expect(await screen.findByText("ready photo")).toBeInTheDocument();
  });
});
