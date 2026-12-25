import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { SyncStatus } from "../../services/syncTypes.js";
import { type AppInfo, AppInfoProvider, type DataControls } from "../../shell/AppInfo.js";
import { DataAdvanced } from "./data/DataAdvanced.js";
import { DataSettings } from "./DataSettings.js";

type Mode = DataControls["mode"];

function setup(
  mode: Mode,
  more: Partial<DataControls> = {},
  place: SyncStatus["place"] = null,
  began = false,
) {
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
  const base = createMockServices({ latencyMs: 0 });
  const syncStatus = async () => ({
    ...(await base.syncStatus()),
    place,
    ...(began ? { began } : {}),
  });
  render(
    <QueryClientProvider
      client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
    >
      <ServicesProvider services={{ ...base, syncStatus }}>
        <ToastProvider>
          <AppInfoProvider value={info}>
            <DataSettings />
            <DataAdvanced />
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
    const { user } = setup(mode);
    expect(screen.getByText(/^Your words, texts and progress are stored/)).toHaveTextContent(where);
    await user.click(screen.getByText("Advanced"));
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

const backup = () => new File(["x"], "vuurtoren-2026-12-12.sqlite", { lastModified: 0 });

describe("Settings → Data: backups", () => {
  it("has the two rows, each with its line", async () => {
    const { admin, user } = setup("phone");
    expect(screen.getByText("This replaces what is on this phone.")).toBeInTheDocument();
    await user.click(
      screen.getByRole("button", {
        name: "Make a backup It saves your words, texts and progress in one file.",
      }),
    );
    expect(admin.exportBackup).toHaveBeenCalled();
  });

  it("Replace is pressed, and only then the file is written", async () => {
    const { admin, user } = setup("phone");
    await user.upload(screen.getByLabelText("Backup file"), backup());
    const dialog = await screen.findByRole("alertdialog", {
      name: "Replace your data with this backup?",
    });
    expect(dialog).toHaveTextContent(
      "The backup is from 12 December. Everything you did on this phone after the backup was made is lost.",
    );
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(admin.importBackup).not.toHaveBeenCalled();
    await user.upload(screen.getByLabelText("Backup file"), backup());
    expect(admin.importBackup).not.toHaveBeenCalled();
    await user.click(await screen.findByRole("button", { name: "Replace" }));
    await waitFor(() => expect(admin.importBackup).toHaveBeenCalledTimes(1));
  });

  it.each([
    [{ kind: "server", label: "x" }, false, "this phone gets that back when you sync"],
    // It joined, or it started the sync with 0.4.10 or older, which did not keep that.
    [
      { kind: "server", label: "x", code: true },
      undefined,
      "After the restore, this phone may stop syncing. If it stops, connect it again.",
    ],
    [
      { kind: "server", label: "x", syncToken: true },
      undefined,
      "After the restore, this phone may stop syncing. If it stops, connect it again.",
    ],
    // A server lets the device that started the sync go on. A computer does not.
    [
      { kind: "server", label: "x", code: true },
      true,
      "and this phone gets that back when you sync. Changes on this phone that were not synced yet are lost.CancelReplace",
    ],
    [
      { kind: "server", label: "x", syncToken: true },
      true,
      "this phone gets that back when you sync",
    ],
    [
      { kind: "server", label: "x", code: true, computer: true },
      undefined,
      "until you connect it again",
    ],
    [{ kind: "server", label: "x" }, true, "this phone gets that back when you sync"],
    [
      { kind: "server", label: "x", code: true, computer: true },
      true,
      "until you connect it again",
    ],
  ] as const)("says what sync keeps (%o, started here: %s)", async (place, began, words) => {
    const { user } = setup("phone", {}, place, began);
    await user.upload(screen.getByLabelText("Backup file"), backup());
    await waitFor(() => expect(screen.getByRole("alertdialog")).toHaveTextContent(words));
  });

  it("the browser's warning shows only in a browser", () => {
    setup("phone");
    expect(screen.queryByText(/may delete your data/)).not.toBeInTheDocument();
  });

  it("warns in a browser", () => {
    setup("browser");
    expect(
      screen.getByText("This browser may delete your data when it runs low on space."),
    ).toBeInTheDocument();
    expect(screen.getByText("This replaces what is in this browser.")).toBeInTheDocument();
  });
});

describe("Settings → Data: the browser's warning", () => {
  const warning = "This browser may delete your data when it runs low on space.";

  it("is the one sentence when the browser has not promised to keep the data", () => {
    setup("browser", { persisted: false });
    expect(screen.getByText(warning)).toBeInTheDocument();
  });

  it("is not there when the browser has promised", () => {
    setup("browser", { persisted: true });
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByText(/promised|may delete/)).toBeNull();
  });
});
