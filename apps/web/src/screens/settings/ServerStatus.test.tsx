import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { VuurtorenRepository } from "@app/db";
import { createLiveSettings } from "../../services/liveSettings.js";
import { ToastProvider } from "@app/ui";
import { ServicesProvider } from "../../services/context.js";
import { createMockServices } from "../../services/mock.js";
import type { LanguageHealth } from "../../services/types.js";
import { AppInfoProvider, type AppInfo } from "../../shell/AppInfo.js";
import { DevicesAdvanced } from "./devices/DevicesAdvanced.js";
import { ServerStatus } from "./ServerStatus.js";

const site = vi.hoisted(() => ({ on: false }));
vi.mock("../../platform/demoSite.js", async (load) => ({
  ...(await load<typeof import("../../platform/demoSite.js")>()),
  get DEMO_SITE() {
    return site.on;
  },
}));

function show(
  languageHealth: () => Promise<LanguageHealth>,
  qc = new QueryClient(),
  info: AppInfo = {},
) {
  const services = { ...createMockServices({ latencyMs: 0 }), languageHealth };
  const ui = (
    <QueryClientProvider client={qc}>
      <ServicesProvider services={services}>
        <AppInfoProvider value={info}>
          <ToastProvider>
            <ServerStatus />
          </ToastProvider>
        </AppInfoProvider>
      </ServicesProvider>
    </QueryClientProvider>
  );
  return { ...render(ui), qc };
}

