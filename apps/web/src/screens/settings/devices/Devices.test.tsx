import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { createMemoryHistory } from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { ToastProvider } from "@app/ui";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { defaultProfile } from "@app/core";
import { App } from "../../../App.js";
import { answered } from "../../../answered.test-util.js";
import { ServicesProvider } from "../../../services/context.js";
import { createMockServices } from "../../../services/mock.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { PASS, PLACE, account, closeDevices } from "../../../services/twoDevices.test-util.js";
import type { AppServices } from "../../../services/types.js";
import { closeTopmost } from "../../../shell/backStack.js";
import { LoggedOutError, TokenRefusedError } from "../../../sync/errors.js";
import { currentDevice } from "../../../platform/index.js";
import { ConnectYourServer } from "./Connect.js";

vi.mock("../../../platform/index.js", async (load) => {
  const real = await load<typeof import("../../../platform/index.js")>();
  return { ...real, currentDevice: vi.fn(real.currentDevice) };
});

const openJoin = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole("button", { name: /^Join your synced data/ }));
const openStart = async (user: ReturnType<typeof userEvent.setup>) =>
  user.click(await screen.findByRole("button", { name: /^Start syncing from this device/ }));

function setup(
  over: Partial<AppServices> = {},
  entry = "/settings?section=sync",
): {
  history: ReturnType<typeof createMemoryHistory>;
  services: AppServices;
  user: ReturnType<typeof userEvent.setup>;
  unmount: () => void;
} {
  const services = { ...createMockServices({ latencyMs: 0, synced: true }), ...over };
  const history = createMemoryHistory({ initialEntries: [entry] });
  const { unmount } = render(<App services={services} history={history} />);
  return { services, history, user: userEvent.setup(), unmount };
}

const OFF: SyncStatus = {
  desktop: false,
  places: ["server"],
  scan: false,
  paired: null,
  pairedEmpty: false,
  place: null,
  deviceName: "Laptop",
  last: null,
  error: null,
  needsKey: false,
  stopped: null,
  devices: [],
  problems: [],
};

/** The rows Start and Join, in the order in which they stand. */
const joinRows = () =>
  [...document.querySelectorAll(".dev-join > li")].map((li) => li.getAttribute("data-page"));

const firstVisit = (status: SyncStatus) =>
  render(
    <QueryClientProvider client={new QueryClient()}>
      <ServicesProvider
        services={{ ...createMockServices({ latencyMs: 0 }), syncStatus: async () => status }}
      >
        <ToastProvider>
          <ConnectYourServer way={undefined} onWay={() => {}} />
        </ToastProvider>
      </ServicesProvider>
    </QueryClientProvider>,
  );

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

