import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { LanguageHealth } from "../../services/types.js";
import { ServerStatus } from "./ServerStatus.js";

function show(languageHealth: () => Promise<LanguageHealth>, qc = new QueryClient()) {
  const services = { ...createMockServices({ latencyMs: 0 }), languageHealth };
  const ui = (
    <QueryClientProvider client={qc}>
      <ServicesProvider services={services}>
        <ToastProvider>
          <ServerStatus />
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>
  );
  return { ...render(ui), qc };
}

describe("Server status asks the connection (ARCH4)", () => {
  it("the server down: its row says so, and this computer's row has its own answer", async () => {
    show(async () => ({
      where: "server",
      url: "https://srv.example/nlp",
      error: "Failed to fetch",
      own: { url: "http://127.0.0.1:9000", health: { version: "3.1.4", data: {} } },
    }));
    const status = await screen.findByRole("region", { name: "Server status" });
    expect(
      await within(status).findByText(/Not reachable at https:\/\/srv\.example\/nlp/),
    ).toBeVisible();
    expect(within(status).getByText("This computer's language server")).toBeVisible();
    expect(within(status).getByText(/version 3\.1\.4/)).toBeVisible();
  });
});