describe("Server status asks the connection", () => {
  it("the server down: its row says so, and this computer's row has its own answer", async () => {
    show(
      async () => ({
        where: "server",
        url: "https://srv.example/nlp",
        error: "Failed to fetch",
        own: { url: "http://127.0.0.1:9000", health: { version: "3.1.4", data: {} } },
      }),
      new QueryClient(),
      mode("desktop"),
    );
    const status = await screen.findByRole("region", { name: "Server status" });
    expect(
      await within(status).findByText(
        /^On this computer, version 3\.1\.4, srv\.example can't be reached/,
      ),
    ).toBeVisible();
    expect(within(status).queryByText(/Not answering yet/)).toBeNull();
  });

  it("a paired phone shows the paired server's answer, asked with the bearer", async () => {
    const paired = vi.fn<(u: RequestInfo | URL, i?: RequestInit) => Promise<Response>>(
      async () => new Response(JSON.stringify({ status: "ok", version: "7.7.7" })),
    );
    const live = createLiveSettings({
      repo: { setting: async () => ({}) } as unknown as VuurtorenRepository,
      platform: {
        fetch: vi.fn() as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
      noOwnLanguageServer: true,
      languageServer: async () => ({
        url: "https://srv.example/nlp",
        token: "tok",
        fetch: paired as unknown as typeof fetch,
      }),
    });
    const services = { ...createMockServices({ latencyMs: 0 }), ...live.services };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services}>
          <ToastProvider>
            <ServerStatus />
          </ToastProvider>
        </ServicesProvider>
      </QueryClientProvider>,
    );
    expect(await screen.findByText(/At srv\.example, version 7\.7\.7/)).toBeVisible();
    expect(String(paired.mock.calls[0]![0])).toBe("https://srv.example/nlp/health");
    expect(new Headers(paired.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer tok");
  });
});

const mode = (m: "desktop" | "phone" | "browser"): AppInfo => ({
  data: { mode: m, persisted: null, persistent: true, secure: true, admin: {} as never },
});
const here = (health: object): LanguageHealth => ({
  where: "here",
  url: "http://127.0.0.1:9000",
  health: { version: "3.1.4", ...health } as never,
});

describe("Server status says where texts are analysed and what is missing", () => {
  it("the desktop app: on this computer, with the version", async () => {
    show(async () => here({ data: {} }), new QueryClient(), mode("desktop"));
    expect(await screen.findByText(/^On this computer, version 3\.1\.4/)).toBeVisible();
  });

  it("a reachable synced server: its host, and this computer as the fallback", async () => {
    show(async () => ({
      where: "server",
      url: "https://srv.example/nlp",
      health: { version: "1.0.0" },
      own: { url: "http://127.0.0.1:9000", health: { version: "3.1.4", data: {} } },
    }));
    expect(
      await screen.findByText(
        "At srv.example, or on this computer when the server can't be reached",
      ),
    ).toBeVisible();
  });

  it("a phone with no computer to ask, or a paired one that doesn't answer, reads offline", async () => {
    const { unmount } = show(
      async () => ({ where: "none", url: "", error: "no address" }),
      new QueryClient(),
      mode("phone"),
    );
    expect(await screen.findByText("Offline: this phone reads without its computer")).toBeVisible();
    unmount();
    show(
      async () => ({ where: "paired", url: "https://srv.example/nlp", error: "Failed to fetch" }),
      new QueryClient(),
      mode("phone"),
    );
    expect(await screen.findByText("Offline: this phone reads without its computer")).toBeVisible();
  });

  it("another device that can't reach its server keeps the error row", async () => {
    show(
      async () => ({ where: "paired", url: "https://srv.example/nlp", error: "Failed to fetch" }),
      new QueryClient(),
      mode("browser"),
    );
    expect(await screen.findByText(/Not reachable at https:\/\/srv\.example\/nlp/)).toBeVisible();
    expect(screen.queryByText(/Offline: this phone/)).toBeNull();
  });

  it("the desktop app that doesn't answer yet says so", async () => {
    show(
      async () => ({ where: "here", url: "http://127.0.0.1:9000", error: "refused" }),
      new QueryClient(),
      mode("desktop"),
    );
    expect(await screen.findByText(/Not answering yet \(refused\)/)).toBeVisible();
  });

  it("data: installing, available to download, not included; SyntaxDot and listen are not listed", async () => {
    show(
      async () =>
        here({
          data: {
            dictionary: false,
            sentences: false,
            translation: false,
            grammarExamples: true,
            syntaxdot: false,
            listen: false,
          },
          packs: {
            busy: true,
            items: {
              "dictionary-nl": { state: "missing", activity: "downloading" },
              "sentences-nl": { state: "outdated" },
            },
          },
        }),
      new QueryClient(),
      mode("desktop"),
    );
    const row = await screen.findByText(/^On this computer, version 3\.1\.4/);
    expect(row.textContent).toContain("installing: dictionary, example sentences");
    expect(row.textContent).toContain("not included: translation model");
    expect(row.textContent).not.toMatch(/syntaxdot|listen/i);
  });

  it("data a pack could supply, with nothing running, is available to download", async () => {
    show(
      async () =>
        here({
          data: { dictionary: false },
          packs: { busy: false, items: { "dictionary-nl": { state: "missing" } } },
        }),
      new QueryClient(),
      mode("desktop"),
    );
    const row = await screen.findByText(/^On this computer, version 3\.1\.4/);
    expect(row.textContent).toContain("available to download: dictionary");
  });

  it("present data is never listed as missing; an outdated pack goes in the copy only", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show(
      async () =>
        here({
          data: { dictionary: true },
          packs: { busy: false, items: { "dictionary-nl": { state: "outdated" } } },
        }),
      new QueryClient(),
      mode("desktop"),
    );
    const row = await screen.findByText(/^On this computer, version 3\.1\.4/);
    expect(row.textContent).toContain("all data present");
    screen.getByRole("button", { name: "Copy" }).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    expect(String((writeText.mock.calls[0] as unknown[])[0])).toContain("Data updates: dictionary");
  });

  it("the copied status keeps the address and versions", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show(async () => here({ data: {} }), new QueryClient(), mode("desktop"));
    await screen.findByText(/^On this computer, version 3\.1\.4/);
    screen.getByRole("button", { name: "Copy" }).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = String((writeText.mock.calls[0] as unknown[])[0]);
    expect(text).toContain("version 3.1.4");
    expect(text).toContain("http://127.0.0.1:9000");
  });
});