describe("Settings → Your devices → Sync", { timeout: 20_000 }, () => {
  it("begins with Set up sync; Android Back goes one step back", async () => {
    const { user } = setup();
    expect(await screen.findByRole("heading", { name: "Set up sync" })).toBeVisible();
    // The pairing code is there, folded under it.
    expect(screen.getByText("Connect with a pairing code")).toBeInTheDocument();
    await user.click(screen.getByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByText(/Step 2 of 3/)).toBeVisible();
    expect(closeTopmost()).toBe(true);
    expect(await screen.findByText(/Step 1 of 3/)).toBeVisible();
  });

  it("sets up sync with a server, shows the devices, syncs now and stops", async () => {
    const { user, services } = setup();
    expect(await screen.findByRole("heading", { name: "Set up sync" })).toBeVisible();
    // Folders need the desktop app.
    expect(screen.queryByRole("radio", { name: /folder you already sync/ })).toBeNull();
    // One step at a time: Next says what is missing, under the field.
    expect(screen.getByText(/Step 1 of 3/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByText("Choose Join your synced data or Start syncing from this device."),
    ).toBeVisible();
    await user.click(screen.getByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Server address")).toHaveAttribute("aria-invalid", "true");
    await user.type(screen.getByLabelText("Server address"), "https://vuurtoren.example.org");
    await user.type(screen.getByLabelText("Sync token"), "ksync_abc");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(
      screen.getByText(
        "Use at least 8 characters, for example a few words. Your other devices ask for this passphrase, so keep it safe.",
      ),
    ).toBeVisible();
    await user.type(screen.getByLabelText("Passphrase"), "short");
    const start = screen.getByRole("button", { name: "Start syncing" });
    await user.click(start);
    expect(screen.getByText("Type at least 8 characters.")).toBeVisible();
    await user.type(screen.getByLabelText("Passphrase"), " but longer now");
    await user.click(start);

    // The recovery key, on a page of its own until it is saved (also after a reload of this tab).
    expect(await screen.findByText("K7QM-2XRA-9F4D-HV3C-T8NW-5BJP-6GZE-1YKS")).toBeVisible();
    expect(sessionStorage.getItem("vuurtoren.sync.recovery")).toBe(
      "K7QM-2XRA-9F4D-HV3C-T8NW-5BJP-6GZE-1YKS",
    );
    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(sessionStorage.getItem("vuurtoren.sync.recovery")).toBeNull();
    expect(screen.queryByText("K7QM-2XRA-9F4D-HV3C-T8NW-5BJP-6GZE-1YKS")).toBeNull();
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    // Change the passphrase; make a new recovery key.
    const secrets = () =>
      user.click(screen.getByRole("button", { name: /^Passphrase and recovery key/ }));
    await secrets();
    await user.type(
      screen.getByLabelText("Current passphrase or recovery key"),
      "short but longer now",
    );
    await user.type(screen.getByLabelText("New passphrase"), "een nieuwe zin");
    await user.click(screen.getByRole("button", { name: "Change passphrase" }));
    expect(await screen.findByText("Passphrase changed")).toBeVisible();
    await secrets();
    await user.type(screen.getByLabelText("Current passphrase or recovery key"), "een nieuwe zin");
    await user.click(screen.getByRole("button", { name: "Make a new recovery key" }));
    expect(await screen.findByText("P3VD-8KQA-2MXN-7HTF-4WJC-9ZBE-6RGS-1YQK")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    // A failed attempt's error goes with the page, and does not come back with it.
    await secrets();
    await user.type(screen.getByLabelText("Current passphrase or recovery key"), "kort");
    await user.type(screen.getByLabelText("New passphrase"), "nog een nieuwe zin");
    await user.click(screen.getByRole("button", { name: "Change passphrase" }));
    expect(
      await screen.findByText(
        "This synced data has a different passphrase. Type its passphrase or its recovery key.",
      ),
    ).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Your devices" }));
    await secrets();
    expect(screen.queryByRole("alert")).toBeNull();
    expect(screen.getByLabelText("Current passphrase or recovery key")).toHaveValue("");
    await user.click(screen.getByRole("button", { name: "Your devices" }));
    expect(screen.getByText(/Vuurtoren server, vuurtoren\.example\.org/)).toBeVisible();
    const devices = screen.getByRole("list", { name: "Your other devices" });
    expect(within(devices).getByText("Phone")).toBeVisible();
    expect(within(devices).getAllByRole("listitem")).toHaveLength(1);

    await user.click(screen.getByRole("button", { name: "Sync now" }));
    await user.click(screen.getByRole("button", { name: "Stop syncing…" }));
    await user.click(screen.getByRole("button", { name: "Stop syncing" }));
    expect(await screen.findByRole("heading", { name: "Set up sync" })).toBeVisible();
    expect((await services.syncStatus()).place).toBeNull();
  });

  it("joins data another device started: no recovery key, its passphrase", async () => {
    const { user } = setup();
    await user.click(await screen.findByRole("radio", { name: /Join your synced data/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText("Server address"), "https://vuurtoren.example.org");
    await user.type(screen.getByLabelText("Sync token"), "ksync_abc");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Passphrase or recovery key")).toBeVisible();
    await user.type(screen.getByLabelText("Passphrase or recovery key"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    expect(screen.queryByRole("heading", { name: "Your recovery key" })).toBeNull();
  });

  it("keeps a recovery key that is not saved yet when the page opens again", async () => {
    sessionStorage.setItem("vuurtoren.sync.recovery", "AAAA-BBBB");
    const { user } = setup();
    expect(await screen.findByText("AAAA-BBBB")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByText("AAAA-BBBB")).toBeNull();
  });

  it("offers a folder and WebDAV in the desktop app only", async () => {
    const { user, unmount } = setup({ syncStatus: async () => OFF });
    await screen.findByRole("radio", { name: /Your Vuurtoren server/ });
    expect(screen.queryByRole("radio", { name: /WebDAV/ })).toBeNull();
    expect(screen.queryByRole("radio", { name: /folder you already sync/ })).toBeNull();
    unmount();
    setup({
      syncStatus: async () => ({ ...OFF, desktop: true, places: ["server", "folder", "webdav"] }),
    });
    // They stand under Advanced, which says so; the language server is there too.
    const advanced = (await screen.findByText("WebDAV, a folder on this computer")).closest(
      "details",
    )!;
    expect(screen.queryByRole("radio", { name: /WebDAV/ })).toBeNull();
    await user.click(screen.getByText("Advanced"));
    const more = within(advanced);
    await user.click(await more.findByRole("radio", { name: /WebDAV/ }));
    expect(more.getByRole("radio", { name: /folder you already sync/ })).toBeVisible();
    expect(more.queryByRole("radio", { name: /Vuurtoren server/ })).toBeNull();
    expect(more.getByLabelText("Language server address")).toBeVisible();
    await user.click(more.getByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(more.getByRole("button", { name: "Next" }));
    expect(more.getByLabelText("App password")).toBeVisible();
    expect(screen.queryByText(/GitHub/)).toBeNull();
  });

  it("calls the second server Another Vuurtoren server once this device is connected to one", async () => {
    const { unmount, user } = setup({ syncStatus: async () => OFF });
    expect(await screen.findByRole("radio", { name: /^Your Vuurtoren server/ })).toBeVisible();
    expect(screen.queryByRole("radio", { name: /^Another Vuurtoren server/ })).toBeNull();
    unmount();
    setup({ syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }) });
    await user.click(await screen.findByText("Advanced"));
    await user.click(await screen.findByRole("radio", { name: /Start syncing from this device/ }));
    expect(screen.getByRole("radio", { name: /^Another Vuurtoren server/ })).toBeVisible();
    expect(screen.queryByRole("radio", { name: /^Your Vuurtoren server/ })).toBeNull();
  });
  it("Start on a place that already has sync data shows its own screen: Join or change it", async () => {
    const setUpSync = vi.fn(async () => {
      throw new Error(
        "This server already holds Vuurtoren sync data. Choose Join your synced data and type its passphrase.",
      );
    });
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }),
      setUpSync,
    });
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    expect(
      await screen.findByRole("heading", { name: "This server already has synced data." }),
    ).toBeVisible();
    // Replacing the data waits behind a flag.
    expect(screen.queryByRole("button", { name: /Replace it/ })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Join this data" }));
    expect(screen.getByLabelText("Passphrase or recovery key")).toHaveValue("");
    expect(screen.getByRole("button", { name: "Join and sync" })).toBeVisible();
  });
  it("Two devices that start at once: the second gets the same screen", async () => {
    const setUpSync = vi.fn(async () => {
      throw new Error(
        "Another device started sync data on this server at the same moment. Choose Join your synced data instead.",
      );
    });
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }),
      setUpSync,
    });
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    expect(
      await screen.findByRole("heading", { name: "This server already has synced data." }),
    ).toBeVisible();
    expect(
      screen.getByText("Join this data with its passphrase, or choose another sync option."),
    ).toBeVisible();
    expect(screen.getByRole("button", { name: "Choose another sync option" })).toBeVisible();
  });
  it("Replace it with this device's data: only with the flag, after a confirm (SY-R)", async () => {
    const setUpSync = vi.fn(async () => {
      throw new Error(
        "This server already holds Vuurtoren sync data. Choose Join your synced data and type its passphrase.",
      );
    });
    const replaceSyncData = vi.fn(async () => ({
      ...OFF,
      created: true,
      recoveryKey: "AAAA-BBBB",
      backup: "vuurtoren-replaced-1",
    }));
    localStorage.setItem("vuurtoren.flags.replaceSync", "1");
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }),
      setUpSync,
      replaceSyncData,
    } as never);
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    await user.click(
      await screen.findByRole("button", { name: "Replace it with this device’s data" }),
    );
    expect(await screen.findByText(/is moved aside and not deleted/)).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Replace it" }));
    await waitFor(() => expect(replaceSyncData).toHaveBeenCalled());
    expect(replaceSyncData.mock.calls[0]!.slice(1, 2)).toEqual(["lange zinnen lezen"]);
    localStorage.removeItem("vuurtoren.flags.replaceSync");
  });

  it("connects to a server with a pairing code, then joins with the passphrase", async () => {
    const connectServer = vi.fn(async (link: { server: string }) => ({
      ...OFF,
      paired: link.server,
    }));
    let status: SyncStatus = OFF;
    const setUpSync = vi.fn(createMockServices({ latencyMs: 0 }).setUpSync);
    const { user } = setup({
      syncStatus: async () => status,
      connectServer: async (link, name) => {
        status = await connectServer(link);
        void name;
        return status;
      },
      setUpSync,
    });
    const address = await screen.findByLabelText("Link or server address");
    expect(screen.queryByRole("button", { name: "Scan the QR code" })).toBeNull();
    await user.type(address, "vuurtoren.example.org");
    await user.type(screen.getByLabelText("Pairing code"), "abcde fghjk");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(connectServer).toHaveBeenCalledWith({
      server: "https://vuurtoren.example.org",
      code: "ABCDE-FGHJK",
    });
    expect(
      await screen.findByText("This device is connected to vuurtoren.example.org."),
    ).toBeVisible();
    // The form is gone, so the focus goes to the first way on.
    expect(document.activeElement).toBe(document.querySelector(".dev-join button"));
    await openJoin(user);
    expect(screen.getByRole("heading", { name: "Join your synced data" })).toBeVisible();
    expect(screen.queryByLabelText("Link or server address")).toBeNull();
    await user.type(screen.getByLabelText("Passphrase or recovery key"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    expect(setUpSync).toHaveBeenCalledWith(
      {
        kind: "server",
        url: "https://vuurtoren.example.org",
        token: "",
        kept: true,
      },
      "join",
      "lange zinnen lezen",
      "Laptop",
      expect.any(Function),
    );
  });

  it("after Start new sync the first device is offered Start", async () => {
    let status: SyncStatus = OFF;
    const { user } = setup({
      syncStatus: async () => status,
      connectServer: async (link) => {
        status = { ...OFF, paired: link.server, pairedEmpty: true };
        return status;
      },
    });
    await user.type(
      await screen.findByLabelText("Link or server address"),
      "vuurtoren.example.org",
    );
    await user.type(screen.getByLabelText("Pairing code"), "abcde fghjk");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    await screen.findByRole("button", { name: /^Start syncing from this device/ });
    expect(joinRows()).toEqual(["start", "join"]);
    await openStart(user);
    expect(
      await screen.findByRole("heading", { name: "Start syncing from this device" }),
    ).toBeVisible();
    expect(screen.getByText("This device is connected to vuurtoren.example.org.")).toBeVisible();
    // The first visit goes by it too: straight to Start.
    cleanup();
    firstVisit(status);
    expect(
      await screen.findByRole("heading", { name: "Start syncing from this device" }),
    ).toBeVisible();
  });

  it("in the first visit a server with data is joined, and Back asks what to do", async () => {
    const user = userEvent.setup();
    firstVisit({ ...OFF, paired: "https://a.example", pairedEmpty: false });
    expect(await screen.findByRole("heading", { name: "Join your synced data" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Back" }));
    expect(screen.getByRole("radio", { name: /Join your synced data/ })).toBeChecked();
  });

  it.each([
    ["had data", false, ["join", "start"]],
    ["was empty", true, ["start", "join"]],
    ["was not read", null, ["start", "join"]],
  ])("the row that fits stands first: the server %s", async (_, pairedEmpty, order) => {
    setup({ syncStatus: async () => ({ ...OFF, paired: "https://a.example", pairedEmpty }) });
    await screen.findByRole("button", { name: /^Join your synced data/ });
    expect(joinRows()).toEqual(order);
  });

  it("the screen for data that is already there takes the focus on its heading", async () => {
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, paired: "https://a.example" }),
      setUpSync: async () => {
        throw new Error("This server already holds Vuurtoren sync data. Choose Join");
      },
    });
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    const heading = await screen.findByRole("heading", { name: /already has synced data/ });
    await waitFor(() => expect(heading).toHaveFocus());
  });

  it("a phone that syncs with a computer at home calls it Your computer", async () => {
    setup({
      syncStatus: async () => ({
        ...OFF,
        scan: true,
        place: { kind: "server", label: "Vuurtoren server · 192.168.1.20:47120", computer: true },
      }),
    });
    expect(await screen.findByText("Your computer, 192.168.1.20:47120")).toBeVisible();
  });

  it.each([
    ["the server is away", { error: "Cannot reach your server." }],
    ["sync is locked", { needsKey: true }],
    ["sync is stopped", { stopped: "refused" as const, error: "Refused." }],
  ])("Yes, it was this device waits while %s", async (_, over) => {
    const status: SyncStatus = {
      ...OFF,
      place: { kind: "server", label: "Vuurtoren server · a.example" },
      devices: [
        { id: "1", name: "Laptop", self: true, at: 0 },
        { id: "2", name: "Laptop", self: false, at: 0 },
      ],
    };
    setup({ syncStatus: async () => ({ ...status, ...over }) });
    expect(await screen.findByRole("button", { name: "Yes, it was this device" })).toBeDisabled();
  });

  it("the camera stops when the pairing page is left", async () => {
    let finish: (read: string | null) => void = () => {};
    const cancelScan = vi.fn(async () => finish(null));
    const { user, history } = setup({
      syncStatus: async () => ({ ...OFF, scan: true }),
      scanConnectLink: () => new Promise<string | null>((resolve) => (finish = resolve)),
      cancelScan,
    });
    await user.click(await screen.findByRole("button", { name: /^Connect with a pairing code/ }));
    await user.click(await screen.findByRole("button", { name: "Scan the code" }));
    expect(cancelScan).not.toHaveBeenCalled();
    act(() => history.push("/settings?section=devices"));
    await waitFor(() => expect(cancelScan).toHaveBeenCalled());
  });

  it("the server's password does not stay in the hidden pairing page", async () => {
    const { user, history } = setup({ syncStatus: async () => ({ ...OFF, scan: true }) });
    await user.click(await screen.findByRole("button", { name: /^Connect with a pairing code/ }));
    await user.click(await screen.findByText("Connect manually"));
    await user.type(screen.getByLabelText("Link or server address"), "a.example.org");
    await user.click(screen.getByRole("radio", { name: "Username and password" }));
    await user.type(screen.getByLabelText("Password"), "geheim");
    act(() => history.back());
    await screen.findByRole("heading", { level: 1, name: "Your devices" });
    expect([...document.querySelectorAll("input")].map((i) => i.value)).toContain("a.example.org");
    expect([...document.querySelectorAll("input")].map((i) => i.value)).not.toContain("geheim");
  });

  it("the pairing sends the name the app shows, and setup does not ask it again", async () => {
    let status: SyncStatus = OFF;
    const connectServer = vi.fn(async (link: { server: string }, name: string) => {
      status = { ...OFF, paired: link.server, deviceName: name };
      return status;
    });
    const setUpSync = vi.fn(createMockServices({ latencyMs: 0 }).setUpSync);
    const { user } = setup({ syncStatus: async () => status, connectServer, setUpSync });
    await user.type(
      await screen.findByLabelText("Link or server address"),
      "vuurtoren.example.org",
    );
    await user.type(screen.getByLabelText("Pairing code"), "abcde fghjk");
    const name = screen.getByLabelText("This device's name");
    expect(name).toHaveValue("Laptop");
    await user.clear(name);
    await user.type(name, "Computer A");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    expect(connectServer).toHaveBeenCalledWith(
      { server: "https://vuurtoren.example.org", code: "ABCDE-FGHJK" },
      "Computer A",
      expect.any(Function),
    );
    await screen.findByText("This device is connected to vuurtoren.example.org.");
    await openJoin(user);
    expect(screen.queryByLabelText("This device's name")).toBeNull();
    await user.type(screen.getByLabelText("Passphrase or recovery key"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    expect(setUpSync).toHaveBeenCalledWith(
      expect.anything(),
      "join",
      "lange zinnen lezen",
      "Computer A",
      expect.any(Function),
    );
  });

  it("on a phone: the scanner shows a frame over the camera, and Cancel stops it", async () => {
    const PHONE: SyncStatus = { ...OFF, scan: true, deviceName: "Pixel 8" };
    let finish: (read: string | null) => void = () => {};
    const scanConnectLink = vi.fn(
      () => new Promise<string | null>((resolve) => (finish = resolve)),
    );
    const cancelScan = vi.fn(async () => finish(null));
    const { user } = setup({ syncStatus: async () => PHONE, scanConnectLink, cancelScan });
    await user.click(await screen.findByRole("button", { name: /^Connect with a pairing code/ }));
    await user.click(await screen.findByRole("button", { name: "Scan the code" }));
    const frame = await screen.findByRole("dialog", { name: "Scan the QR code" });
    expect(document.documentElement).toHaveAttribute("data-scanning");
    expect(frame.querySelectorAll(".scan-corner")).toHaveLength(4);
    await user.click(within(frame).getByRole("button", { name: "Cancel" }));
    expect(cancelScan).toHaveBeenCalledOnce();
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(document.documentElement).not.toHaveAttribute("data-scanning");
  });

  it("asks before using an external App Link and can decline it", async () => {
    const link =
      "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK";
    const dismissConnectLink = vi.fn();
    const connectServer = vi.fn(async () => OFF);
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, scan: true }),
      pendingConnectLink: async () => link,
      dismissConnectLink,
      connectServer,
    });
    await screen.findByText("Connect to home.example.org?");
    expect(connectServer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(dismissConnectLink).toHaveBeenCalledWith(link);
    expect(
      await screen.findByRole("button", { name: /^Connect with a pairing code/ }),
    ).toBeVisible();
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("keeps the active server and explains how to change it", async () => {
    const connectServer = vi.fn(async () => OFF);
    const { user } = setup({
      syncStatus: async () => ({
        ...OFF,
        scan: true,
        place: { kind: "server", label: "Your server" },
        stopped: "loggedOut",
      }),
      pendingConnectLink: async () =>
        "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK",
      connectServer,
    });
    expect(await screen.findByText(/To use this code, choose Stop syncing/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(screen.getByRole("button", { name: "Stop syncing…" })).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("refuses a link to another computer while synced with this one", async () => {
    const link = `https://vuurtoren.app/connect#lan=192.168.1.66%3A47120&cert=${"cd".repeat(32)}&code=ABCDE-FGHJK`;
    const connectServer = vi.fn(async () => OFF);
    setup({
      syncStatus: async () => ({
        ...OFF,
        scan: true,
        place: { kind: "server", label: "Your computer", computer: true, pinned: "ab".repeat(32) },
      }),
      pendingConnectLink: async () => link,
      connectServer,
    });
    expect(await screen.findByText(/To use this code, choose Stop syncing/)).toBeVisible();
    expect(screen.queryByRole("button", { name: "Connect" })).toBeNull();
    expect(connectServer).not.toHaveBeenCalled();
  });

  it("in onboarding, where no Stop syncing shows, says where it is", async () => {
    const services: AppServices = {
      ...createMockServices({ latencyMs: 0 }),
      syncStatus: async () => ({
        ...OFF,
        scan: true,
        place: { kind: "server", label: "Your server" },
      }),
      pendingConnectLink: async () =>
        "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK",
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services}>
          <ConnectYourServer way={undefined} onWay={() => {}} />
        </ServicesProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText(
        "To use this code, choose Stop syncing in Settings → Your devices first. Your data stays on this device.",
      ),
    ).toBeVisible();
    expect(screen.queryByRole("button", { name: "Stop syncing…" })).toBeNull();
  });

  it("accepts a LAN rescan for an existing computer and keeps its certificate pin", async () => {
    const fingerprint = "ab".repeat(32);
    const link = `https://vuurtoren.app/connect#lan=192.168.1.31%3A47120&cert=${fingerprint}&code=ABCDE-FGHJK`;
    const connectServer = vi.fn(async () => OFF);
    const { user } = setup({
      syncStatus: async () => ({
        ...OFF,
        scan: true,
        place: { kind: "server", label: "Your computer", computer: true, pinned: fingerprint },
      }),
      pendingConnectLink: async () => link,
      connectServer,
    });
    await screen.findByText("Connect to 192.168.1.31:47120?");
    expect(connectServer).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() =>
      expect(connectServer).toHaveBeenCalledWith(
        { server: "https://192.168.1.31:47120", code: "ABCDE-FGHJK", pinned: fingerprint },
        "Laptop",
        expect.any(Function),
      ),
    );
  });

  it("on a phone: one way in, Scan the code first, the rest under Connect manually", async () => {
    const PHONE: SyncStatus = { ...OFF, scan: true, deviceName: "Pixel 8" };
    let status: SyncStatus = PHONE;
    const stopSync = vi.fn(async () => {
      status = PHONE;
    });
    const scanConnectLink = vi.fn(
      async () =>
        "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK",
    );
    const connectServer = vi.fn(async (link: { server: string }) => {
      status = { ...PHONE, paired: link.server };
      return status;
    });
    const { user } = setup({
      syncStatus: async () => status,
      scanConnectLink,
      connectServer,
      stopSync,
    });
    await user.click(await screen.findByRole("button", { name: /^Connect with a pairing code/ }));
    await screen.findByRole("button", { name: "Scan the code" });
    // The code is on the computer (Connect a phone) or on the server's page.
    expect(
      screen.getByText(
        "Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser).",
      ),
    ).toBeVisible();
    // No second form for the same server: address and token wait under Connect manually.
    expect(screen.queryByLabelText("Sync token")).toBeNull();
    expect(screen.queryByRole("radio", { name: /Your Vuurtoren server/ })).toBeNull();
    const manual = screen.getByText("Connect manually").closest("details")!;
    expect(manual).not.toHaveAttribute("open");
    expect(within(manual).getByLabelText("Pairing code")).toBeInTheDocument();
    await user.click(screen.getByText("Connect manually"));
    await user.click(within(manual).getByRole("button", { name: "Use a sync token…" }));
    await user.click(screen.getByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Sync token")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "Scan the QR code instead" }));
    // Scan: then the connected server and the passphrase, nothing about the address again.
    await user.click(await screen.findByRole("button", { name: "Scan the code" }));
    // Back on Your devices: the passphrase, nothing about the address again.
    expect(await screen.findByText("This device is connected to home.example.org.")).toBeVisible();
    expect(screen.queryByLabelText("Server address")).toBeNull();
    expect(screen.queryByLabelText("Sync token")).toBeNull();
    await openJoin(user);
    expect(screen.getByLabelText("Passphrase or recovery key")).toBeVisible();
    // Change server asks first, then forgets the pairing.
    await user.click(screen.getByRole("button", { name: "Change server…" }));
    expect(stopSync).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Forget and change server" }));
    expect(stopSync).toHaveBeenCalledOnce();
    expect(
      await screen.findByRole("button", { name: /^Connect with a pairing code/ }),
    ).toBeVisible();
  });

  it("the token step points at pairing", async () => {
    // A computer: the token is missing under Your Vuurtoren server.
    const { user, unmount } = setup();
    await user.click(await screen.findByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText("Server address"), "https://vuurtoren.example.org");
    await user.click(screen.getByRole("button", { name: "Next" }));
    expect(screen.getByLabelText("Sync token")).toHaveAccessibleDescription(
      "Type your sync token, or connect with a pairing code instead.",
    );
    expect(document.body.textContent).not.toMatch(/Sync tokens|from Your devices on your server/);
    unmount();

    // A phone: Use an existing sync token under Connect manually.
    const phone = setup({ syncStatus: async () => ({ ...OFF, scan: true }) });
    await phone.user.click(
      await screen.findByRole("button", { name: /^Connect with a pairing code/ }),
    );
    await screen.findByRole("button", { name: "Scan the code" });
    const manual = screen.getByText("Connect manually").closest("details")!;
    expect(
      within(manual).getByText("Use this only if you already have a sync token for this device."),
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/Sync tokens|token made in the server/);
  });

  it("asks for the passphrase when this device lost its key, and lists what did not sync", async () => {
    const unlockSync = vi.fn(async () => ({
      ...OFF,
      place: { kind: "server" as const, label: "x" },
    }));
    const { user } = setup({
      syncStatus: async () => ({
        ...OFF,
        place: { kind: "server", label: "Vuurtoren server · vuurtoren.example.org" },
        needsKey: true,
        error: "This device does not have its sync key.",
        problems: [
          { what: "vuurtoren/devices/abc/01J.kev", error: "It does not open.", leftOut: true },
        ],
      }),
      unlockSync,
    });
    await user.type(await screen.findByLabelText("Enter passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Unlock sync" }));
    expect(unlockSync).toHaveBeenCalledWith("lange zinnen lezen");
    await user.click(screen.getByText("1 file or change not synced"));
    const list = screen.getByRole("list", { name: "Not synced" });
    expect(within(list).getByText(/It does not open/)).toBeVisible();
  });
});

const NEWER = "A newer Vuurtoren synced to this device. Update to see the same numbers.";

describe("Settings → Your devices → Sync, after a newer Vuurtoren synced", () => {
  const on: SyncStatus = {
    ...OFF,
    place: { kind: "server", label: "Vuurtoren server · vuurtoren.example.org" },
    last: { at: Date.now(), sent: 0, received: 1 },
  };
  const synced = { syncStatus: async () => on, newerSynced: async () => true };

  it("says so under the place", async () => {
    setup(synced);
    const place = await screen.findByText("Vuurtoren server, vuurtoren.example.org", {
      exact: false,
    });
    const line = await screen.findByText(NEWER);
    const note = line.closest(".k-noteline");
    expect(note).not.toBeNull();
    expect(place.closest("p")!.nextElementSibling).toBe(note);
  });

  it("says so also when the last sync failed", async () => {
    setup({
      ...synced,
      syncStatus: async () => ({ ...on, error: "The server did not answer." }),
    });
    expect(await screen.findByText(NEWER)).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent("The last sync did not finish.");
  });

  it("says nothing otherwise", async () => {
    const newerSynced = vi.fn(async () => false);
    setup({ ...synced, newerSynced });
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    await answered(newerSynced);
    expect(screen.queryByText(NEWER)).toBeNull();
  });
});

/** A phone-sized window: matchMedia says max-width: 899px matches. */
function phoneWindow() {
  const real = window.matchMedia;
  vi.spyOn(window, "matchMedia").mockImplementation(
    (q: string) => ({ ...real(q), matches: q.includes("max-width: 899px") }) as MediaQueryList,
  );
}

describe("Settings → Your devices → Sync on a phone-sized window", { timeout: 20_000 }, () => {
  afterEach(() => vi.restoreAllMocks());

  it("starts with the pairing code, open, above Set up sync", async () => {
    phoneWindow();
    setup();
    const summary = await screen.findByText("Connect with a pairing code");
    const code = summary.closest("details")!;
    expect(code).toHaveAttribute("open");
    const heading = screen.getByRole("heading", { name: "Set up sync" });
    expect(code.compareDocumentPosition(heading) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keeps Next disabled until This device has a choice", async () => {
    phoneWindow();
    const { user } = setup();
    const next = await screen.findByRole("button", { name: "Next" });
    expect(next).toBeDisabled();
    await user.click(screen.getByRole("radio", { name: /Start syncing from this device/ }));
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });

  it("a computer window keeps its order: Set up sync first, the code folded", async () => {
    setup();
    const summary = await screen.findByText("Connect with a pairing code");
    expect(summary.closest("details")).not.toHaveAttribute("open");
    expect(screen.getByRole("button", { name: "Next" })).toBeEnabled();
  });
});

describe("a phone that can't reach its computer", { timeout: 20_000 }, () => {
  it("offers to scan the computer's code again, and passes it on as a move", async () => {
    const link = `https://vuurtoren.app/connect#lan=192.168.1.31:47120&cert=${"ab".repeat(32)}&code=ABCDE-FGHJK`;
    const connectServer = vi.fn(async () => ({ ...OFF }) as SyncStatus);
    const status: SyncStatus = {
      ...OFF,
      scan: true,
      place: { kind: "server", label: "Your computer", computer: true },
      error: "Vuurtoren at 192.168.1.20:47120 cannot be reached.",
    };
    const { user } = setup({
      syncStatus: async () => status,
      scanConnectLink: async () => link,
      connectServer,
    });
    await user.click(await screen.findByRole("button", { name: "Scan the code again" }));
    await waitFor(() =>
      expect(connectServer).toHaveBeenCalledWith(
        { server: "https://192.168.1.31:47120", code: "ABCDE-FGHJK", pinned: "ab".repeat(32) },
        "",
        expect.any(Function),
      ),
    );
  });
});

describe("a device the server logged out", { timeout: 20_000 }, () => {
  const OUT: SyncStatus = {
    ...OFF,
    place: { kind: "server", label: "Vuurtoren server · vuurtoren.example" },
    last: { at: Date.now() - 60_000, sent: 1, received: 2 },
    error: new LoggedOutError().message,
    stopped: "loggedOut",
  };

  it("says sync stopped, with Stop syncing as the next step and no Sync now", async () => {
    const syncNow = vi.fn(async () => OUT);
    const { user } = setup({ syncStatus: async () => OUT, syncNow });
    expect(await screen.findByText("Sync is stopped")).toBeVisible();
    expect(screen.queryByText(/^In sync/)).toBeNull();
    // When it last synced says nothing about a device that no longer syncs.
    expect(screen.queryByText(/synced 1 minute ago/)).toBeNull();
    expect(screen.getAllByText(/logged this computer out/)).toHaveLength(1);
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    const stop = screen.getByRole("button", { name: "Stop syncing…" });
    expect(stop).toHaveClass("k-btn--primary");
    await user.click(stop);
    expect(screen.queryByText(/other devices keep syncing/)).toBeNull();
    expect(
      screen.getByText(
        "Your data stays here. Then connect it again with a new pairing code from your server's page.",
      ),
    ).toBeVisible();
    expect(syncNow).not.toHaveBeenCalled();
  });

  it("a refused place says sync stopped too", async () => {
    const refused: SyncStatus = {
      ...OUT,
      last: null,
      error: "Your server did not accept the sync token.",
      stopped: "refused",
    };
    const { user } = setup({ syncStatus: async () => refused });
    expect(await screen.findByText("Sync is stopped")).toBeVisible();
    // Said once: the heading names the state, the line under it the reason.
    expect(screen.getAllByText(/did not accept the sync token/)).toHaveLength(1);
    // A refused sign-in does not heal by trying again: no Sync now here either.
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    const stop = screen.getByRole("button", { name: "Stop syncing…" });
    expect(stop).toHaveClass("k-btn--primary");
    await user.click(stop);
    expect(screen.queryByText(/other devices keep syncing/)).toBeNull();
    expect(screen.getByText("Your data stays here, and you can set up sync again.")).toBeVisible();
  });

  it("a place with other sync data says sync stopped too", async () => {
    const error = "Your server now holds different sync data.";
    const other: SyncStatus = { ...OUT, error, stopped: "otherData" };
    const { user } = setup({ syncStatus: async () => other });
    expect(await screen.findByText("Sync is stopped")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(
      `${error} Your changes stay on this device.`,
    );
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    const stop = screen.getByRole("button", { name: "Stop syncing…" });
    expect(stop).toHaveClass("k-btn--primary");
    await user.click(stop);
    expect(screen.getByText("Your data stays here, and you can set up sync again.")).toBeVisible();
  });

  it("a stop without a reason never says null", async () => {
    setup({ syncStatus: async () => ({ ...OUT, error: null, stopped: "otherData" as const }) });
    expect(await screen.findByText("Sync is stopped")).toBeVisible();
    expect(screen.getByRole("alert")).toHaveTextContent(/\. Your changes stay on this device\.$/);
    expect(screen.getByRole("alert")).not.toHaveTextContent("null");
  });

  it("a phone its computer refused gets the button to scan again, without a line about syncing at home", async () => {
    const LINE = /If this phone doesn't sync at home/;
    const phone: SyncStatus = {
      ...OUT,
      scan: true,
      place: { kind: "server", label: "Your computer", computer: true },
      error: "Cannot reach your computer.",
      stopped: null,
    };
    const away = setup({ syncStatus: async () => phone });
    expect(await screen.findByText(LINE)).toBeVisible();
    away.unmount();
    setup({
      syncStatus: async () => ({
        ...phone,
        error: new TokenRefusedError("computer").message,
        stopped: "refused" as const,
      }),
    });
    expect(await screen.findByRole("button", { name: "Scan the code again" })).toBeVisible();
    expect(screen.queryByText(LINE)).toBeNull();
  });

  it("where a phone can scan its computer's code again, that is the main button and Stop syncing the other", async () => {
    for (const stopped of ["refused", "otherData"] as const) {
      const { unmount } = setup({
        syncStatus: async () => ({
          ...OUT,
          scan: true,
          place: { kind: "server", label: "Your computer", computer: true },
          error: new TokenRefusedError("computer").message,
          stopped,
        }),
      });
      expect(await screen.findByRole("button", { name: "Scan the code again" })).toHaveClass(
        "k-btn--primary",
      );
      const stop = screen.getByRole("button", { name: "Stop syncing…" });
      expect(stop).toHaveClass("k-btn--ghost");
      expect(stop).not.toHaveClass("k-btn--primary");
      unmount();
    }
  });

  it("a stopped device has no passphrase buttons: they would change data it no longer syncs", async () => {
    for (const stopped of ["loggedOut", "refused", "otherData"] as const) {
      const { unmount } = setup({ syncStatus: async () => ({ ...OUT, stopped }) });
      expect(await screen.findByText("Sync is stopped")).toBeVisible();
      expect(screen.queryByRole("button", { name: /^Passphrase and recovery key/ })).toBeNull();
      unmount();
    }
    setup({ syncStatus: async () => ({ ...OUT, error: null, stopped: null }) });
    expect(
      await screen.findByRole("button", { name: /^Passphrase and recovery key/ }),
    ).toBeVisible();
  });
});

/** What the rows D1, D3, D8 and D13 do, first written against the page of 0.4. */
describe("Your devices, as it was", { timeout: 20_000 }, () => {
  const HOUR = 3_600_000;
  const on = (over: Partial<SyncStatus> = {}): SyncStatus => ({
    ...OFF,
    place: { kind: "server", label: "Vuurtoren server · vuurtoren.example" },
    last: { at: Date.now() - 2 * 60_000, sent: 3, received: 2 },
    devices: [
      { id: "a", name: "Laptop", at: Date.now(), self: true },
      { id: "b", name: "Pixel 8", at: Date.now() - 3 * HOUR, self: false },
    ],
    ...over,
  });

  it("D1: says when it last synced, and what was sent and received", async () => {
    setup({ syncStatus: async () => on() });
    expect(await screen.findByText(/2 minutes ago/)).toBeVisible();
    expect(screen.getByText(/3 sent, 2 received/)).toBeVisible();
  });

  it("D1: a sync that moved nothing has no counts", async () => {
    setup({ syncStatus: async () => on({ last: { at: Date.now(), sent: 0, received: 0 } }) });
    expect(await screen.findByText(/just now/)).toBeVisible();
    expect(screen.queryByText(/ sent, /)).toBeNull();
  });

  it("D3: a server that can't be reached is said, and Sync now stays", async () => {
    const error = "Cannot reach your server.";
    setup({ syncStatus: async () => on({ error }) });
    expect(await screen.findByRole("button", { name: "Sync now" })).toBeEnabled();
    expect(
      screen.getByText(
        "Your server cannot be reached right now. What you read and practice is saved on this computer and syncs when your server is back.",
      ),
    ).toBeVisible();
  });

  it("D8: lists the other devices, with when each synced", async () => {
    setup({ syncStatus: async () => on() });
    const phone = (await screen.findByText("Pixel 8")).closest("li")!;
    expect(phone).toHaveTextContent(/synced 3 hours ago/i);
  });

  it("D13: a made passphrase stands in the field as text, to write down", async () => {
    const { user } = setup({ syncStatus: async () => on() });
    await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
    expect(screen.getByLabelText("New passphrase")).toHaveAttribute("type", "password");
    await user.click(screen.getByRole("button", { name: "Make a passphrase for me" }));
    const field = screen.getByLabelText("New passphrase");
    expect(field).toHaveAttribute("type", "text");
    expect((field as HTMLInputElement).value.split("-")).toHaveLength(5);
    expect(screen.getByText("Write it down somewhere safe.")).toBeVisible();
  });
});

/** The new look: one state at a time decides the page. */
describe("Your devices, its states", { timeout: 20_000 }, () => {
  const TEN = new Date(2026, 11, 24, 10, 42).getTime();
  const on = (over: Partial<SyncStatus> = {}): SyncStatus => ({
    ...OFF,
    deviceName: "Pixel 8",
    place: { kind: "server", label: "Vuurtoren server · vuurtoren.example" },
    last: { at: Date.now() - 2 * 60_000, sent: 0, received: 0 },
    devices: [{ id: "b", name: "Laptop", at: TEN, self: false }],
    ...over,
  });
  const show = (over: Partial<SyncStatus>, more: Partial<AppServices> = {}) =>
    setup({ syncStatus: async () => on(over), ...more });
  const away = { error: "Cannot reach your server.", errorSince: TEN };
  const loggedOut = {
    stopped: "loggedOut" as const,
    error: new LoggedOutError().message,
    errorSince: TEN,
  };
  const restored = { restored: true, error: "Two devices use the same connection to your server." };
  const computer = { kind: "server" as const, label: "Your computer", computer: true };
  const row = () => screen.getByRole("button", { name: /^Passphrase and recovery key/ });

  beforeEach(() => {
    vi.useFakeTimers({ now: TEN + 60_000, shouldAdvanceTime: true, toFake: ["Date"] });
  });
  afterEach(() => vi.useRealTimers());

  it.each<[string, Partial<SyncStatus>, string[]]>([
    ["on", {}, []],
    ["away", away, []],
    ["the last sync did not finish", { error: "Your server is full." }, []],
    ["locked", { needsKey: true, error: "No key." }, ["Unlock sync"]],
    ["logged out", loggedOut, ["Stop syncing…"]],
    ["restored", restored, ["Stop syncing…"]],
    ["a computer to scan", { ...loggedOut, scan: true, place: computer }, ["Scan the code again"]],
    ["new", { place: null }, ["Next"]],
    ["new, on a phone", { place: null, scan: true }, []],
    ["paired", { place: null, paired: "https://a.example" }, []],
  ])("one filled button at most in each state: %s", async (_, over, filled) => {
    show(over);
    const page = (await screen.findByRole("heading", { level: 1, name: "Your devices" })).closest(
      ".settings-panel",
    )!;
    await waitFor(() => expect(page.querySelector(".k-skeleton")).toBeNull());
    expect([...page.querySelectorAll(".k-btn--primary")].map((b) => b.textContent)).toEqual(filled);
  });

  it("while the server is away, the passphrase waits, and Sync now does not", async () => {
    const syncNow = vi.fn(async () => on());
    const { user } = show(away, { syncNow });
    expect(await screen.findByText("Not reachable since 10:42")).toBeVisible();
    expect(row()).toHaveAttribute("aria-disabled", "true");
    await user.click(row());
    expect(screen.queryByLabelText("New passphrase")).toBeNull();
    await user.click(screen.getByRole("button", { name: "Sync now" }));
    expect(syncNow).toHaveBeenCalledOnce();
    // The other devices say the time, since nothing newer is known.
    expect(screen.getByText("Last synced at 10:42")).toBeVisible();
  });

  it("while a computer's place is away, connecting a phone waits, and a code that shows stays", async () => {
    const lan = {
      phones: async () => [],
      start: async () => ({
        port: 47120,
        fingerprint: "ab".repeat(32),
        addresses: ["192.168.1.20"],
        placeDir: "/data",
      }),
      code: async () => "ABCDE-FGHJK",
    };
    const real = currentDevice();
    vi.mocked(currentDevice).mockReturnValue({ ...real, bridge: { lan } } as never);
    let status: SyncStatus = { ...OFF };
    const folder = { kind: "folder" as const, label: "Folder · Sync" };
    const { user } = setup({
      syncStatus: async () => status,
      startForPhones: async () => {
        status = on({ place: folder });
        return { ...status, recoveryKey: "CCCC-DDDD", folder: "/data" };
      },
      phoneHandover: async () => "S0VZ",
    });
    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    // Sync is on now: the new key first, then the page around the code, which is another.
    await user.click(await screen.findByRole("button", { name: "I have saved it" }));
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    expect(screen.getByText("ABCDE-FGHJK")).toBeVisible();
    await user.click(row());
    await user.click(screen.getByRole("button", { name: "Your devices" }));
    expect(await screen.findByText("ABCDE-FGHJK")).toBeVisible();
    cleanup();

    status = on({ place: folder, error: "Cannot reach the folder.", errorSince: TEN });
    setup({
      syncStatus: async () => status,
      startForPhones: async () => ({ ...status, recoveryKey: null, folder: "/data" }),
      phoneHandover: async () => null,
    });
    expect(await screen.findByText("Not reachable since 10:42")).toBeVisible();
    expect(screen.getByRole("button", { name: "Show the QR code" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Sync now" })).toBeEnabled();
    vi.mocked(currentDevice).mockReturnValue(real);
  });

  it("a server that answered with an error is not called out of reach", async () => {
    show({ error: "Your server is full." });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "The last sync did not finish. Your server is full. Your changes stay on this device.",
    );
    expect(screen.queryByText(/cannot be reached/)).toBeNull();
    expect(screen.queryByText(/^In sync/)).toBeNull();
    expect(row()).not.toHaveAttribute("aria-disabled");
  });

  it("a phone away from its computer is offered its code, and no server is named", async () => {
    show({ error: "Cannot reach your computer.", errorSince: TEN, scan: true, place: computer });
    expect(
      await screen.findByText(/^Your computer cannot be reached right now\./),
    ).toHaveTextContent("syncs when your computer is back.");
    expect(screen.getByRole("button", { name: "Scan the code again" })).toBeVisible();
    expect(screen.queryByText(/The server cannot read it/)).toBeNull();
  });

  it("the time of a log-out is written in the device's own time", async () => {
    show(loggedOut);
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your server logged this computer out. What you read and practice is saved on this computer. To sync again, press Stop syncing, then connect this computer again with a new pairing code from your server's page.",
    );
  });

  it("a log-out from before the app kept the time has none", async () => {
    show({ ...loggedOut, errorSince: null });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "Your server logged this computer out. What you read",
    );
  });

  it("a restored backup says so, and Stop syncing is the next step", async () => {
    const stopSync = vi.fn(async () => undefined);
    const { user } = show(restored, { stopSync });
    expect(await screen.findByRole("alert")).toHaveTextContent(
      "You restored a backup, so this computer has to be connected again. Press Stop syncing, then connect this computer again with a new pairing code.",
    );
    expect(screen.queryByText(/Two devices use/)).toBeNull();
    expect(screen.queryByRole("button", { name: "Sync now" })).toBeNull();
    await user.click(screen.getByRole("button", { name: "Stop syncing…" }));
    expect(stopSync).not.toHaveBeenCalled();
    await user.click(screen.getByRole("button", { name: "Stop syncing" }));
    expect(stopSync).toHaveBeenCalledOnce();
  });

  it("without sync the page's head says what sync does, and what the server can read", async () => {
    show({ place: null });
    const line = await screen.findByText(
      "Sync keeps the same words, texts and progress on your phone and your computer.",
    );
    expect(line.closest("header")).toContainElement(
      screen.getByRole("heading", { level: 1, name: "Your devices" }),
    );
    expect(
      screen.getByText("Sync is encrypted with your passphrase. The server cannot read it."),
    ).toBeVisible();
  });

  it("Stop syncing asks first, and Cancel stops nothing", async () => {
    const stopSync = vi.fn(async () => undefined);
    const { user } = show({}, { stopSync });
    await user.click(await screen.findByRole("button", { name: "Stop syncing…" }));
    const ask = screen.getByRole("alertdialog", { name: "Stop syncing on this computer?" });
    expect(ask).toHaveTextContent("Your data stays here, and you can set up sync again later.");
    await user.click(within(ask).getByRole("button", { name: "Cancel" }));
    expect(stopSync).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).toBeNull();
  });

  it("locked: the recovery key opens it too, and the passphrase can be shown", async () => {
    const { user } = show({ needsKey: true, error: "No key." });
    expect(await screen.findByText("Sync is locked")).toBeVisible();
    const field = screen.getByLabelText("Enter passphrase");
    expect(field).toHaveAttribute("autocomplete", "current-password");
    expect(screen.getByText("You can also enter your recovery key.")).toBeVisible();
    await user.click(screen.getByRole("checkbox", { name: "Show the passphrase" }));
    expect(field).toHaveAttribute("type", "text");
    expect(field).not.toHaveFocus();
  });

  it("a change of state is told once, and does not take the focus", async () => {
    let status = on();
    const { user, unmount } = setup({
      syncStatus: async () => status,
      syncNow: async () => status,
    });
    const now = await screen.findByRole("button", { name: "Sync now" });
    status = on(away);
    await user.click(now);
    const line = await screen.findByText(/^Your server cannot be reached right now/);
    const page = line.closest(".settings-panel")!;
    const told = [...page.querySelectorAll("[role=status], [role=alert]")].filter((e) =>
      e.textContent?.match(/reach/),
    );
    expect(told).toHaveLength(1);
    expect(screen.getByRole("button", { name: "Sync now" })).toHaveFocus();
    unmount();
  });

  it("the recovery key comes back after a reload until I have saved it", async () => {
    sessionStorage.setItem("vuurtoren.sync.recovery", "AAAA-BBBB");
    const first = show({});
    expect(await screen.findByRole("heading", { name: "Your recovery key" })).toBeVisible();
    expect(
      screen.getByText(
        "Keep it in a password manager or on paper. You see it only once, and it opens your data if you forget the passphrase.",
      ),
    ).toBeVisible();
    first.unmount();
    const again = show({});
    expect(await screen.findByText("AAAA-BBBB")).toBeVisible();
    await again.user.click(screen.getByRole("button", { name: "I have saved it" }));
    again.unmount();
    show({});
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    expect(screen.queryByText("AAAA-BBBB")).toBeNull();
  });

  it("the page of the passphrase: both fields can be shown, and Back goes to Your devices", async () => {
    const { user } = show({});
    await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
    expect(
      screen.getByRole("heading", { level: 1, name: "Passphrase and recovery key" }),
    ).toHaveFocus();
    const fields = ["Current passphrase or recovery key", "New passphrase"].map((l) =>
      screen.getByLabelText(l),
    );
    for (const box of screen.getAllByRole("checkbox", { name: "Show the passphrase" }))
      await user.click(box);
    for (const f of fields) expect(f).toHaveAttribute("type", "text");
    expect(fields.map((f) => f.getAttribute("autocomplete"))).toEqual([
      "current-password",
      "new-password",
    ]);
    act(() => void closeTopmost());
    expect(await screen.findByText(/^In sync/)).toBeVisible();
    // Where it was opened.
    expect(row()).toHaveFocus();
  });

  it("the page of the passphrase waits when the server goes away or sync stops", async () => {
    let status = on();
    const { user } = setup({ syncStatus: async () => status });
    await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
    await user.type(screen.getByLabelText("Current passphrase or recovery key"), "oude zin hier");
    await user.type(screen.getByLabelText("New passphrase"), "nieuwe zin hier");
    const change = screen.getByRole("button", { name: "Change passphrase" });
    const renew = screen.getByRole("button", { name: "Make a new recovery key" });
    expect(change).toBeEnabled();
    expect(renew).toBeEnabled();
    for (const [next, said] of [
      [on(away), /^Your server cannot be reached right now/],
      [on(loggedOut), "Sync is stopped"],
    ] as const) {
      status = next;
      // The page looks again by itself, since a failed sync refetches nothing.
      expect(
        await within(change.closest("form")!.parentElement!).findByText(
          said,
          {},
          { timeout: 8000 },
        ),
      ).toBeVisible();
      expect(change).toBeDisabled();
      expect(renew).toBeDisabled();
      // What was typed stays.
      expect(screen.getByLabelText("New passphrase")).toHaveValue("nieuwe zin hier");
    }
  });
});

// The profile read before the device connected is still fresh in the app: kept, it would be the
// newer one at the next change and move the words on every device.
describe("Your words right after this device connects (S67)", { timeout: 30_000 }, () => {
  afterEach(closeDevices);
  const LINK =
    "https://vuurtoren.app/connect#server=https%3A%2F%2Fhome.example.org&code=ABCDE-FGHJK";
  const SCANNED = `https://vuurtoren.app/connect#lan=192.168.1.20%3A47120&cert=${"a".repeat(64)}&code=ABCDE-FGHJK`;

  it.each(["its link", "a typed link", "the code scanned again"] as const)(
    "a change keeps the computer's words in Anki (%s)",
    async (by) => {
      const { device, settle } = account();
      const computer = await device();
      const anki = defaultProfile("nl", [{ deck: "Dutch::Core 2k" }], "connected");
      await computer.save(anki);
      await computer.start();
      const phone = await device();
      await phone.save(defaultProfile("nl"));
      const join = () => phone.sync.setUpSync(PLACE, "join", PASS, "Phone");
      const base = createMockServices({ latencyMs: 0 });
      const history = createMemoryHistory({ initialEntries: ["/settings?section=words"] });
      const services: AppServices = {
        ...base,
        languageProfile: phone.profile,
        saveLanguageProfile: phone.save,
        syncStatus:
          by === "the code scanned again"
            ? // Paired with the computer and out of reach until the code is scanned again.
              async () => ({
                ...(await base.syncStatus()),
                scan: true,
                place: { kind: "server", label: "my computer", computer: true },
                error: "Not reached",
              })
            : async () => ({ ...(await phone.sync.syncStatus()), scan: by === "its link" }),
        pendingConnectLink: async () => (by === "its link" ? LINK : null),
        scanConnectLink: async () => SCANNED,
        connectServer: join,
      };
      delete services.autoSync;
      render(<App services={services} history={history} />);
      const user = userEvent.setup();
      await screen.findByLabelText("Default deck");

      act(() => history.push("/settings?section=devices"));
      if (by === "a typed link") {
        await user.type(await screen.findByLabelText("Link or server address"), LINK);
      }
      if (by === "its link") {
        await screen.findByRole("heading", { name: "Connect to home.example.org?" });
      }
      await user.click(
        await screen.findByRole("button", {
          name: by === "the code scanned again" ? "Scan the code again" : "Connect",
        }),
      );
      await waitFor(async () => expect((await phone.profile())?.mode).toBe("connected"), {
        timeout: 10_000,
      });

      act(() => history.push("/settings?section=words"));
      // The screen is the one for words in Anki, with the computer's deck.
      await expect
        .soft(screen.findByRole("heading", { name: "Decks Vuurtoren reads" }))
        .resolves.toBeVisible();
      await user.type(screen.getByLabelText("Default deck"), "x");
      await screen.findByText("Saved");
      await settle(phone, computer);
      expect(await computer.profile()).toMatchObject({ mode: "connected", sources: anki.sources });
    },
  );

  // Another device's change that arrives while Your words is open stays, also after a change here.
  it("a second change keeps what came in by sync meanwhile", async () => {
    const { device, settle } = account();
    const computer = await device();
    const before = defaultProfile("nl", [{ deck: "Dutch::Core 2k" }], "connected");
    await computer.save(before);
    await computer.start();
    const phone = await device();
    await phone.join();
    let synced = 0;
    const services: AppServices = {
      ...createMockServices({ latencyMs: 0 }),
      languageProfile: phone.profile,
      saveLanguageProfile: phone.save,
      autoSync: async () => {
        await phone.sync.syncNow();
        synced++;
        return true;
      },
    };
    const history = createMemoryHistory({ initialEntries: ["/settings?section=words"] });
    render(<App services={services} history={history} />);
    const user = userEvent.setup();
    await user.type(await screen.findByLabelText("Default deck"), "x");
    await screen.findByText("Saved");
    await settle(phone, computer);

    const after = defaultProfile("nl", [{ deck: "Nederlands" }], "connected");
    await computer.save({ ...after, destinations: (await computer.profile())!.destinations });
    await computer.sync.syncNow();
    const seen = synced;
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(synced).toBeGreaterThan(seen), { timeout: 10_000 });

    await user.type(screen.getByLabelText("Default deck"), "y");
    await waitFor(
      async () => expect((await phone.profile())?.destinations.default).toMatch(/xy$/),
      { timeout: 10_000 },
    );
    await settle(phone, computer);
    expect((await computer.profile())?.sources).toEqual(after.sources);
  });
});

describe("Your devices, connecting", { timeout: 20_000 }, () => {
  const PHONE: SyncStatus = { ...OFF, scan: true, deviceName: "Pixel 8" };
  const row = () => screen.findByRole("button", { name: /^Connect with a pairing code/ });
  const filled = () =>
    [...document.querySelectorAll(".settings-panel .k-btn--primary")]
      .filter((b) => !b.closest("[hidden]"))
      .map((b) => b.textContent);

  it("a phone has one filled button, Scan the code", async () => {
    const { user } = setup({ syncStatus: async () => PHONE });
    const open = await row();
    expect(open).toHaveTextContent("Scan the QR code on your computer or on your server's page.");
    expect(filled()).toEqual([]);
    await user.click(open);
    expect(
      await screen.findByRole("heading", { level: 1, name: "Connect with a pairing code" }),
    ).toBeVisible();
    expect(filled()).toEqual(["Scan the code"]);
  });

  it("Connect manually keeps what was typed when the scanner opens and closes", async () => {
    let finish: (read: string | null) => void = () => {};
    const { user } = setup({
      syncStatus: async () => PHONE,
      scanConnectLink: () => new Promise<string | null>((resolve) => (finish = resolve)),
      cancelScan: async () => finish(null),
    });
    await user.click(await row());
    await user.click(await screen.findByText("Connect manually"));
    await user.type(screen.getByLabelText("Link or server address"), "a.example.org");
    await user.type(screen.getByLabelText("Pairing code"), "ABCDE");
    await user.click(screen.getByRole("button", { name: "Scan the code" }));
    await user.click(
      within(await screen.findByRole("dialog")).getByRole("button", { name: "Cancel" }),
    );
    expect(screen.getByLabelText("Link or server address")).toHaveValue("a.example.org");
    // And one step back and in again.
    await user.click(screen.getByRole("button", { name: "Your devices" }));
    await user.click(await row());
    expect(screen.getByLabelText("Pairing code")).toHaveValue("ABCDE");
  });

  it("Join asks for the passphrase and never shows a recovery key", async () => {
    let status: SyncStatus = { ...PHONE, paired: "https://sync.example.nl" };
    const setUpSync = vi.fn(async () => {
      status = { ...status, place: { kind: "server", label: "Vuurtoren server" } };
      return { ...status, created: false, recoveryKey: null };
    });
    const { user } = setup({ syncStatus: async () => status, setUpSync: setUpSync as never });
    await openJoin(user);
    expect(await screen.findByRole("heading", { name: "Join your synced data" })).toBeVisible();
    expect(screen.getByText("Enter the passphrase you chose on your other device.")).toBeVisible();
    expect(screen.getByText("This device is connected to sync.example.nl.")).toBeVisible();
    await user.type(screen.getByLabelText("Passphrase or recovery key"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    await waitFor(() => expect(setUpSync).toHaveBeenCalledOnce());
    expect(setUpSync.mock.calls[0]).toEqual([
      { kind: "server", url: "https://sync.example.nl", token: "", kept: true },
      "join",
      "lange zinnen lezen",
      "Pixel 8",
      expect.any(Function),
    ]);
    expect(screen.queryByText("Your recovery key")).toBeNull();
  });

  it("Android's Back closes the scanner, then the form, then the page", async () => {
    let finish: (read: string | null) => void = () => {};
    const { user } = setup({
      syncStatus: async () => PHONE,
      scanConnectLink: () => new Promise<string | null>((resolve) => (finish = resolve)),
      cancelScan: async () => finish(null),
    });
    await user.click(await row());
    await user.click(await screen.findByRole("button", { name: "Scan the code" }));
    await screen.findByRole("dialog");
    act(() => void closeTopmost());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(
      screen.getByRole("heading", { level: 1, name: "Connect with a pairing code" }),
    ).toBeVisible();
    act(() => void closeTopmost());
    expect(await screen.findByRole("heading", { level: 1, name: "Your devices" })).toBeVisible();
    // Nothing is left on top: the next Back leaves the page.
    expect(closeTopmost()).toBe(false);
  });

  it("the first code turns sync on: the recovery key stays until it is saved", async () => {
    const real = currentDevice();
    const lan = {
      phones: async () => [],
      start: async () => ({
        port: 47120,
        fingerprint: "ab".repeat(32),
        addresses: ["192.168.1.20"],
        placeDir: "/data",
      }),
      code: async () => "ABCDE-FGHJK",
    };
    vi.mocked(currentDevice).mockReturnValue({ ...real, bridge: { lan } } as never);
    const { user } = setup({
      syncStatus: async () => OFF,
      startForPhones: (async () => ({ recoveryKey: "CCCC-DDDD", folder: "/data" })) as never,
      phoneHandover: async () => "S0VZ",
    });
    await user.click(await screen.findByRole("button", { name: "Show the QR code" }));
    expect(await screen.findByRole("heading", { name: "Your recovery key" })).toBeVisible();
    expect(screen.getByText("CCCC-DDDD")).toBeVisible();
    await user.click(screen.getByRole("button", { name: "I have saved it" }));
    expect(screen.queryByText("CCCC-DDDD")).toBeNull();
    expect(screen.getByText("ABCDE-FGHJK")).toBeVisible();
    vi.mocked(currentDevice).mockReturnValue(real);
  });
});

describe("Settings → Your devices: Start and Join on their own pages", { timeout: 20_000 }, () => {
  const PAIRED: SyncStatus = { ...OFF, paired: "https://vuurtoren.example.org" };
  const row = (name: RegExp) => screen.findByRole("button", { name });
  const START = /^Start syncing from this device/;
  const JOIN = /^Join your synced data/;

  it("a row opens the page, with its address; a browser's Back goes to Your devices", async () => {
    const { user, history } = setup({ syncStatus: async () => PAIRED });
    expect(
      await screen.findByText("This device is connected to vuurtoren.example.org."),
    ).toBeVisible();
    for (const [name, page, title, field] of [
      [JOIN, "join", "Join your synced data", "Passphrase or recovery key"],
      [START, "start", "Start syncing from this device", "Passphrase"],
    ] as const) {
      await user.click(await row(name));
      expect(await screen.findByRole("heading", { level: 1, name: title })).toBeVisible();
      expect(history.location.search).toContain(`page=${page}`);
      // The page alone: no list, Advanced or the line about encryption.
      expect(screen.getByText("Advanced")).not.toBeVisible();
      expect(screen.queryByText(/^Sync is encrypted/)).toBeNull();
      expect(screen.getByRole("button", { name: "Change server…" })).toBeVisible();
      await user.type(screen.getByLabelText(field), "lange zinnen lezen");
      expect(history.location.href).not.toContain("lange");
      act(() => history.back());
      expect(await row(name)).toBeVisible();
      // The passphrase does not outlive leaving the form.
      await user.click(await row(name));
      expect(screen.getByLabelText(field)).toHaveValue("");
      await user.click(screen.getByRole("button", { name: "Back" }));
      expect(await row(name)).toBeVisible();
    }
  });

  it("Android's Back goes from the page to Your devices", async () => {
    const { user } = setup({ syncStatus: async () => PAIRED });
    await user.click(await row(START));
    expect(await screen.findByRole("heading", { level: 1, name: START })).toBeVisible();
    act(() => void closeTopmost());
    expect(await row(START)).toBeVisible();
  });

  it("a try that runs is not started twice after going back", async () => {
    const setUpSync = vi.fn(() => new Promise<never>(() => undefined));
    const { user, history } = setup({ syncStatus: async () => PAIRED, setUpSync });
    await user.click(await row(JOIN));
    await user.type(screen.getByLabelText("Passphrase or recovery key"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    act(() => history.back());
    await user.click(await row(JOIN));
    expect(screen.getByRole("button", { name: /Join and sync/ })).toHaveAttribute(
      "aria-disabled",
      "true",
    );
    expect(setUpSync).toHaveBeenCalledTimes(1);
  });

  it("opened without a connection being made, the address leads to Your devices", async () => {
    for (const page of ["join", "start"]) {
      const { history, unmount } = setup(
        { syncStatus: async () => OFF },
        `/settings?section=devices&page=${page}`,
      );
      expect(await screen.findByRole("heading", { level: 1, name: "Your devices" })).toBeVisible();
      await waitFor(() => expect(history.location.search).not.toContain("page="));
      unmount();
    }
  });
});

describe("Settings → Your devices: a failed try and a browser's Back", { timeout: 20_000 }, () => {
  const PAIRED: SyncStatus = { ...OFF, paired: "https://vuurtoren.example.org" };
  const fails = async (): Promise<never> => {
    throw new Error("That did not work.");
  };

  it("after a failed code or password the focus is in that field", async () => {
    const { user } = setup({ syncStatus: async () => OFF, connectServer: fails });
    const address = await screen.findByLabelText("Link or server address");
    await user.type(address, "vuurtoren.example.org");
    await user.type(screen.getByLabelText("Pairing code"), "abcde fghjk");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.getByLabelText("Pairing code")).toHaveFocus());
    await user.click(screen.getByRole("radio", { name: "Username and password" }));
    await user.type(screen.getByLabelText("Username"), "anna");
    await user.type(screen.getByLabelText("Password"), "geheim");
    await user.click(screen.getByRole("button", { name: "Connect" }));
    await waitFor(() => expect(screen.getByLabelText("Password")).toHaveFocus());
  });

  it("after a failed passphrase of Join the focus is in that field", async () => {
    const { user } = setup({ syncStatus: async () => PAIRED, setUpSync: fails });
    await openJoin(user);
    const field = screen.getByLabelText("Passphrase or recovery key");
    await user.type(field, "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Join and sync" }));
    expect(await screen.findByRole("alert")).toHaveTextContent("That did not work.");
    expect(field).toHaveFocus();
    expect(field).toHaveValue("lange zinnen lezen");
  });

  it.each([
    ["Connect with a pairing code", { ...OFF, scan: true }, /^Connect with a pairing code/],
    ["Join your synced data", PAIRED, /^Join your synced data/],
    ["Start syncing from this device", PAIRED, /^Start syncing from this device/],
    [
      "Passphrase and recovery key",
      { ...OFF, place: { kind: "server" as const, label: "Vuurtoren server" } },
      /^Passphrase and recovery key/,
    ],
  ])("a browser's Back leaves the page %s", async (title, status, name) => {
    const { user, history } = setup({ syncStatus: async () => status });
    await user.click(await screen.findByRole("button", { name }));
    expect(await screen.findByRole("heading", { level: 1, name: title })).toBeVisible();
    act(() => history.back());
    expect(await screen.findByRole("heading", { level: 1, name: "Your devices" })).toBeVisible();
    expect(screen.queryByRole("heading", { level: 1, name: title })).toBeNull();
    await waitFor(() => expect(screen.getByRole("button", { name })).toHaveFocus());
  });
});

describe("Your devices: the focus when what was pressed goes", { timeout: 20_000 }, () => {
  const place = { kind: "server" as const, label: "Vuurtoren server · vuurtoren.example" };

  it("Change server… puts it on the question, and Cancel on the button again", async () => {
    const { user } = setup({
      syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }),
    });
    await openJoin(user);
    await user.click(screen.getByRole("button", { name: "Change server…" }));
    expect(screen.getByRole("group", { name: "Change server" })).toHaveFocus();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByRole("button", { name: "Change server…" })).toHaveFocus();
  });

  it("Unlock sync puts it on this device", async () => {
    let status: SyncStatus = { ...OFF, place, needsKey: true, error: "No key." };
    const { user } = setup({
      syncStatus: async () => status,
      unlockSync: async () => (status = { ...OFF, place, last: { at: 1, sent: 0, received: 0 } }),
    });
    await user.type(await screen.findByLabelText("Enter passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Unlock sync" }));
    expect(await screen.findByText("In sync")).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 2, name: /^This (phone|computer)$/ }),
    ).toHaveFocus();
  });

  it("Yes, it was this device puts it on the other devices, or on this one when none is left", async () => {
    const dev = (id: string, name: string, self = false) => ({ id, name, at: 1, self });
    let status: SyncStatus = {
      ...OFF,
      place,
      last: { at: 1, sent: 0, received: 0 },
      devices: [dev("a", "Phone", true), dev("b", "Phone"), dev("c", "Phone")],
    };
    const { user } = setup({
      syncStatus: async () => status,
      replaceDevice: async (id) =>
        (status = { ...status, devices: status.devices.filter((d) => d.id !== id) }),
    });
    const yes = { name: "Yes, it was this device" };
    await user.click((await screen.findAllByRole("button", yes))[0]!);
    await waitFor(() => expect(screen.getAllByRole("button", yes)).toHaveLength(1));
    expect(screen.getByRole("heading", { name: "Your other devices" })).toHaveFocus();
    await user.click(screen.getByRole("button", yes));
    await waitFor(() => expect(screen.queryByRole("button", yes)).toBeNull());
    expect(
      screen.getByRole("heading", { level: 2, name: /^This (phone|computer)$/ }),
    ).toHaveFocus();
  });

  it.each(["Change passphrase", "Make a new recovery key"])(
    "%s with a wrong passphrase puts it in that field",
    async (press) => {
      const fails = async (): Promise<never> => {
        throw new Error("That did not work.");
      };
      const { user } = setup({
        syncStatus: async () => ({ ...OFF, place }),
        changeSyncPassphrase: fails,
        newSyncRecoveryKey: fails,
      });
      await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
      const current = screen.getByLabelText("Current passphrase or recovery key");
      await user.type(current, "lange zinnen lezen");
      await user.type(screen.getByLabelText("New passphrase"), "korte zinnen lezen");
      await user.click(screen.getByRole("button", { name: press }));
      expect(await screen.findByRole("alert")).toHaveTextContent("That did not work.");
      expect(current).toHaveFocus();
    },
  );
});

describe(
  "Your devices: a row that leads to a page has the small angle",
  { timeout: 20_000 },
  () => {
    const sign = async (name: RegExp) =>
      (await screen.findByRole("button", { name })).querySelector("svg.k-row-go")?.classList;

    it("Connect with a pairing code", async () => {
      setup({ syncStatus: async () => ({ ...OFF, scan: true }) });
      expect(await sign(/^Connect with a pairing code/)).toContain("lucide-chevron-right");
    });

    it("Start and Join", async () => {
      setup({ syncStatus: async () => ({ ...OFF, paired: "https://vuurtoren.example.org" }) });
      expect(await sign(/^Start syncing from this device/)).toContain("lucide-chevron-right");
      expect(await sign(/^Join your synced data/)).toContain("lucide-chevron-right");
    });

    it("Passphrase and recovery key", async () => {
      setup({
        syncStatus: async () => ({ ...OFF, place: { kind: "server", label: "Your server" } }),
      });
      expect(await sign(/^Passphrase and recovery key/)).toContain("lucide-chevron-right");
    });
  },
);
