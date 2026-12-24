import { createMemoryHistory } from "@tanstack/react-router";
import { act, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { App } from "../../../App.js";
import { createMockServices } from "../../../services/mock.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import type { AppServices } from "../../../services/types.js";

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

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

const PAIRED: SyncStatus = { ...OFF, paired: "https://vuurtoren.example.org" };
const ON: SyncStatus = {
  ...OFF,
  place: { kind: "server", label: "Vuurtoren server · x" } as never,
  last: { at: Date.now(), sent: 0, received: 0 },
};
describe("Your devices, left in the middle", { timeout: 20_000 }, () => {
  it("a passphrase change that ends after leaving moves nobody", async () => {
    let done: () => void = () => undefined;
    const changeSyncPassphrase = vi.fn(() => new Promise<void>((r) => (done = r)));
    const { user, history } = setup(
      { syncStatus: async () => ON, changeSyncPassphrase },
      "/settings?section=ai",
    );
    await screen.findByRole("heading", { level: 1, name: /AI/ });
    act(() => history.push("/settings?section=devices"));
    await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
    await user.type(screen.getByLabelText("Current passphrase or recovery key"), "oude zin hier");
    await user.type(screen.getByLabelText("New passphrase"), "nieuwe zin hier");
    await user.click(screen.getByRole("button", { name: "Change passphrase" }));
    act(() => history.back());
    await screen.findByText(/^In sync/);
    const at = history.location.href;
    await act(async () => {
      done();
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(history.location.href).toBe(at);
  });
  it("a new recovery key that comes after leaving to another screen moves nobody", async () => {
    let done: (key: string) => void = () => undefined;
    const newSyncRecoveryKey = vi.fn(() => new Promise<string>((r) => (done = r)));
    const { user, history } = setup(
      { syncStatus: async () => ON, newSyncRecoveryKey },
      "/settings?section=devices",
    );
    await user.click(await screen.findByRole("button", { name: /^Passphrase and recovery key/ }));
    await user.type(screen.getByLabelText("Current passphrase or recovery key"), "oude zin hier");
    await user.click(screen.getByRole("button", { name: "Make a new recovery key" }));
    act(() => history.push("/words"));
    await waitFor(() => expect(screen.queryByLabelText("New passphrase")).toBeNull());
    const at = history.location.href;
    await act(async () => {
      done("KEY-1");
      await new Promise((r) => setTimeout(r, 100));
    });
    expect(sessionStorage.getItem("vuurtoren.sync.recovery")).toBe("KEY-1");
    expect(history.location.href).toBe(at);
  });
  it("Replace it after leaving never runs without a passphrase", async () => {
    localStorage.setItem("vuurtoren.flags.replaceSync", "1");
    const replaceSyncData = vi.fn(() => new Promise<never>(() => undefined));
    const { user, history } = setup({
      syncStatus: async () => PAIRED,
      replaceSyncData,
      setUpSync: async () => {
        throw new Error("This server already holds Vuurtoren sync data. Choose Join");
      },
    } as never);
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    await user.click(await screen.findByRole("button", { name: /^Replace it with/ }));
    act(() => history.back());
    await openStart(user);
    const b = screen.queryByRole("button", { name: "Replace it" });
    const again = screen.queryByRole("button", { name: /^Replace it with/ });
    if (again) await user.click(again);
    if (b) await user.click(b);
    localStorage.removeItem("vuurtoren.flags.replaceSync");
    expect(replaceSyncData.mock.calls.map((c) => (c as unknown[])[1])).toEqual([]);
    expect(await screen.findByLabelText("Passphrase")).toHaveValue("");
  });
  it("the passphrase and password under Advanced go when another page opens", async () => {
    const { user } = setup({
      syncStatus: async () => ({
        ...PAIRED,
        desktop: true,
        places: ["server", "folder", "webdav"],
      }),
    });
    await user.click(await screen.findByText("Advanced"));
    await user.click(await screen.findByRole("radio", { name: /Start syncing from this device/ }));
    await user.click(screen.getByRole("radio", { name: /WebDAV/ }));
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText("WebDAV address"), "https://a.example");
    await user.type(screen.getByLabelText("Username"), "a");
    await user.type(screen.getByLabelText("App password"), "geheim");
    await user.click(screen.getByRole("button", { name: "Next" }));
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await openJoin(user);
    expect([...document.querySelectorAll("input")].map((i) => i.value)).not.toContain(
      "lange zinnen lezen",
    );
  });
  it("two quick presses on Back stop at Your devices", async () => {
    const { user, history } = setup({ syncStatus: async () => PAIRED }, "/words");
    await screen.findAllByRole("heading");
    act(() => history.push("/settings?section=devices"));
    await openJoin(user);
    const b = screen.getByRole("button", { name: "Back" });
    act(() => {
      b.click();
      b.click();
    });
    await new Promise((r) => setTimeout(r, 200));
    expect(history.location.pathname).toBe("/settings");
  });
  it("opened again, the focus is on the page", async () => {
    const { user, history } = setup({ syncStatus: async () => PAIRED });
    await openJoin(user);
    act(() => history.back());
    await openJoin(user);
    expect(document.activeElement).not.toBe(document.body);
  });
  it("Start that fails leaves the focus in the form", async () => {
    const { user } = setup({
      syncStatus: async () => PAIRED,
      setUpSync: async () => {
        await new Promise((r) => setTimeout(r, 30));
        throw new Error("Cannot reach your server.");
      },
    });
    await openStart(user);
    await user.type(screen.getByLabelText("Passphrase"), "lange zinnen lezen");
    await user.click(screen.getByRole("button", { name: "Start syncing" }));
    await screen.findByRole("alert");
    expect(screen.getByLabelText("Passphrase")).toHaveFocus();
  });
});