describe("Server status shows three rows and folds the rest", () => {
  const server = async (): Promise<LanguageHealth> => ({
    where: "server",
    url: "https://srv.example/nlp",
    health: { version: "1.0.0" },
    own: { url: "http://127.0.0.1:9000", health: { version: "3.1.4", data: {} } },
  });
  const desktop: AppInfo = {
    data: {
      ...mode("desktop").data!,
      admin: { info: async () => ({ sizeBytes: 38_000_000, eventCount: 1234 }) } as never,
    },
  };

  it("three rows, and the rest in Technical details", async () => {
    show(server, new QueryClient(), desktop);
    const fold = (await screen.findByText("Technical details")).closest("details")!;
    await screen.findByText(/^On this computer, version 3\.1\.4/);
    const names = (root: Element) => [...root.querySelectorAll("dt")].map((dt) => dt.textContent);
    const shown = screen.getByRole("region", { name: "Server status" }).querySelector("dl")!;
    expect(names(shown)).toEqual(["Vuurtoren", "Your data", "Texts are analyzed"]);
    expect(fold.contains(shown)).toBe(false);
    expect(fold.open).toBe(false);
    await vi.waitFor(() => expect(shown.textContent).toContain("On this computer, 36 MB"));
    expect(shown.textContent).not.toMatch(/·|events/);
    expect(shown.textContent).toMatch(/\d+\.\d+\.\d+.*, beta/);
    expect(names(fold)).toEqual(["This computer's language server", "Anki", "Secure context"]);
    expect(within(fold).getByRole("button", { name: "Copy", hidden: true })).toBeTruthy();
  });

  it("Copy still has the address and the versions, and no token or key", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
    show(server, new QueryClient(), desktop);
    await screen.findByText(/^On this computer, version 3\.1\.4/);
    await screen.findByText("On this computer, 36 MB");
    screen.getByRole("button", { name: "Copy", hidden: true }).click();
    await vi.waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = String((writeText.mock.calls[0] as unknown[])[0]);
    expect(text).toContain("Address: http://127.0.0.1:9000");
    expect(text).toContain("version 3.1.4");
    expect(text).toMatch(/Vuurtoren: \d+\.\d+\.\d+.*, beta/);
    expect(text).toContain("Your data: On this computer, 36 MB, 1,234 events");
    expect(text).not.toMatch(/token|key|bearer/i);
  });
});

describe("Advanced of Your devices on a computer", () => {
  it("Analyze texts on your server saves its own field and nothing else", async () => {
    const base = createMockServices({ latencyMs: 0 });
    const saves: object[] = [];
    const services = {
      ...base,
      saveSettings: async (patch: Parameters<typeof base.saveSettings>[0]) => {
        saves.push(patch);
        return base.saveSettings(patch);
      },
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services}>
          <AppInfoProvider value={mode("desktop")}>
            <ToastProvider>
              <DevicesAdvanced />
            </ToastProvider>
          </AppInfoProvider>
        </ServicesProvider>
      </QueryClientProvider>,
    );
    screen.getByText("Advanced").click();
    const toggle = await screen.findByRole("switch", { name: "Analyze texts on your server" });
    expect(toggle).toBeChecked();
    toggle.click();
    await vi.waitFor(() => expect(saves).toHaveLength(1), { timeout: 3000 });
    // The theme goes with every save of the draft.
    expect(saves[0]).toEqual({ analyseOnServer: false, theme: "system" });
  });
});

describe("Server status in the browser app without a server", () => {
  afterEach(() => {
    site.on = false;
    vi.unstubAllGlobals();
  });

  it("Server status asks nothing while alone", async () => {
    site.on = true;
    const fetch = vi.fn<(u: RequestInfo | URL) => Promise<Response>>(
      async () => new Response("<html>", { status: 404 }),
    );
    vi.stubGlobal("fetch", fetch);
    const live = createLiveSettings({
      repo: { setting: async () => undefined } as unknown as VuurtorenRepository,
      platform: {
        fetch: (input, init) => window.fetch(input, init),
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    const asked = vi.spyOn(live.services, "languageHealth");
    const services = {
      ...createMockServices({ latencyMs: 0 }),
      ...live.services,
      // The mock's Anki, so that only the language server's requests are counted.
      ankiStatus: createMockServices({ latencyMs: 0 }).ankiStatus,
    };
    render(
      <QueryClientProvider client={new QueryClient()}>
        <ServicesProvider services={services}>
          <AppInfoProvider value={mode("browser")}>
            <ToastProvider>
              <ServerStatus />
            </ToastProvider>
          </AppInfoProvider>
        </ServicesProvider>
      </QueryClientProvider>,
    );
    await vi.waitFor(() => expect(asked).toHaveBeenCalled());
    await asked.mock.results[0]!.value;
    expect(fetch.mock.calls.map(([u]) => String(u))).toEqual([]);
  });
});
