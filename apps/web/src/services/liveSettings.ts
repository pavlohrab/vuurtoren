/**
 * Settings and the clients built from them: the language server (NLP) and AnkiConnect.
 * Secrets (the AnkiConnect key) stay in device storage and never enter the event log.
 */
import {
  AnkiConnectClient,
  probeAnki,
  requestAnkiPermission,
  type AnkiConnectionState,
} from "@app/anki";
import { LESSON_SIZE, MINUTES_DEFAULT } from "@app/core";
import type { VuurtorenRepository } from "@app/db";
import { NlpClient, NlpError } from "@app/nlp-client";
import { DEMO_SITE } from "../platform/demoSite.js";
import { DEGRADED_MESSAGES, clearDegraded, watchClient } from "./degraded.js";
import {
  COMPUTER_AWAY,
  COMPUTER_MOVED,
  COMPUTER_NO_LANGUAGE_SERVER,
  COMPUTER_UNPAIRED,
  OLD_COMPUTER,
  OurError,
  SCAN_WORDS_NO_PHOTOS,
  SCAN_WORDS_NO_PHOTOS_COMPUTER,
  SCAN_WORDS_NO_SCANS,
  SCAN_WORDS_NO_SCANS_COMPUTER,
} from "./errors.js";
import type { Platform } from "./platform.js";
import { minutesOf } from "./todayInput.js";
import type {
  AnkiStatus,
  AppServices,
  ComputerState,
  HealthAnswer,
  LanguageConnection,
  LanguageHealth,
  NlpHealth,
  Settings,
} from "./types.js";
import { COMPUTER_CHECK_SECS, IMPORT_TIMEOUT_SECS, type ComputerLink } from "./liveSync.js";

const ANKI_KEY_STORAGE = "vuurtoren.ankiKey";

/**
 * The settings that 0.5.0 and later added have a key each, outside the `settings` object: 0.4.x
 * writes that object whole from the copy it holds, which would take them away. In one object of
 * their own, a change of one setting on a device would remove the others.
 */
const KEYS_050 = [
  "lessonSize",
  "minutesPerDay",
  "daysInARow",
  "minutesNotice",
  "mixRounds",
] as const;
const key050 = (name: string) => `settings050.${name}`;

/**
 * The Photo tab's note for a server (or the paired computer, `computer`) whose `/health` says it
 * can't read a scanned page's photo: `scanEngine` false (no engine; `ocr` says whether it reads
 * other photos). Null when it reads them, gave no answer (`health` null), or has no `scanEngine`:
 * builds of 17 Dec read scans through `/ocr/text` all the same, and 0.4.3, which has no
 * `/ocr/text`, says to update by its 404 there when a scan is sent.
 */
export function scanNoteFor(
  health: { scanEngine?: boolean; ocr?: boolean } | null,
  computer: boolean,
): string | null {
  if (health?.scanEngine !== false) return null;
  if (health.ocr === true) return computer ? SCAN_WORDS_NO_SCANS_COMPUTER : SCAN_WORDS_NO_SCANS;
  return computer ? SCAN_WORDS_NO_PHOTOS_COMPUTER : SCAN_WORDS_NO_PHOTOS;
}

export const DEFAULT_NLP_URL = (import.meta.env["VITE_NLP_URL"] as string | undefined) ?? "/nlp";

/**
 * The browser app with no usable address of a server. A cleared field, or an address without http,
 * is a part of the app's own site to a browser, and no word goes there.
 */
