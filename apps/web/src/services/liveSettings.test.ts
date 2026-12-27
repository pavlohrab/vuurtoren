import { afterEach, describe, expect, it, vi } from "vitest";
import { createRepository, type VuurtorenRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { createLiveDictionary } from "./liveDictionary.js";
import { createLiveSettings, DEFAULT_SETTINGS, scanNoteFor } from "./liveSettings.js";
import type { Settings } from "./types.js";
import { clearDegraded, degradedEntries, reportDegraded, resetDegraded } from "./degraded.js";
import {
  COMPUTER_AWAY,
  COMPUTER_MOVED,
  COMPUTER_NO_TOKEN,
  COMPUTER_UNPAIRED,
  OLD_COMPUTER,
  SCAN_WORDS_NO_PHOTOS,
  SCAN_WORDS_NO_PHOTOS_COMPUTER,
  SCAN_WORDS_NO_SCANS,
  SCAN_WORDS_NO_SCANS_COMPUTER,
} from "./errors.js";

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
  const repo = {
    setting: async (key: string) =>
      key === "settings" ? { nlpUrl: "http://127.0.0.1:9000", ...saved } : undefined,
  };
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

describe("analysis on the synced server", () => {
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
    expect(e?.message).toBe(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
    );
    clearDegraded("nlp");
  });

  it("is not reported in the browser app, which has no server of its own", async () => {
    expect(await fail(DEFAULT_SETTINGS.nlpUrl, true)).toBeUndefined();
  });

  it("is reported in the browser app once it has a server address", async () => {
    const e = await fail("https://my.server/nlp", true);
    expect(e?.message).toBe(
      "Vuurtoren can't reach the server that prepares texts, so new texts can't be added.",
    );
    clearDegraded("nlp");
  });

  it("in the browser app alone no request goes out, and nothing is reported", async () => {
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
    expect(fetched).not.toHaveBeenCalled();
    expect(await config.alone()).toBe(true);
    expect(degradedEntries()).toEqual([]);
  });

  it("clearing the address in the browser app removes a stale report", async () => {
    site.on = true;
    resetDegraded();
    const nlpUrl = "https://my.server/nlp";
    const config = createLiveSettings({
      repo: {
        setting: async () => ({ nlpUrl }),
        changeSetting: async (key: string, value: unknown) => ({
          event: { type: "SettingChanged", key, value },
        }),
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

describe("one resolved language connection", () => {
  const storage = { getItem: () => null, setItem: () => undefined } as never;
  const make = (
    nlpUrl: string,
    deps: Partial<Parameters<typeof createLiveSettings>[0]>,
    fetch: typeof globalThis.fetch = vi.fn(async () => ok()) as unknown as typeof fetch,
  ) =>
    createLiveSettings({
      repo: { setting: async () => ({ nlpUrl }) } as unknown as VuurtorenRepository,
      platform: { fetch, storage },
      changed: () => undefined,
      ...deps,
    });
  const asked = (f: unknown) => {
    const call = (f as { mock: { calls: unknown[][] } }).mock.calls[0]!;
    return {
      url: String(call[0]),
      bearer: new Headers((call[1] as RequestInit | undefined)?.headers).get("authorization"),
    };
  };

  it("a computer with a synced server analyses there, with the token, and falls back", async () => {
    site.on = false;
    const server = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const local = vi.fn(async () => ok());
    const config = make(
      "http://127.0.0.1:9000",
      {
        serverLanguageServer: async () => ({
          url: "https://srv.example/nlp",
          token: "t",
          fetch: server as unknown as typeof fetch,
        }),
      },
      local as unknown as typeof fetch,
    );
    expect(await config.services.languageConnection!()).toEqual({
      where: "server",
      url: "https://srv.example/nlp",
    });
    const c = await config.connection();
    await c.fetch("https://srv.example/nlp/health");
    expect(asked(server)).toEqual({ url: "https://srv.example/nlp/health", bearer: "Bearer t" });
    expect(asked(local).url).toBe("http://127.0.0.1:9000/health");
  });

  it("a computer without a server analyses here", async () => {
    site.on = false;
    const config = make("http://127.0.0.1:9000", { serverLanguageServer: async () => null });
    expect(await config.services.languageConnection!()).toEqual({
      where: "here",
      url: "http://127.0.0.1:9000",
    });
  });

  it("a paired phone asks the paired server with its token", async () => {
    site.on = false;
    const paired = vi.fn(async () => ok());
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => ({
        url: "https://home.example/nlp",
        token: "p",
        fetch: paired as unknown as typeof fetch,
      }),
    });
    expect(await config.services.languageConnection!()).toEqual({
      where: "paired",
      url: "https://home.example/nlp",
    });
    await (await config.connection()).fetch("https://home.example/nlp/health");
    expect(asked(paired)).toEqual({ url: "https://home.example/nlp/health", bearer: "Bearer p" });
  });

  it("a phone that is not paired has none, and its calls fail at once", async () => {
    site.on = false;
    const fetched = vi.fn(async () => ok());
    const config = make(
      DEFAULT_SETTINGS.nlpUrl,
      { noOwnLanguageServer: true, languageServer: () => null },
      fetched as unknown as typeof fetch,
    );
    expect((await config.services.languageConnection!()).where).toBe("none");
    await expect((await config.connection()).fetch("/nlp/health")).rejects.toThrow(
      "no language server on this device",
    );
    expect(fetched).not.toHaveBeenCalled();
  });

  it("a phone paired with its computer imports through the computer", async () => {
    site.on = false;
    resetDegraded();
    const f = vi.fn(async () => ok());
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => ({
        url: "https://pc/nlp",
        token: "t",
        fetch: f as unknown as typeof fetch,
      }),
    });
    const imports = await config.importNlp();
    expect(imports.computer).toBe(true);
    await imports.client.health();
    expect(asked(f)).toEqual({ url: "https://pc/nlp/health", bearer: "Bearer t" });
    // Glosses, packs and the rest never go to the computer.
    await expect((await config.nlp()).health()).rejects.toThrow(
      "no language server on this device",
    );
    expect(await config.services.computerState()).toEqual({ ready: true });
  });

  it("the computer that does not answer is not reachable", async () => {
    site.on = false;
    resetDegraded();
    const f = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => ({
        url: "https://pc/nlp",
        token: "t",
        fetch: f as unknown as typeof fetch,
      }),
    });
    expect(await config.services.computerState()).toEqual({ ready: false, message: COMPUTER_AWAY });
    // Adding a text says so at once instead of waiting for the import's own request.
    await expect(config.importNlp()).rejects.toThrow(COMPUTER_AWAY);
    expect(degradedEntries()).toEqual([]);
  });

  it("the import's health checks go through the short-timeout fetch", async () => {
    site.on = false;
    const imports = vi.fn(async () => ok());
    const check = vi.fn(async () => ok());
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => ({
        url: "https://pc/nlp",
        token: "t",
        fetch: imports as unknown as typeof fetch,
        check: check as unknown as typeof fetch,
      }),
    });
    const { client } = await config.importNlp();
    check.mockClear();
    await client.health();
    expect(asked(check)).toEqual({ url: "https://pc/nlp/health", bearer: "Bearer t" });
    await client.extractUrl("https://example.org/a").catch(() => undefined);
    expect(asked(imports)).toEqual({ url: "https://pc/nlp/extract/url", bearer: "Bearer t" });
    expect(check).toHaveBeenCalledTimes(1);
  });

  it("a phone with no computer: not reachable is no answer, and imports use its own", async () => {
    site.on = false;
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => null,
    });
    expect(await config.services.computerState()).toBeNull();
    expect((await config.importNlp()).computer).toBe(false);
  });

  /** A phone paired with its computer, whose `/health` answers with `answer`. */
  const pairedTo = (answer: () => Promise<Response>) => {
    const f = vi.fn(answer);
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => ({
        url: "https://pc/nlp",
        token: "t",
        fetch: f as unknown as typeof fetch,
      }),
    });
    return { config, f };
  };
  const said = (status: number, body: unknown) => async () =>
    new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

  it("the computer's check gives up after 5 s, and asks once", async () => {
    site.on = false;
    vi.useFakeTimers();
    try {
      const { config, f } = pairedTo(() => new Promise<Response>(() => undefined));
      const state = config.services.computerState();
      await vi.advanceTimersByTimeAsync(5000);
      expect(await state).toEqual({ ready: false, message: COMPUTER_AWAY });
      expect(f).toHaveBeenCalledTimes(1);
      // The request itself is stopped too, not left to the app's own timeout.
      const init = (f.mock.calls[0] as unknown as [string, RequestInit])[1];
      expect(init.signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });

  // The computer answers its own /health from what it knows after 2 s (PHONE_HEALTH_WAIT in
  // proxy.rs); the phone waits longer, so a busy computer is not taken for one that is away.
  it("a computer that answers after its own 2 s wait, plus the network, is ready", async () => {
    site.on = false;
    vi.useFakeTimers();
    try {
      const { config } = pairedTo(
        () => new Promise<Response>((resolve) => setTimeout(() => resolve(ok()), 3500)),
      );
      const state = config.services.computerState();
      await vi.advanceTimersByTimeAsync(3500);
      expect(await state).toEqual({ ready: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("the computer's check goes through its short-timeout fetch, not the import's", async () => {
    site.on = false;
    const imports = vi.fn(async () => ok());
    const check = vi.fn(async () => ok());
    const config = make(DEFAULT_SETTINGS.nlpUrl, {
      noOwnLanguageServer: true,
      languageServer: () => null,
      computerLanguageServer: async () => ({
        url: "https://pc/nlp",
        token: "t",
        fetch: imports as unknown as typeof fetch,
        check: check as unknown as typeof fetch,
      }),
    });
    expect(await config.services.computerState()).toEqual({ ready: true });
    expect(asked(check)).toEqual({ url: "https://pc/nlp/health", bearer: "Bearer t" });
    expect(imports).not.toHaveBeenCalled();
  });

  it("a computer that does not answer is asked once", async () => {
    site.on = false;
    const { config, f } = pairedTo(async () => {
      throw new TypeError("Failed to fetch");
    });
    expect(await config.services.computerState()).toEqual({
      ready: false,
      message: COMPUTER_AWAY,
    });
    expect(f).toHaveBeenCalledTimes(1);
  });

  it("a computer that answers says what is wrong in its own words", async () => {
    site.on = false;
    for (const status of [502, 503, 504]) {
      const { config } = pairedTo(
        said(status, { detail: "The language server is still starting. Try again in a moment." }),
      );
      expect(await config.services.computerState()).toEqual({
        ready: false,
        message: "The language server is still starting. Try again in a moment.",
      });
    }
  });

  it("a computer that moved, or no longer knows this phone, says what to do", async () => {
    site.on = false;
    const moved = pairedTo(said(410, { ok: false, error: COMPUTER_MOVED }));
    expect(await moved.config.services.computerState()).toEqual({
      ready: false,
      message: COMPUTER_MOVED,
    });
    const unknown = pairedTo(said(404, { ok: false, error: "Not found." }));
    expect(await unknown.config.services.computerState()).toEqual({
      ready: false,
      message: COMPUTER_UNPAIRED,
    });
  });

  it("a computer on 0.4.3 (no /nlp) says to update it, not to pair again", async () => {
    site.on = false;
    /** /nlp is not there; its sync health answers 200 to a paired phone, 404 to others. */
    const computerOn043 = (paired: boolean) =>
      vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
        const known = new Headers(init?.headers).get("authorization") === "Bearer t" && paired;
        const sync = String(url) === "https://pc/api/health";
        return sync && known
          ? Response.json({ ok: true, service: "vuurtoren-desktop" })
          : Response.json({ ok: false, error: "Not found." }, { status: 404 });
      });
    const linked = (f: unknown) =>
      make(DEFAULT_SETTINGS.nlpUrl, {
        noOwnLanguageServer: true,
        languageServer: () => null,
        computerLanguageServer: async () => ({
          url: "https://pc/nlp",
          token: "t",
          syncHealth: "https://pc/api/health",
          fetch: f as typeof fetch,
        }),
      });
    const old = linked(computerOn043(true));
    expect(await old.services.computerState()).toEqual({ ready: false, message: OLD_COMPUTER });
    await expect(old.importNlp()).rejects.toThrow(OLD_COMPUTER);
    const forgot = linked(computerOn043(false));
    expect(await forgot.services.computerState()).toEqual({
      ready: false,
      message: COMPUTER_UNPAIRED,
    });
  });

  it("a phone paired with a computer it can't use says why, and does not import elsewhere", async () => {
    site.on = false;
    const local = vi.fn(async () => ok());
    const config = make(
      DEFAULT_SETTINGS.nlpUrl,
      {
        noOwnLanguageServer: true,
        languageServer: () => null,
        computerLanguageServer: async () => ({ unusable: COMPUTER_NO_TOKEN }),
      },
      local as unknown as typeof fetch,
    );
    expect(await config.services.computerState()).toEqual({
      ready: false,
      message: COMPUTER_NO_TOKEN,
    });
    await expect(config.importNlp()).rejects.toThrow(COMPUTER_NO_TOKEN);
    expect(local).not.toHaveBeenCalled();
  });

  it("a computer's own address, synced to its phone, does not take the phone's imports", async () => {
    site.on = false;
    const pc = vi.fn(async () => ok());
    const local = vi.fn(async () => ok());
    const config = make(
      "http://localhost:8000",
      {
        noOwnLanguageServer: true,
        languageServer: () => null,
        computerLanguageServer: async () => ({
          url: "https://pc/nlp",
          token: "t",
          fetch: pc as unknown as typeof fetch,
        }),
      },
      local as unknown as typeof fetch,
    );
    const imports = await config.importNlp();
    expect(imports.computer).toBe(true);
    await imports.client.health();
    expect(asked(pc).url).toBe("https://pc/nlp/health");
    expect(local).not.toHaveBeenCalled();
  });

  it("a phone with its own language server imports there when its computer is away or unusable", async () => {
    site.on = false;
    const own = vi.fn(async () => ok());
    for (const pc of [
      {
        url: "https://pc/nlp",
        token: "t",
        fetch: (async () => {
          throw new TypeError("Failed to fetch");
        }) as unknown as typeof fetch,
      },
      { unusable: COMPUTER_NO_TOKEN },
    ]) {
      own.mockClear();
      const config = make(
        "https://my.server/nlp",
        {
          noOwnLanguageServer: true,
          languageServer: () => null,
          computerLanguageServer: async () => pc,
        },
        own as unknown as typeof fetch,
      );
      expect(await config.services.computerState()).toEqual({ ready: true });
      const imports = await config.importNlp();
      expect(imports.computer).toBe(false);
      await imports.client.health();
      expect(asked(own).url).toBe("https://my.server/nlp/health");
    }
  });

  it("a synced loopback address is never a phone's own fallback", async () => {
    site.on = false;
    for (const url of ["http://localhost:8000", "http://127.0.0.2:9000", "http://[::1]:8000"]) {
      const local = vi.fn(async () => ok());
      const config = make(
        url,
        {
          noOwnLanguageServer: true,
          languageServer: () => null,
          computerLanguageServer: async () => ({
            url: "https://pc/nlp",
            token: "t",
            fetch: (async () => {
              throw new TypeError("Failed to fetch");
            }) as unknown as typeof fetch,
          }),
        },
        local as unknown as typeof fetch,
      );
      expect(await config.services.computerState()).toEqual({
        ready: false,
        message: COMPUTER_AWAY,
      });
      // The computer is away, and the loopback address is not tried instead.
      await expect(config.importNlp()).rejects.toThrow(COMPUTER_AWAY);
      expect(local).not.toHaveBeenCalled();
    }
  });

  it("a custom address is the learner's own", async () => {
    site.on = false;
    const config = make("https://my.server/nlp", { noOwnLanguageServer: true });
    expect(await config.services.languageConnection!()).toEqual({
      where: "own",
      url: "https://my.server/nlp",
    });
  });

  it("the browser app with the default address and no server stands alone", async () => {
    site.on = true;
    const config = make(DEFAULT_SETTINGS.nlpUrl, { languageServer: () => null });
    expect(await config.services.languageConnection!()).toEqual({
      where: "alone",
      url: DEFAULT_SETTINGS.nlpUrl,
    });
    expect(await config.alone()).toBe(true);
    site.on = false;
  });
});

describe("language health asks the server the calls use", () => {
  const storage = { getItem: () => null, setItem: () => undefined } as never;
  const answer = (version: string) => () =>
    new Response(JSON.stringify({ status: "ok", version }), {
      headers: { "content-type": "application/json" },
    });

  it("a paired phone's health request goes to the paired url with the bearer", async () => {
    site.on = false;
    const paired = vi.fn<(u: RequestInfo | URL, i?: RequestInit) => Promise<Response>>(async () =>
      answer("2")(),
    );
    const own = vi.fn(async () => answer("1")());
    const config = createLiveSettings({
      repo: { setting: async () => ({}) } as unknown as VuurtorenRepository,
      platform: { fetch: own as unknown as typeof fetch, storage },
      changed: () => undefined,
      noOwnLanguageServer: true,
      languageServer: async () => ({
        url: "https://srv.example/nlp",
        token: "tok",
        fetch: paired as unknown as typeof fetch,
      }),
    });
    const h = await config.services.languageHealth();
    expect(h).toMatchObject({
      where: "paired",
      url: "https://srv.example/nlp",
      health: { version: "2" },
    });
    expect(String(paired.mock.calls[0]![0])).toBe("https://srv.example/nlp/health");
    expect(new Headers(paired.mock.calls[0]![1]?.headers).get("authorization")).toBe("Bearer tok");
    expect(own).not.toHaveBeenCalled();
  });

  it("with the server down the server's own answer is the error, and this computer answers apart", async () => {
    site.on = false;
    const server = vi.fn(async () => {
      throw new TypeError("Failed to fetch");
    });
    const local = vi.fn<(u: RequestInfo | URL) => Promise<Response>>(async () => answer("1")());
    const config = createLiveSettings({
      repo: {
        setting: async () => ({ nlpUrl: "http://127.0.0.1:9000" }),
      } as unknown as VuurtorenRepository,
      platform: { fetch: local as unknown as typeof fetch, storage },
      changed: () => undefined,
      serverLanguageServer: async () => ({
        url: "https://srv.example/nlp",
        token: "t",
        fetch: server as unknown as typeof fetch,
      }),
    });
    const h = await config.services.languageHealth();
    expect(h).toMatchObject({
      where: "server",
      url: "https://srv.example/nlp",
      error: expect.stringContaining("Failed to fetch"),
      own: { health: { version: "1" } },
    });
    expect(String(local.mock.calls[0]![0])).toBe("http://127.0.0.1:9000/health");
  });

  it("a phone asks only the server, not a language server of its own it never has", async () => {
    site.on = false;
    const server = vi.fn(async () => answer("2")());
    const local = vi.fn(async () => answer("1")());
    const config = createLiveSettings({
      repo: { setting: async () => ({}) } as unknown as VuurtorenRepository,
      platform: { fetch: local as unknown as typeof fetch, storage },
      changed: () => undefined,
      noOwnLanguageServer: true,
      serverLanguageServer: async () => ({
        url: "https://srv.example/nlp",
        token: "t",
        fetch: server as unknown as typeof fetch,
      }),
    });
    const h = await config.services.languageHealth();
    expect(h).toMatchObject({ where: "server", health: { version: "2" } });
    expect(h).not.toHaveProperty("own");
    expect(local).not.toHaveBeenCalled();
  });
});

describe("language health and the degraded signal", () => {
  const storage = { getItem: () => null, setItem: () => undefined } as never;
  const answer = () =>
    new Response(JSON.stringify({ status: "ok", version: "1" }), {
      headers: { "content-type": "application/json" },
    });
  const live = (server: typeof fetch) =>
    createLiveSettings({
      repo: {
        setting: async () => ({ nlpUrl: "http://127.0.0.1:9000" }),
      } as unknown as VuurtorenRepository,
      platform: { fetch: (async () => answer()) as unknown as typeof fetch, storage },
      changed: () => undefined,
      serverLanguageServer: async () => ({
        url: "https://srv.example/nlp",
        token: "t",
        fetch: server,
      }),
    });

  it("the server answering again ends an outage reported before (a scan made away from it)", async () => {
    site.on = false;
    resetDegraded();
    reportDegraded("nlp", "away");
    await live((async () => answer()) as unknown as typeof fetch).services.languageHealth();
    expect(degradedEntries()).toEqual([]);
  });

  it("this computer answering while the server is down does not end it", async () => {
    site.on = false;
    resetDegraded();
    reportDegraded("nlp", "away");
    const down = (async () => {
      throw new TypeError("Failed to fetch");
    }) as unknown as typeof fetch;
    await live(down).services.languageHealth();
    expect(degradedEntries().map((e) => e.source)).toEqual(["nlp"]);
    resetDegraded();
  });
});

describe("the note on scanned pages read from the phone's words", () => {
  it("names the server or the computer; an older one has no note until its 404", () => {
    expect(scanNoteFor({ scanEngine: true }, false)).toBeNull();
    expect(scanNoteFor({ scanEngine: true }, true)).toBeNull();
    // No scanEngine: builds of 17 Dec read scans through /ocr/text, so no "update" note here;
    // only a 404 there (0.4.3) says to update, when a scan is sent.
    expect(scanNoteFor({}, false)).toBeNull();
    expect(scanNoteFor({}, true)).toBeNull();
    expect(scanNoteFor({ ocr: true }, false)).toBeNull();
    expect(scanNoteFor({ scanEngine: false, ocr: false }, false)).toBe(SCAN_WORDS_NO_PHOTOS);
    expect(scanNoteFor({ scanEngine: false, ocr: false }, true)).toBe(
      SCAN_WORDS_NO_PHOTOS_COMPUTER,
    );
    // It reads photos (Choose photo), only not scanned pages.
    expect(scanNoteFor({ scanEngine: false, ocr: true }, false)).toBe(SCAN_WORDS_NO_SCANS);
    expect(scanNoteFor({ scanEngine: false, ocr: true }, true)).toBe(SCAN_WORDS_NO_SCANS_COMPUTER);
    // No answer: the import's own trouble line says what is needed.
    expect(scanNoteFor(null, false)).toBeNull();
  });
});

describe("English from AI", () => {
  it("translationSource defaults to offline", async () => {
    const { config } = setup({}, (async () => ok()) as unknown as typeof fetch);
    expect((await config.settings()).translationSource).toBe("offline");
  });

  afterEach(() => vi.restoreAllMocks());

  it("records when it was turned on, and forgets it when turned off", async () => {
    const saved: unknown[] = [];
    const config = createLiveSettings({
      repo: {
        setting: async () => null,
        changeSetting: async (key: string, _: unknown, change: (now: unknown) => unknown) => {
          saved.push(change(saved.at(-1)));
          return { event: { type: "SettingChanged", key, value: saved.at(-1) } };
        },
      } as unknown as VuurtorenRepository,
      platform: {
        fetch: (async () => new Response("{}")) as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    vi.spyOn(Date, "now").mockReturnValue(1000);
    await config.services.saveSettings({ translationSource: "ai" });
    expect((await config.settings()).translationSourceSince).toBe(1000);
    // Saving another setting keeps the time it was turned on.
    vi.spyOn(Date, "now").mockReturnValue(2000);
    await config.services.saveSettings({ translationSource: "ai", help: 0.5 });
    expect((await config.settings()).translationSourceSince).toBe(1000);
    await config.services.saveSettings({ translationSource: "offline" });
    expect((await config.settings()).translationSourceSince).toBeUndefined();
  });
});

/** A device's settings as the data holds them, by key. */
function device(data: Record<string, unknown> = {}) {
  const appended: string[] = [];
  /** The keys of each save of more than one value at once. */
  const together: string[][] = [];
  const repo = {
    setting: async (key: string) => data[key],
    append: async (e: { key: string; value: unknown }) => {
      appended.push(e.key);
      data[e.key] = e.value;
    },
    changeSetting: async (key: string, _: unknown, change: (now: unknown) => unknown) => {
      const event = { type: "SettingChanged", key, value: change(data[key]) };
      await repo.append(event);
      return { event };
    },
    appendAll: async (events: { key: string; value: unknown }[]) => {
      together.push(events.map((e) => e.key));
      for (const e of events) await repo.append(e);
    },
  };
  const config = createLiveSettings({
    repo: repo as unknown as VuurtorenRepository,
    platform: {
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
      storage: { getItem: () => null, setItem: () => undefined } as never,
    },
    changed: () => undefined,
  });
  return { config, data, appended, together };
}

describe("the limits of 0.4.x", () => {
  it("a save keeps them in the data", async () => {
    const d = device({ settings: { reviewsPerDay: 60, newWordsPerDay: 15 } });
    await d.config.services.saveSettings({ lessonSize: 15, help: 0.5 });
    expect(d.data.settings).toMatchObject({ reviewsPerDay: 60, newWordsPerDay: 15 });
    expect(d.data["settings050.lessonSize"]).toBe(15);
  });

  it("a save makes up no number of new words", async () => {
    const d = device();
    // Settings saves the whole object, defaults and all.
    await d.config.services.saveSettings({ ...(await d.config.settings()), theme: "dark" });
    expect(d.data.settings).not.toHaveProperty("newWordsPerDay");
    expect(d.data.settings).not.toHaveProperty("minutesPerDay");
    expect(Object.keys(d.data).filter((k) => k.startsWith("settings050"))).toEqual([]);
  });

  it("a number of new words that was chosen is kept", async () => {
    const d = device();
    await d.config.services.saveSettings({ newWordsPerDay: 5 });
    await d.config.services.saveSettings({ help: 0.5 });
    expect(d.data.settings).toMatchObject({ newWordsPerDay: 5, help: 0.5 });
  });
});

describe("two parts of a page that save at once", () => {
  it("each keeps its own field, and neither undoes the other", async () => {
    const d = device({ settings: { help: 0.2 } });
    await Promise.all([
      d.config.services.saveSettings({ ankiUrl: "http://anki.local" }),
      d.config.services.saveSettings({ reverseCards: true }),
      d.config.services.saveSettings({ nlpUrl: "http://nlp.local" }),
    ]);
    const all = { help: 0.2, ankiUrl: "http://anki.local", reverseCards: true };
    expect(d.data.settings).toMatchObject({ ...all, nlpUrl: "http://nlp.local" });
    d.config.invalidate();
    expect(await d.config.settings()).toMatchObject(all);
  });

  it("a save that fails does not stop the next one", async () => {
    const d = device();
    const bad = {
      get help(): number {
        throw new Error("no");
      },
    };
    await expect(d.config.services.saveSettings(bad)).rejects.toThrow("no");
    await d.config.services.saveSettings({ reverseCards: true });
    expect(d.data.settings).toMatchObject({ reverseCards: true });
  });
});

describe("what 0.5.0 keeps apart from 0.4.x", () => {
  it("a 0.4.x save with a copy from before the update leaves the 45 minutes", async () => {
    const d = device({ settings: { newWordsPerDay: 20 } });
    const copy = { newWordsPerDay: 20, theme: "dark" };
    await d.config.services.saveSettings({ minutesPerDay: 45, daysInARow: false });
    expect(d.together).toEqual([["settings050.minutesPerDay", "settings050.daysInARow"]]);
    expect(d.appended).toEqual(d.together[0]);
    d.data.settings = copy;
    d.config.invalidate();
    expect(await d.config.settings()).toMatchObject({
      minutesPerDay: 45,
      daysInARow: false,
      theme: "dark",
    });
  });

  it("one change keeps the others", async () => {
    const d = device({ "settings050.minutesPerDay": 45 });
    await d.config.services.saveSettings({ lessonSize: 5 });
    expect(d.data).toEqual({ "settings050.minutesPerDay": 45, "settings050.lessonSize": 5 });
    expect(await d.config.settings()).toMatchObject({ minutesPerDay: 45, lessonSize: 5 });
  });

  it("the note is not for a screen to save", async () => {
    const d = device({ "settings050.minutesNotice": "seen" });
    await d.config.services.saveSettings({ minutesNotice: "open" });
    expect(d.appended).toEqual([]);
    expect((await d.config.settings()).minutesNotice).toBe("seen");
  });

  it("gives what is in the data without the defaults", async () => {
    const d = device({ settings: { newWordsPerDay: 5 }, "settings050.lessonSize": 15 });
    expect(await d.config.stored()).toEqual({ newWordsPerDay: 5, lessonSize: 15 });
    expect(await device().config.stored()).toEqual({});
  });

  it("the note about the minutes shows until it is seen", async () => {
    const d = device();
    await d.config.keep050({ minutesPerDay: 45, minutesNotice: "open" });
    expect(await d.config.services.minutesNotice()).toBe(45);
    await d.config.services.minutesNoticeSeen();
    expect(await d.config.services.minutesNotice()).toBeNull();
    expect(d.data).toEqual({
      "settings050.minutesPerDay": 45,
      "settings050.minutesNotice": "seen",
    });
  });
});

it("what arrives while a setting is saved is not lost from the app's copy", async () => {
  const repo = await createRepository(await createNodeDriver(), { deviceId: "computer" });
  const config = createLiveSettings({
    repo,
    platform: {
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
      storage: { getItem: () => null, setItem: () => undefined } as never,
    },
    changed: () => undefined,
  });
  await config.settings();
  const append = repo.append.bind(repo);
  const change = repo.changeSetting.bind(repo);
  vi.spyOn(repo, "changeSetting").mockImplementationOnce(async (...asked) => {
    await append({ type: "SettingChanged", key: "settings050.minutesPerDay", value: 45 });
    config.invalidate();
    return change(...asked);
  });
  await config.services.saveSettings({ theme: "dark" });
  expect(await config.settings()).toMatchObject({ minutesPerDay: 45, theme: "dark" });
  await Promise.all([
    config.services.saveSettings({ theme: "light" }),
    config.services.saveSettings({ lessonSize: 15 }),
  ]);
  expect(await config.settings()).toMatchObject({ theme: "light", lessonSize: 15 });
  await repo.close();
});

it("a setting saved while a sync brings settings undoes none of them", async () => {
  const [repo, other] = await Promise.all(
    ["a", "b"].map(async (deviceId) => createRepository(await createNodeDriver(), { deviceId })),
  );
  const config = createLiveSettings({
    repo: repo!,
    platform: {
      fetch: (async () => new Response("{}")) as unknown as typeof fetch,
      storage: { getItem: () => null, setItem: () => undefined } as never,
    },
    changed: () => undefined,
  });
  const held = await config.settings();
  await other!.append({ type: "SettingChanged", key: "settings", value: { theme: "dark" } });
  const events = await other!.exportEvents();
  const save = async (patch: Partial<Settings>) => {
    const sync = repo!.importEvents(events).then(() => config.invalidate());
    await Promise.all([sync, config.services.saveSettings(patch)]);
  };
  // A screen may save the whole object it holds.
  await save({ ...held, help: 0.5 });
  expect(await repo!.setting("settings")).toEqual({ theme: "dark", help: 0.5 });
  expect(await config.settings()).toMatchObject({ theme: "dark", help: 0.5 });
  await Promise.all([repo!.close(), other!.close()]);
});

describe("two devices and what 0.5.0 added", () => {
  async function real(deviceId: string) {
    const repo = await createRepository(await createNodeDriver(), { deviceId });
    const config = createLiveSettings({
      repo,
      platform: {
        fetch: (async () => new Response("{}")) as unknown as typeof fetch,
        storage: { getItem: () => null, setItem: () => undefined } as never,
      },
      changed: () => undefined,
    });
    return { repo, config };
  }

  it.each(["the account", "the joining device"])(
    "a change of one setting removes no other, when %s takes the other's data first",
    async (first) => {
      const account = await real("account");
      const joiner = await real("joiner");
      await account.config.services.saveSettings({ minutesPerDay: 45, lessonSize: 15 });
      await joiner.config.services.saveSettings({ daysInARow: false });
      const pair = first === "the account" ? [account, joiner] : [joiner, account];
      const [a, b] = pair as [typeof account, typeof joiner];
      await a.repo.importEvents(await b.repo.exportEvents());
      await b.repo.importEvents(await a.repo.exportEvents());
      for (const d of pair) {
        d.config.invalidate();
        expect(await d.config.settings()).toMatchObject({
          minutesPerDay: 45,
          lessonSize: 15,
          daysInARow: false,
        });
        await d.repo.close();
      }
    },
  );
});

describe("Today's settings", () => {
  it("shows the run of days by default, and has no note about the minutes yet", async () => {
    const { config } = setup({}, vi.fn(async () => ok()) as unknown as typeof fetch);
    expect((await config.settings()).daysInARow).toBe(true);
    expect(await config.services.minutesNotice()).toBeNull();
    await config.services.minutesNoticeSeen();
  });

  it("rounds are off by default, and have a key of their own that an older app leaves", async () => {
    const d = device({});
    expect((await d.config.settings()).mixRounds).toBe(false);
    await d.config.services.saveSettings({ mixRounds: true });
    expect(d.data).toEqual({ "settings050.mixRounds": true });
    expect((await d.config.settings()).mixRounds).toBe(true);
  });
});

describe("the browser app without a server sends no word and no sentence", () => {
  const live = (nlpUrl: string, fetch: typeof globalThis.fetch) => {
    site.on = true;
    resetDegraded();
    return createLiveSettings({
      repo: { setting: async () => ({ nlpUrl }) } as unknown as VuurtorenRepository,
      platform: { fetch, storage: { getItem: () => null, setItem: () => undefined } as never },
      changed: () => undefined,
    });
  };
  const askAll = async (config: ReturnType<typeof live>) => {
    const client = await config.nlp();
    await Promise.allSettled([
      client.entry("nl", "huis"),
      client.gloss("nl", ["huis"]),
      client.analyzeText("nl", ["Ik woon in een huis."]),
      client.translate(["Ik woon hier."]),
      config.services.languageHealth(),
      config.services.ownVoice!.say("Ik woon hier.", 1),
      config.services.audioClip("huis"),
      config.services.ocrAvailable!(),
    ]);
  };
  afterEach(() => {
    site.on = false;
    resetDegraded();
  });

  it("the browser app without a server sends no request at all", async () => {
    const fetch = vi.fn(async () => ok());
    await askAll(live(DEFAULT_SETTINGS.nlpUrl, fetch as unknown as typeof globalThis.fetch));
    expect(fetch.mock.calls).toEqual([]);
  });

  // A cleared field, or an address without http, is read by a browser as a part of its own site.
  it.each(["", " ", "h", "192.168.1.5:8000", "my.server/nlp", "/nlp/"])(
    "sends nothing to its own site for the address %j",
    async (typed) => {
      const fetch = vi.fn(async () => ok());
      const config = live(typed, fetch as unknown as typeof globalThis.fetch);
      await askAll(config);
      expect(fetch.mock.calls).toEqual([]);
      expect(await config.alone()).toBe(true);
    },
  );

  it("says why on this device, not only on a phone", async () => {
    const config = live(DEFAULT_SETTINGS.nlpUrl, vi.fn() as unknown as typeof globalThis.fetch);
    expect(await config.services.languageHealth()).toMatchObject({
      where: "alone",
      error: expect.stringContaining("no language server on this device") as string,
    });
  });

  it("an address the person typed still gets its requests", async () => {
    const fetch = vi.fn<(u: RequestInfo | URL) => Promise<Response>>(async () => ok());
    await askAll(live("https://my.server/nlp", fetch as unknown as typeof globalThis.fetch));
    const urls = fetch.mock.calls.map(([u]) => String(u));
    for (const path of ["/entry", "/gloss", "/analyze", "/translate", "/health"])
      expect(urls.some((u) => u.startsWith(`https://my.server/nlp${path}`))).toBe(true);
  });

  it("alone, a word opens from the browser's own dictionary", async () => {
    const fetch = vi.fn(async () => ok());
    const config = live(DEFAULT_SETTINGS.nlpUrl, fetch as unknown as typeof globalThis.fetch);
    const found = { word: "huis", entries: [{ pos: "noun", article: "het", glosses: ["house"] }] };
    const dictionary = createLiveDictionary({
      repo: {} as VuurtorenRepository,
      lang: async () => "nl",
      nlp: config.nlp,
      alone: config.alone,
      localEntry: async (word) => (word === "huis" ? found : null),
    });
    expect(await dictionary.entry("huis")).toEqual(found);
    expect(await dictionary.entry("onbekend")).toBeNull();
    expect(fetch).not.toHaveBeenCalled();
  });
});

describe("the recordings an export takes along", () => {
  const clips = (o: {
    computer?: boolean;
    pack?: boolean;
    installed?: boolean;
    away?: boolean;
    nlpUrl?: string;
  }) => {
    const asked: string[] = [];
    const fetch = (async (u: RequestInfo | URL) => {
      asked.push(String(u));
      if (o.away) throw new TypeError("Failed to fetch");
      return new Response("own");
    }) as unknown as typeof globalThis.fetch;
    const config = createLiveSettings({
      repo: {
        setting: async (key: string) =>
          key === "settings" && o.nlpUrl ? { nlpUrl: o.nlpUrl } : undefined,
      } as unknown as VuurtorenRepository,
      platform: { fetch, storage: { getItem: () => null, setItem: () => undefined } as never },
      changed: () => undefined,
      ...(o.computer
        ? {
            serverLanguageServer: async () => ({
              url: "https://srv.example/nlp",
              token: "t",
              fetch,
            }),
          }
        : {}),
      ...(o.pack
        ? {
            clipsInstalled: async () => !!o.installed,
            localClip: async (_: string, id: string) => (id === "huis" ? new Blob(["pack"]) : null),
          }
        : {}),
    });
    return { asked, config, clip: async (id: string) => (await config.clipHere(id))?.text() };
  };

  it("are the server's in a browser and on a phone without the pack, when a person exports", async () => {
    const url = "https://srv.example/nlp";
    const browser = await clips({ nlpUrl: url }).config.exportClips();
    expect(await (await browser("boom"))?.text()).toBe("own");
    const phone = clips({ nlpUrl: url, pack: true });
    expect(await (await (await phone.config.exportClips())("boom"))?.text()).toBe("own");
    const pack = clips({ nlpUrl: url, pack: true, installed: true });
    expect(await (await pack.config.exportClips())("boom")).toBeNull();
    expect(pack.asked).toEqual([]);
  });

  it("are left out when the server fails, which is not asked for each word then", async () => {
    const d = clips({ nlpUrl: "https://srv.example/nlp", away: true });
    const clip = await d.config.exportClips();
    for (const id of ["a", "b", "c", "d", "e"]) expect(await clip(id)).toBeNull();
    expect(d.asked).toHaveLength(3);
  });

  it("are waited for 10 s each, and no longer when the export stops", async () => {
    const limits = vi.spyOn(AbortSignal, "timeout");
    const stop = new AbortController();
    const signals: (AbortSignal | null | undefined)[] = [];
    const fetch = ((_: unknown, init?: RequestInit) => {
      signals.push(init?.signal);
      return new Promise((_, no) =>
        init?.signal?.addEventListener("abort", () => no(new Error("stopped"))),
      );
    }) as unknown as typeof globalThis.fetch;
    const config = createLiveSettings({
      repo: {
        setting: async (key: string) =>
          key === "settings" ? { nlpUrl: "https://srv.example/nlp" } : undefined,
      } as unknown as VuurtorenRepository,
      platform: { fetch, storage: { getItem: () => null, setItem: () => undefined } as never },
      changed: () => undefined,
    });
    const clip = (await config.exportClips(stop.signal))("huis");
    await vi.waitFor(() => expect(signals).toHaveLength(1));
    expect(limits).toHaveBeenLastCalledWith(10_000);
    stop.abort();
    expect(signals[0]!.aborted).toBe(true);
    expect(await clip).toBeNull();
    limits.mockRestore();
  });

  it("are those of the phone's pack, and no server is asked for the others", async () => {
    const d = clips({ pack: true });
    expect(await d.clip("huis")).toBe("pack");
    expect(await d.clip("boom")).toBeUndefined();
    expect(d.asked).toEqual([]);
  });

  it("are none in a browser, which has them from a server", async () => {
    const d = clips({ nlpUrl: "https://srv.example/nlp" });
    expect(await d.clip("huis")).toBeUndefined();
    expect(d.asked).toEqual([]);
  });

  it("are those of the computer app's own language server, also when it syncs", async () => {
    const d = clips({ computer: true, nlpUrl: "http://127.0.0.1:9000" });
    expect(await d.clip("huis")).toBe("own");
    expect(d.asked).toEqual(["http://127.0.0.1:9000/audio/female/huis.mp3"]);
    const away = clips({ computer: true, nlpUrl: "https://elsewhere.example/nlp" });
    expect(await away.clip("huis")).toBeUndefined();
    expect(away.asked).toEqual([]);
  });
});
