import { describe, expect, it, vi } from "vitest";
import type { VuurtorenRepository } from "@app/db";
import { createLiveSettings, DEFAULT_SETTINGS, browserAppAlone } from "./liveSettings.js";
import { clearDegraded, degradedEntries, resetDegraded } from "./degraded.js";

const site = vi.hoisted(() => ({ on: false }));
vi.mock("../platform/demoSite.js", () => ({
  get DEMO_SITE() {
    return site.on;
  },
}));

const health = { status: "ok", version: "1" };
const ok = () =>
  new Response(JSON.stringify(health), { headers: { "content-type": "application/json" } });

function setup(saved: Record<string, unknown>, serverFetch: typeof fetch) {
  const local = vi.fn(async () => ok());
  const repo = { setting: async () => ({ nlpUrl: "http://127.0.0.1:9000", ...saved }) };
  const config = createLiveSettings({
    repo: repo as unknown as VuurtorenRepository,
    platform: {
      fetch: local as unknown as typeof fetch,
      storage: {
        getItem: () => null,
        setItem: () => undefined,
        removeItem: () => undefined,
      } as never,
    },
    changed: () => undefined,
    serverLanguageServer: async () => ({
      url: "https://srv.example/nlp",
      token: "t",
      fetch: serverFetch,
    }),
  });
  return { config, local };
}

describe("analysis on the synced server (B6)", () => {
  it("a computer asks its server, with the sync token", async () => {
    const server = vi.fn<(u: RequestInfo | URL, i?: RequestInit) => Promise<Response>>(async () =>
      ok(),
    );
    const { config, local } = setup({}, server as unknown as typeof fetch);
    await (await config.nlp()).health();
    expect(String(server.mock.calls[0]![0])).toBe("https://srv.example/nlp/health");
    expect(new Headers(server.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer t");
    expect(local).not.toHaveBeenCalled();
    expect(await config.services.analysisPlace!()).toEqual({
      where: "server",
      url: "https://srv.example/nlp",
    });
  });

  it("falls back to this computer when the server can't be reached", async () => {
    const server = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const { config, local } = setup({}, server as unknown as typeof fetch);
    await (await config.nlp()).health();
    expect(String((local.mock.calls[0] as unknown[])[0])).toBe("http://127.0.0.1:9000/health");
  });

  it("analyses here when the setting is off", async () => {
    const server = vi.fn(async () => ok());
    const { config, local } = setup({ analyseOnServer: false }, server as unknown as typeof fetch);
    await (await config.nlp()).health();
    expect(server).not.toHaveBeenCalled();
    expect(local).toHaveBeenCalled();
    expect(await config.services.analysisPlace!()).toEqual({ where: "here" });
  });
});

describe("a language server that does not answer", () => {
  const down = async () => {
    throw new TypeError("Failed to fetch");
  };
  const fail = async (nlpUrl: string, demo: boolean) => {
    site.on = demo;
    resetDegraded();
    const config = createLiveSettings({
      repo: { setting: async () => ({ nlpUrl }) } as unknown as VuurtorenRepository,
      platform: {
        fetch: down as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    await (await config.nlp()).health().catch(() => undefined);
    return degradedEntries().find((e) => e.source === "nlp");
  };

  it("says there is no language server and new texts can't be added", async () => {
    const e = await fail("http://127.0.0.1:9000", false);
    expect(e?.message).toBe("No language server. New texts can't be added.");
    clearDegraded("nlp");
  });

  it("is not reported in the browser app, which has no server of its own", async () => {
    expect(await fail(DEFAULT_SETTINGS.nlpUrl, true)).toBeUndefined();
  });

  it("is reported in the browser app once it has a server address", async () => {
    const e = await fail("https://my.server/nlp", true);
    expect(e?.message).toBe("No language server. New texts can't be added.");
    clearDegraded("nlp");
  });

  it("in the browser app alone the request still goes out, and its failure is not reported", async () => {
    site.on = true;
    resetDegraded();
    const fetched = vi.fn(async () => new Response("<html>", { status: 404 }));
    const config = createLiveSettings({
      repo: {
        setting: async () => ({ nlpUrl: DEFAULT_SETTINGS.nlpUrl }),
      } as unknown as VuurtorenRepository,
      platform: {
        fetch: fetched as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    await (await config.nlp()).health().catch(() => undefined);
    expect(fetched).toHaveBeenCalled();
    expect(browserAppAlone()).toBe(true);
    expect(degradedEntries()).toEqual([]);
  });

  it("clearing the address in the browser app removes a stale report", async () => {
    site.on = true;
    resetDegraded();
    const nlpUrl = "https://my.server/nlp";
    const config = createLiveSettings({
      repo: {
        setting: async () => ({ nlpUrl }),
        append: async () => undefined,
      } as unknown as VuurtorenRepository,
      platform: {
        fetch: down as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    await (await config.nlp()).health().catch(() => undefined);
    expect(degradedEntries().some((e) => e.source === "nlp")).toBe(true);
    await config.services.saveSettings({ nlpUrl: DEFAULT_SETTINGS.nlpUrl });
    await config.nlp();
    expect(degradedEntries()).toEqual([]);
  });
});