export const standsAloneAt = (url: string): boolean =>
  DEMO_SITE && (url === DEFAULT_NLP_URL || !/^https?:\/\//i.test(url));

export const DEFAULT_SETTINGS: Settings = {
  // Dev server proxies /anki and /nlp (vite.config.ts); nginx proxies /nlp in production.
  ankiUrl: import.meta.env.DEV ? "/anki" : "http://127.0.0.1:8765",
  nlpUrl: DEFAULT_NLP_URL,
  lang: "nl",
  targetDeck: "Vuurtoren::Nederlands",
  theme: "system",
  help: 0.25,
  newWords: "auto",
  glossClozes: false,
  grammarMarks: true,
  reviewWeek: [1, 1, 1, 1, 1, 1, 1],
  newWordsPerDay: 10,
  minutesPerDay: MINUTES_DEFAULT,
  lessonSize: LESSON_SIZE,
  mixRounds: false,
  daysInARow: true,
  voice: "female",
  autoplayWord: true,
  autoplaySentence: true,
  audioRate: 1,
  translationSource: "offline",
};

/** The language server is down or unreachable (not: it refused one request). */
export const nlpOutage = (e: unknown): boolean =>
  e instanceof NlpError && (e.status === null || e.status === 502 || e.status === 504);

/**
 * What stands in the way when a phone's computer answered `status` (null: no answer), with
 * `detail`, the computer's own words. Null for an answer of the language server itself (a page
 * it could not read), which is passed on as it is.
 */
function computerTrouble(status: number | null, detail?: string): string | null {
  if (status === null) return COMPUTER_AWAY;
  if (status === 410) return COMPUTER_MOVED;
  if (status === 404) return COMPUTER_UNPAIRED;
  if (status === 502 || status === 503 || status === 504)
    return detail?.trim() || COMPUTER_NO_LANGUAGE_SERVER;
  return null;
}

/**
 * [`computerTrouble`] for a failed call to the computer's language server: its status and the
 * detail the computer gave (`NLP /ocr: HTTP 502 <detail>`), else null.
 */
export function computerFailure(e: unknown): string | null {
  if (!(e instanceof NlpError)) return null;
  const detail = /^NLP \S+: HTTP \d+ ([\s\S]*)$/.exec(e.message)?.[1];
  return computerTrouble(e.status, detail?.startsWith("{") ? undefined : detail);
}

/** A loopback address (127.0.0.0/8, ::1, localhost): on a phone, a computer's own, synced here. */
function isLoopback(url: string): boolean {
  let host: string;
  try {
    host = new URL(url).hostname;
  } catch {
    return false;
  }
  return host === "localhost" || host === "[::1]" || /^127\./.test(host);
}

/** Map the client's connection state to what the Settings screen shows. */
function toAnkiStatus(c: AnkiConnectionState): AnkiStatus {
  switch (c.state) {
    case "connected":
      return { connected: true, state: "connected", version: c.version };
    case "needs-key":
      return {
        connected: false,
        state: "needs-key",
        version: c.version,
        error: "Anki allows this site but wants an API key. Enter it above.",
      };
    case "not-allowed":
      return {
        connected: false,
        state: "not-allowed",
        error: "Anki does not allow this site yet.",
      };
    case "busy":
      return {
        connected: false,
        state: "busy",
        error: "Anki did not answer in time. Is a dialog open in Anki?",
      };
    default:
      return {
        connected: false,
        state: "not-running",
        error: "Cannot reach Anki. Is Anki running with the AnkiConnect add-on installed?",
      };
  }
}

export interface LiveSettingsDeps {
  repo: VuurtorenRepository;
  platform: Platform;
  /** Called when a change makes cached learner data stale (new-word budget, language). */
  changed: () => void;
  /**
   * The language server of the Vuurtoren server this device syncs with, or null.
   */
  languageServer?: () =>
    | Promise<{ url: string; token: string; fetch?: typeof globalThis.fetch } | null>
    | { url: string; token: string; fetch?: typeof globalThis.fetch }
    | null;
  /**
   * A phone: no language server of its own, so without a server to sync with the default
   * `/nlp` is only the app's own page. Its calls then fail at once with a plain reason.
   */
  noOwnLanguageServer?: boolean;
  /**
   * A computer with its own language server: the synced server's, when there is one (it
   * analyses unless Settings say this computer).
   */
  serverLanguageServer?: () => Promise<{
    url: string;
    token: string;
    fetch?: typeof globalThis.fetch;
  } | null>;
  /**
   * A phone paired with its computer: the computer's language server, for adding texts only
   * (glosses, packs and the rest never go there), or why it can't be used. Null when the phone
   * has no computer.
   */
  computerLanguageServer?: () => Promise<ComputerLink | null>;
  /** A recorded clip kept on this device (a phone's recordings pack), else null. */
  localClip?: ((voice: string, id: string) => Promise<Blob | null>) | undefined;
  /** Whether that pack is on the phone. */
  clipsInstalled?: (() => Promise<boolean>) | undefined;
}

/** The top bar on a phone whose computer or server isn't reachable (reading still works). */
const PHONE_AWAY = "Your phone needs a computer or a server to read new texts.";

/** What language-server calls fail with where there is none: a phone or a browser on its own. */
const NO_LANGUAGE_SERVER = "no language server on this device";

/**
 * `fetch` that sends `token` as a bearer token to `base` and its paths only (the sync token
 * opens that server's language server).
 */
function withBearer(fetch: typeof globalThis.fetch, base: string, token: string) {
  const root = base.replace(/\/+$/, "");
  return ((input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    if (target !== root && !target.startsWith(`${root}/`)) return fetch(input, init);
    const headers = new Headers(init?.headers);
    headers.set("authorization", `Bearer ${token}`);
    return fetch(input, { ...init, headers });
  }) as typeof globalThis.fetch;
}

/**
 * `fetch` to the server's language server that falls back to this computer's when the server
 * can't be reached or is down (a network error, 502–504): the same path on `local`.
 */
function withFallback(
  fetch: typeof globalThis.fetch,
  base: string,
  local: string,
  localFetch: typeof globalThis.fetch,
): typeof globalThis.fetch {
  const root = base.replace(/\/+$/, "");
  const here = local.replace(/\/+$/, "");
  return (async (input, init) => {
    const target = input instanceof Request ? input.url : String(input);
    if (target !== root && !target.startsWith(`${root}/`)) return fetch(input, init);
    const toLocal = () => localFetch(here + target.slice(root.length), init);
    try {
      const r = await fetch(input, init);
      return r.status >= 502 && r.status <= 504 ? toLocal() : r;
    } catch (e) {
      if (init?.signal?.aborted) throw e;
      return toLocal();
    }
  }) as typeof globalThis.fetch;
}

/** How long an export waits for one recording. */
const EXPORT_CLIP_MS = 10_000;

export function createLiveSettings({
  repo,
  platform,
  changed,
  languageServer,
  serverLanguageServer,
  computerLanguageServer,
  noOwnLanguageServer = false,
  localClip,
  clipsInstalled,
}: LiveSettingsDeps) {
  let cache: Settings | null = null;
  /** The `settings` object as `cache` was read from it, without defaults. */
  let saved: Partial<Settings> | undefined;
  /** Counts what makes a copy that is being read an old one. */
  let version = 0;

  type Lay = <T extends Partial<Settings>>(over: T) => T;
  /** The changes of the saves that are under way, oldest first. */
  const underWay: Lay[] = [];
  const withUnderWay: Lay = (over) => underWay.reduce((all, lay) => lay(all), over);

  async function settings(): Promise<Settings> {
    while (!cache) {
      const reading = version;
      const read = await repo.setting<Partial<Settings>>("settings");
      // Older versions stored the key in the event log; ignore it there.
      const rest: Partial<Settings> & { grammarSpotlights?: boolean } = { ...read };
      delete rest.ankiKey;
      // The all-topics spotlight toggle became margin marks (on by default): whoever had the
      // spotlights on keeps grammar in the reader; the old default (off) is not a choice.
      if (rest.grammarMarks === undefined && rest.grammarSpotlights === true)
        rest.grammarMarks = true;
      delete rest.grammarSpotlights;
      const own = await read050();
      if (reading !== version) continue;
      saved = read;
      cache = { ...DEFAULT_SETTINGS, ...rest, ...own };
      const key = platform.storage.getItem(ANKI_KEY_STORAGE);
      if (key) cache.ankiKey = key;
    }
    return cache;
  }

  const lang = async () => (await settings()).lang;

  /** The settings as the data holds them, without defaults. */
  const stored = async (): Promise<Partial<Settings>> => ({
    ...(await repo.setting<Partial<Settings>>("settings")),
    ...(await read050()),
  });

  /** 0.5.0's own settings that are in the data. */
  async function read050(): Promise<Partial<Settings>> {
    const found = await Promise.all(
      KEYS_050.map(async (name) => [name, await repo.setting(key050(name))] as const),
    );
    return Object.fromEntries(found.filter(([, value]) => value !== undefined));
  }

  /** Writes these of 0.5.0's own settings, all of them or none. */
  async function keep050(patch: Partial<Settings>): Promise<void> {
    await repo.appendAll(
      Object.entries(patch).map(([name, value]) => ({
        type: "SettingChanged" as const,
        key: key050(name),
        value,
      })),
    );
    version++;
    if (cache) cache = { ...cache, ...patch };
  }

  async function write(given: Partial<Settings>): Promise<void> {
    // The note about the minutes is not a setting to choose: the carry-over opens it and
    // `minutesNoticeSeen` closes it. A copy that a screen holds would open it again.
    const patch = { ...given };
    delete patch.minutesNotice;
    // The writes are asked for before anything is waited for, where the settings were read before: a
    // page that goes in the next moment has them kept (kept.ts in the database package).
    if (alone050) await alone050;
    const before = withUnderWay(cache ?? (await settings()));
    // A screen may save the whole object: only what changed is a choice.
    for (const k of Object.keys(patch) as (keyof Settings)[])
      if (patch[k] === before[k]) delete patch[k];
    // English from AI is for texts added from the moment it is turned on.
    const since =
      patch.translationSource === "ai" ? { translationSourceSince: Date.now() } : undefined;
    const lay: Lay = (over) => {
      const next = { ...over, ...patch, ...since };
      if ("translationSource" in patch && !since) delete next.translationSourceSince;
      return next;
    };
    // Secrets never go into the append-only (later: synced) event log.
    if ("ankiKey" in patch) {
      try {
        if (patch.ankiKey) platform.storage.setItem(ANKI_KEY_STORAGE, patch.ankiKey);
        else platform.storage.removeItem(ANKI_KEY_STORAGE);
      } catch {
        // storage full or blocked: the key lasts for this session only
      }
    }
    const known = withUnderWay(saved ?? {});
    const writes: Promise<unknown>[] = [];
    const own = KEYS_050.filter((k) => k in patch);
    if (own.length) writes.push(keep050(Object.fromEntries(own.map((k) => [k, patch[k]]))));
    const isOwn = (k: string) => k === "ankiKey" || (KEYS_050 as readonly string[]).includes(k);
    if (Object.keys(patch).some((k) => !isOwn(k)))
      writes.push(
        // Laid over what is in the data then: a sync may have brought other settings since `before`.
        repo
          .changeSetting<Partial<Settings>>("settings", known, (now) =>
            Object.fromEntries(Object.entries(lay(now ?? {})).filter(([k]) => !isOwn(k))),
          )
          .then(({ event }) => {
            if (event.type === "SettingChanged") saved = event.value as Partial<Settings>;
          }),
      );
    underWay.push(lay);
    const failed = (await Promise.allSettled(writes)).find((w) => w.status === "rejected");
    underWay.splice(underWay.indexOf(lay), 1);
    version++;
    if (failed) {
      // One of the two can be in the data: read again what is.
      cache = null;
      throw failed.reason;
    }
    // What a sync or another save brought meanwhile stays: only this change is laid over it.
    if (cache) cache = lay(cache);
    if ("newWords" in patch || "lang" in patch) changed();
  }

  /** The saves that are under way. */
  const saves = new Set<Promise<unknown>>();
  function save(given: Partial<Settings>): Promise<void> {
    const saving = write(given);
    const ended = saving.catch(() => undefined).finally(() => saves.delete(ended));
    saves.add(ended);
    return saving;
  }

  /** The carry-over while it runs: it reads what is there and writes what is not. */
  let alone050: Promise<unknown> | undefined;
  /** Runs `work` after the saves before it; the ones after it wait. */
  function inTurn<T>(work: () => Promise<T>): Promise<T> {
    const turn = Promise.all([...saves, alone050]).then(work);
    const ended = turn
      .catch(() => undefined)
      .finally(() => {
        if (alone050 === ended) alone050 = undefined;
      });
    alone050 = ended;
    return turn;
  }

  /** The language server for this call: where it is, its address and the fetch that reaches it. */
  const connection = async (): Promise<LanguageConnection> => {
    const s = await settings();
    const url = s.nlpUrl;
    // A computer with a server to sync with analyzes there, itself when it can't.
    const server =
      serverLanguageServer && s.analyseOnServer !== false ? await serverLanguageServer() : null;
    if (server) {
      const direct = withBearer(server.fetch ?? platform.fetch, server.url, server.token);
      return {
        where: "server",
        url: server.url,
        fetch: withFallback(direct, server.url, url, platform.fetch),
        direct,
      };
    }
    // A synced Settings event can carry the computer's custom URL (including localhost).
    // On a paired phone the server connection and its token belong to this device.
    const demo = standsAloneAt(url);
    const theirs =
      noOwnLanguageServer || demo || url === DEFAULT_SETTINGS.nlpUrl
        ? await languageServer?.()
        : null;
    if (theirs)
      return {
        where: "paired",
        url: theirs.url,
        fetch: withBearer(theirs.fetch ?? platform.fetch, theirs.url, theirs.token),
      };
    // The browser app has no language server of its own: nothing is asked, and that is not a
    // fault to report. Nor has a phone that isn't connected to a server.
    const none = noOwnLanguageServer && url === DEFAULT_SETTINGS.nlpUrl;
    const fetch =
      demo || none
        ? ((() => Promise.reject(new Error(NO_LANGUAGE_SERVER))) as typeof globalThis.fetch)
        : platform.fetch;
    if (demo) return { where: "alone", url, fetch };
    if (none) return { where: "none", url, fetch };
    const here = serverLanguageServer !== undefined || url === DEFAULT_SETTINGS.nlpUrl;
    return { where: here ? "here" : "own", url, fetch };
  };

  /** The browser app with no server: nothing is asked, a missing server is not reported. */
  const alone = async () => (await connection()).where === "alone";

  /** One server's `/health`, or why it could not be asked. */
  const askHealth = async (url: string, fetch: typeof globalThis.fetch): Promise<HealthAnswer> => {
    try {
      const health = await new NlpClient({ url, fetch, timeoutMs: 8000 }).health();
      return { health: health as NlpHealth };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e) };
    }
  };

  /**
   * The health of the server the calls use. A synced server is asked without the fallback to
   * this computer (which would answer for it), and this computer is asked apart.
   */
  const languageHealth = async (): Promise<LanguageHealth> => {
    const c = await connection();
    if (c.where !== "server") {
      const answer = await askHealth(c.url, c.fetch);
      if ("health" in answer) clearDegraded("nlp");
      return { where: c.where, url: c.url, ...answer };
    }
    // A phone has no language server of its own to ask.
    if (noOwnLanguageServer) {
      const answer = await askHealth(c.url, c.direct ?? c.fetch);
      if ("health" in answer) clearDegraded("nlp");
      return { where: c.where, url: c.url, ...answer };
    }
    const ownUrl = (await settings()).nlpUrl;
    const [answer, own] = await Promise.all([
      askHealth(c.url, c.direct ?? c.fetch),
      askHealth(ownUrl, platform.fetch),
    ]);
    // The server the calls use answered: an outage reported for it is over.
    if ("health" in answer) clearDegraded("nlp");
    return { where: c.where, url: c.url, ...answer, own: { url: ownUrl, ...own } };
  };

  // Every language-server call feeds the shared degraded signal.
  const nlp = async () => {
    const c = await connection();
    const standsAlone = c.where === "alone";
    // Clearing the address ends an outage reported for the address that was there.
    if (standsAlone) clearDegraded("nlp");
    // A phone reads without its computer; what it can't do then is take new texts.
    return watchClient(
      new NlpClient({ url: c.url, fetch: c.fetch }),
      "nlp",
      standsAlone ? () => false : nlpOutage,
      noOwnLanguageServer && c.where !== "server" ? PHONE_AWAY : DEGRADED_MESSAGES.nlp,
    );
  };

  /** A phone's own language server in Settings: not loopback, which is its computer's, synced. */
  const ownFallback = (c: LanguageConnection): boolean => c.where === "own" && !isLoopback(c.url);

  /** Can the phone add texts through its computer now? */
  const checkComputer = async (pc: ComputerLink): Promise<ComputerState> => {
    if ("unusable" in pc) return { ready: false, message: pc.unusable };
    // Asked once, and no longer than 5 s: a computer that doesn't answer at once is away for
    // this check, and its request is stopped (the app's own request ends after 5 s too).
    const stop = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    const late = new Promise<null>((resolve) => {
      timer = setTimeout(() => {
        stop.abort();
        resolve(null);
      }, COMPUTER_CHECK_SECS * 1000);
    });
    const ask = withBearer(pc.check ?? pc.fetch, pc.url, pc.token);
    const asked = ask(`${pc.url}/health`, { signal: stop.signal }).catch(() => null);
    const res = await Promise.race([asked, late]);
    clearTimeout(timer);
    if (!res) return { ready: false, message: COMPUTER_AWAY };
    if (res.ok) return { ready: true };
    // 0.4.3 has no `/nlp` (404 to everyone) but answers its sync health to a paired phone.
    if (res.status === 404 && pc.syncHealth) {
      const sync = withBearer(pc.check ?? pc.fetch, pc.syncHealth, pc.token);
      const old = await sync(pc.syncHealth, {
        signal: AbortSignal.timeout(COMPUTER_CHECK_SECS * 1000),
      }).catch(() => null);
      if (old?.ok) return { ready: false, message: OLD_COMPUTER };
    }
    const said = (await res.json().catch(() => ({}))) as { detail?: unknown };
    const detail = typeof said.detail === "string" ? said.detail : undefined;
    return {
      ready: false,
      message: computerTrouble(res.status, detail) ?? detail ?? COMPUTER_NO_LANGUAGE_SERVER,
    };
  };

  /**
   * The language server for adding a text: the paired computer's on a phone without a server
   * (`computer: true`), even with an address in Settings, else the one the calls use. With the
   * computer away or unusable, the phone's own address in Settings (not loopback) is used. A
   * computer that is away is not an outage of the phone, so its client is not watched.
   */
  const importNlp = async (): Promise<{ client: NlpClient; computer: boolean }> => {
    const c = await connection();
    // A phone with no server of its own: an address in Settings may be the computer's, synced
    // here (localhost), so a paired computer comes first.
    const pc =
      c.where === "paired" || c.where === "server" ? null : await computerLanguageServer?.();
    if (!pc) return { client: await nlp(), computer: false };
    const state = await checkComputer(pc);
    // With the computer away, the phone's own language server adds the text.
    if (!state.ready && ownFallback(c)) return { client: await nlp(), computer: false };
    if ("unusable" in pc) throw new OurError(pc.unusable);
    // Said within 5 s, instead of after the import's own request gives up (a scan is kept).
    if (!state.ready && state.message === COMPUTER_AWAY) throw new OurError(COMPUTER_AWAY);
    // Each of its requests would end in a 404, which reads as "pair again".
    if (!state.ready && state.message === OLD_COMPUTER) throw new OurError(OLD_COMPUTER);
    // A health check is short; reading and analysing a text may take the computer minutes.
    const health = `${pc.url}/health`;
    const quick = pc.check ?? pc.fetch;
    const routed = ((input, init) =>
      (String(input instanceof Request ? input.url : input) === health ? quick : pc.fetch)(
        input,
        init,
      )) as typeof globalThis.fetch;
    return {
      client: new NlpClient({
        url: pc.url,
        fetch: withBearer(routed, pc.url, pc.token),
        timeoutMs: IMPORT_TIMEOUT_SECS * 1000,
      }),
      computer: true,
    };
  };

  const ankiOptions = async (timeoutMs?: number) => {
    const s = await settings();
    return {
      url: s.ankiUrl,
      fetch: platform.fetch,
      ...(s.ankiKey ? { apiKey: s.ankiKey } : {}),
      ...(timeoutMs ? { timeoutMs } : {}),
    };
  };
  const anki = async (timeoutMs?: number) => new AnkiConnectClient(await ankiOptions(timeoutMs));

  // Clips by voice and id: the same id is always the same sound. A missing one stays missing for
  // the session on a computer (the pack comes with the language server), but not on a phone: its
  // recordings arrive by download, maybe while the app is open, and a word asked for before then
  // would otherwise stay silent (or in the phone's own voice) until the app restarts.
  const clips = new Map<string, Promise<Blob | null>>();

  /**
   * A recording that is on this device, or null: the phone's pack, or the language server inside
   * the computer app. A server elsewhere is not asked: an export wants thousands of them.
   */
  const clipHere = async (id: string): Promise<Blob | null> => {
    const { voice = DEFAULT_SETTINGS.voice, nlpUrl } = await settings();
    const kept = await localClip?.(voice, id).catch(() => null);
    if (kept) return kept;
    const own = serverLanguageServer && (nlpUrl === DEFAULT_SETTINGS.nlpUrl || isLoopback(nlpUrl));
    return own ? new NlpClient({ url: nlpUrl, fetch: platform.fetch }).audioClip(voice, id) : null;
  };

  /**
   * Where one export gets its recordings: this device when it has them, else the server. A clip that
   * can't be had is left out, and a server that fails three times in a row is not asked again.
   */
  const exportClips = async (stop?: AbortSignal): Promise<(id: string) => Promise<Blob | null>> => {
    if (serverLanguageServer || (await clipsInstalled?.().catch(() => false)) || (await alone()))
      return clipHere;
    const { voice = DEFAULT_SETTINGS.voice } = await settings();
    const server = await nlp();
    let failed = 0;
    return async (id) => {
      if (failed === 3) return null;
      try {
        const limit = AbortSignal.timeout(EXPORT_CLIP_MS);
        const signal = stop ? AbortSignal.any([limit, stop]) : limit;
        const clip = await server.audioClip(voice, id, { signal });
        failed = 0;
        return clip;
      } catch {
        failed++;
        return null;
      }
    };
  };

  const services: Pick<
    AppServices,
    | "getSettings"
    | "saveSettings"
    | "ankiStatus"
    | "connectAnki"
    | "ocrAvailable"
    | "scanNote"
    | "readsPhotoPages"
    | "computerState"
    | "analysisPlace"
    | "languageConnection"
    | "languageHealth"
    | "audioClip"
    | "ownVoice"
    | "listening"
    | "minutesNotice"
    | "minutesNoticeSeen"
  > = {
    getSettings: settings,

    async minutesNotice() {
      const s = await settings();
      return s.minutesNotice === "open" ? minutesOf(s) : null;
    },
    async minutesNoticeSeen() {
      if ((await settings()).minutesNotice === "open") await keep050({ minutesNotice: "seen" });
    },

    async analysisPlace() {
      const c = await connection();
      return c.where === "server"
        ? { where: "server" as const, url: c.url }
        : { where: "here" as const };
    },

    async languageConnection() {
      const { where, url } = await connection();
      return { where, url };
    },

    languageHealth,

    async saveSettings(given: Partial<Settings>): Promise<void> {
      return save(given);
    },

    async ankiStatus(): Promise<AnkiStatus> {
      return toAnkiStatus(await probeAnki(await ankiOptions()));
    },

    async connectAnki() {
      const outcome = await requestAnkiPermission(await ankiOptions());
      const status = toAnkiStatus(await probeAnki(await ankiOptions()));
      return { denied: outcome.outcome === "denied", status };
    },

    async audioClip(id: string): Promise<Blob | null> {
      const voice = (await settings()).voice ?? DEFAULT_SETTINGS.voice;
      const key = `${voice}/${id}`;
      let clip = clips.get(key);
      if (!clip) {
        // The recordings on this phone first, then the server's.
        clip = (async () =>
          (await localClip?.(voice, id).catch(() => null)) ?? (await nlp()).audioClip(voice, id))();
        clips.set(key, clip);
        // An unreachable server is not an answer: ask again next time.
        clip.catch(() => clips.delete(key));
        if (localClip)
          void clip.then(
            (blob) => blob ?? clips.delete(key),
            () => undefined,
          );
      }
      return clip.catch(() => null);
    },

    ownVoice: {
      async available() {
        try {
          return (await (await nlp()).health()).data?.["speech"] === true;
        } catch {
          return false;
        }
      },
      say: async (text, rate) => (await nlp()).speech(text, rate),
    },

    listening: {
      async available() {
        try {
          return (await (await nlp()).health()).data?.["listen"] === true;
        } catch {
          return false;
        }
      },
      hear: async (wav) => (await nlp()).listen(wav),
    },

    async ocrAvailable(): Promise<boolean> {
      try {
        return (await (await importNlp()).client.health()).ocr === true;
      } catch {
        return false;
      }
    },

    async readsPhotoPages(): Promise<boolean> {
      try {
        return (await (await importNlp()).client.health()).layoutDetector === true;
      } catch {
        return false;
      }
    },

    async scanNote(): Promise<string | null> {
      try {
        const { client, computer } = await importNlp();
        return scanNoteFor(await client.health(), computer);
      } catch {
        return null;
      }
    },

    async computerState(): Promise<ComputerState | null> {
      const pc = await computerLanguageServer?.();
      if (!pc) return null;
      const state = await checkComputer(pc);
      return !state.ready && ownFallback(await connection()) ? { ready: true } : state;
    },
  };

  return {
    settings,
    lang,
    nlp,
    importNlp,
    connection,
    alone,
    anki,
    clipHere,
    exportClips,
    /** Another device changed the settings: read them again. */
    invalidate: () => {
      version++;
      cache = null;
    },
    stored,
    keep050,
    inTurn,
    services,
  };
}
