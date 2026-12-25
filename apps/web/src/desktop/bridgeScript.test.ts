import { readFileSync } from "node:fs";
import { describe, expect, it, vi } from "vitest";
import type { DesktopBridge } from "./bridge.js";

/** Run the script Tauri injects (apps/desktop/src-tauri/src/bridge.js) on a stand-in window. */
function loadBridge(os: string, extra: Record<string, unknown> = {}) {
  // Tests run from apps/web.
  const source = readFileSync("../desktop/src-tauri/src/bridge.js", "utf8")
    .replace('"__HOME_ORIGIN__"', JSON.stringify("tauri://localhost"))
    .replace('"__OS__"', JSON.stringify(os));
  const invoke = vi.fn(() => Promise.resolve());
  const win: Record<string, unknown> = { __TAURI_INTERNALS__: { invoke }, ...extra };
  new Function("window", "location", source)(win, { protocol: "tauri:", host: "localhost" });
  return { bridge: win.__VUURTOREN_DESKTOP__ as DesktopBridge, invoke };
}

describe("Android Back on the start of a tab", () => {
  it("moves the app to the background and leaves the process running", async () => {
    const leave = vi.fn();
    const { bridge, invoke } = loadBridge("android", { VuurtorenApp: { leave } });
    await bridge.back?.exit();
    expect(leave).toHaveBeenCalledOnce();
    // app_exit finished the activity, and Tauri then ended the process with exit(): native
    // threads still running crashed on its destroyed locks, and a launch in that second closed.
    expect(invoke).not.toHaveBeenCalled();
  });

  it("rejects, without throwing, when the activity's bridge is missing", async () => {
    const { bridge } = loadBridge("android");
    let result: Promise<void> | undefined;
    expect(() => {
      result = bridge.back?.exit();
    }).not.toThrow();
    await expect(result).rejects.toThrow();
  });
});

describe("opening the data", () => {
  it("names the page: the same one each time, another one after a reload", async () => {
    const pageOf = async (loaded: ReturnType<typeof loadBridge>) => {
      await loaded.bridge.db.open(false);
      const [cmd, args] = loaded.invoke.mock.lastCall as unknown as [string, { page: string }];
      expect(cmd).toBe("db_open");
      return args.page;
    };
    const first = loadBridge("linux");
    const page = await pageOf(first);
    expect(page).toMatch(/.{8,}/);
    expect(await pageOf(first)).toBe(page);
    expect(await pageOf(loadBridge("linux"))).not.toBe(page);
  });
});
