import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import { type AppInfo, AppInfoProvider, type DataControls } from "../../shell/AppInfo.js";
import { DataSettings } from "./DataSettings.js";

type Mode = DataControls["mode"];

function setup(mode: Mode, more: Partial<DataControls> = {}) {
  const admin = {
    info: vi.fn(async () => ({ sizeBytes: 2_500_000, eventCount: 1234, deviceId: "d1" })),
    exportBackup: vi.fn(async () => new Uint8Array()),
    importBackup: vi.fn(async () => undefined),
  };
  const data: DataControls = {
    mode,
    persisted: null,
    persistent: true,
    secure: true,
    admin,
    ...more,
  };
  const info: AppInfo = { data };
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider services={createMockServices({ latencyMs: 0 })}>
        <ToastProvider>
          <AppInfoProvider value={info}>
            <DataSettings />
          </AppInfoProvider>
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  );
  return { admin, user: userEvent.setup() };
}

describe("Settings → Data: where the data is", () => {
  it.each([
    ["phone", /on this phone/],
    ["desktop", /on this computer/],
    ["browser", /in this browser/],
  ] as const)("says it on a %s, with how large it is", async (mode, where) => {
    setup(mode);
    expect(screen.getAllByText(where).length).toBeGreaterThan(0);
    expect(await screen.findByText(/1,234 events/)).toBeInTheDocument();
  });

  it("in the computer app shows the file, and shows or moves it", async () => {
    const file = {
      path: "/home/anna/Vuurtoren/vuurtoren.sqlite",
      reveal: vi.fn(async () => undefined),
      move: vi.fn(async () => null),
    };
    const { user } = setup("desktop", { file });
    expect(screen.getByTestId("data-file-path")).toHaveTextContent(file.path);
    await user.click(screen.getByRole("button", { name: "Show in folder" }));
    await user.click(screen.getByRole("button", { name: "Move…" }));
    expect(file.reveal).toHaveBeenCalled();
    expect(file.move).toHaveBeenCalled();
  });
});
