import { finishBoot } from "./bootSplash.js";
import { compactNowAndThen, mark, named, probe, timed } from "./perf/speed.js";
import { StrictMode, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import { CrashBoundary } from "./shell/CrashScreens.js";
import "./index.css";
import "./siteLook.css";
import { App } from "./App.js";
import {
  type Account,
  type AuthClient,
  type ServerHealth,
  createAuthClient,
  fetchServerHealth,
} from "./auth/client.js";
import { createSyncTokenClient } from "./auth/tokens.js";
import { installFetchWatch } from "./auth/watch.js";
import { desktopBridge, type DesktopBridge } from "./desktop/bridge.js";
import { type LocalBoot, bootDesktopLocal } from "./desktop/local.js";
import { LockedScreen } from "./desktop/LockedScreen.js";
import type { WebDriver } from "@app/db/web";
import type { AppServices } from "./services/types.js";
import type { AccountControls, DataControls, DesktopLocal } from "./shell/AppInfo.js";
import { SessionGate } from "./shell/SessionGate.js";
import { SignInScreen } from "./shell/SignIn.js";
import {
  BlockedScreen,
  BusyTabScreen,
  ClosingScreen,
  ElsewhereScreen,
  StartFailedScreen,
} from "./shell/StorageScreens.js";
import { createBrowserAdmin } from "./storage/browserAdmin.js";
import { markSaved, savedBefore } from "./storage/saved.js";
import { decideStartup, forgetLegacyToken } from "./storage/startup.js";
import { acquireTabLock, type HeldLock } from "./storage/tabLock.js";
import { initTheme } from "./theme.js";
import { initPwa } from "./pwa/pwa.js";
import { installNativeInsets } from "./platform/insets.js";
import { installAndroidSpeech } from "./platform/androidSpeech.js";
import { installExternalLinks } from "./platform/externalLinks.js";
import { watchKeyboard } from "./keyboardHints.js";

initTheme();
initPwa();
installNativeInsets();
// Android: the system's Dutch voice as speechSynthesis (the WebView has none).
installAndroidSpeech();
// Android: links out (Support, dictionaries) open the phone's browser.
installExternalLinks();
watchKeyboard();
// Before any service exists (the NLP client binds fetch when created): a 401 from /api or
// /nlp later on means the session ended, and the sign-in screen comes back.
installFetchWatch();
forgetLegacyToken();
const auth: AuthClient = createAuthClient();

/**
 * Real services by default; `?demo` uses mock data. The data lives on this device: the desktop
 * app's file, or this browser (OPFS). A page served by a Vuurtoren server signs in to it first,
 * and can sync through it.
 */
const DEMO_KEY = "vuurtoren-demo";

/**
 * Demo mode is requested with `?demo` and remembered for the browser session, so in-app
 * navigation (which drops the query string) and reloads stay in demo.
 */
function isDemo(): boolean {
  const asked = new URLSearchParams(location.search).has("demo");
  try {
    if (asked) sessionStorage.setItem(DEMO_KEY, "1");
    return asked || sessionStorage.getItem(DEMO_KEY) === "1";
  } catch {
    return asked;
  }
}

/** Leave demo mode: forget the flag and reload without `?demo`, which opens the real data. */
function leaveDemo(): void {
  try {
    sessionStorage.removeItem(DEMO_KEY);
  } catch {
    /* nothing to forget */
  }
  location.assign(location.pathname);
}

/** What to show after trying to open the user's data. */
type Boot =
  | {
      kind: "app";
      services: AppServices;
      notice?: string;
      data?: DataControls;
      account?: AccountControls;
      /** A page of a Vuurtoren server with sign-in: watch for the session ending. */
      session?: { methods: ServerHealth["authMethods"]; user: string | null };
      /** The desktop app. */
      desktop?: DesktopLocal;
    }
  | { kind: "signin"; health: ServerHealth }
  | { kind: "failed"; reason: string; browser?: boolean }
  | { kind: "blocked"; message: string; download: () => Promise<Uint8Array> }
  | { kind: "busy"; takeOver: () => Promise<void> }
  | { kind: "elsewhere" }
  /** The page before still holds the saved data; the app opens by itself when it lets go. */
  | { kind: "closing"; stuck: boolean }
  /** Desktop app: the data file is open on another computer. */
  | Extract<LocalBoot, { kind: "locked" }>;

/** The Vuurtoren server this page comes from, signed in (or with sign-in off). */
type PageServer = { health: ServerHealth; account: Account };

const INSECURE_NOTICE =
  "Vuurtoren needs https or http://localhost to store data (you opened it over plain http from another device). Use https (see deploy/README.md).";

/** Browser mode: the data did not open. Never the demo or an empty app, which look like lost data. */
const NOT_OPENED: Boot = {
  kind: "failed",
  reason: "Vuurtoren could not open your data on this device.",
  browser: true,
};

/** How long closing the page waits for the last sync before it lets go of the database. */
const LEAVE_WAIT_MS = 3_000;

/** The page before still holds the database: after this long the page says so… */
const CLOSING_LINE_MS = 1_000;
/** …and after this long it also says what to do (a browser stops a closed page within 2 s). */
const CLOSING_STUCK_MS = 10_000;

/** Browser mode: SQLite in OPFS, owned by exactly one tab. */
async function bootBrowser(server: PageServer | null): Promise<Boot> {
  const tab = await acquireTabLock();
  if (tab.status === "busy") {
    return {
      kind: "busy",
      takeOver: async () => show(await openBrowser(await tab.busy.takeOver(), server)),
    };
  }
  return openBrowser(tab.lock, server);
}

async function openBrowser(lock: HeldLock, server: PageServer | null): Promise<Boot> {
  const [{ createRepository, isSchemaTooNew }, { createWebDriver }, { createLiveServices }] =
    await Promise.all([import("@app/db"), import("@app/db/web"), import("./services/live.js")]);
  mark("code loaded");
  // Another tab may ask for the database ("Use Vuurtoren in this tab"): let go of OPFS at once,
  // or stop waiting for it.
  const taken = new AbortController();
  let driver: WebDriver | undefined;
  let stuck: boolean | undefined;
  lock.onTakenOver(() => {
    taken.abort();
    driver?.terminate();
    void show({ kind: "elsewhere" });
  });
  try {
    driver = await createWebDriver("vuurtoren", {
      signal: taken.signal,
      onBusy: (ms) => {
        // Asked after every try; the screen changes twice at most.
        if (ms < CLOSING_LINE_MS || stuck === ms >= CLOSING_STUCK_MS) return;
        stuck = ms >= CLOSING_STUCK_MS;
        void show({ kind: "closing", stuck });
      },
    });
  } catch (e) {
    if (taken.signal.aborted) return { kind: "elsewhere" };
    throw e;
  }
  // Storage failed, but data was saved here before: never open empty in its place.
  if (!driver.persistent && savedBefore()) {
    driver.terminate();
    return NOT_OPENED;
  }
  let repo;
  try {
    repo = named(await createRepository(driver, { probe }), "repo");
    mark("database open (and caught up)");
    if (driver.persistent) await markSaved(repo);
    compactNowAndThen(repo);
  } catch (e) {
    if (taken.signal.aborted) return { kind: "elsewhere" };
    // A database from a newer app must never be replaced by demo data.
    if (isSchemaTooNew(e)) {
      return { kind: "blocked", message: e.message, download: () => driver.exportFile() };
    }
    throw e;
  }
  const tokens = createSyncTokenClient();
  const services = createLiveServices(repo, {
    server: server
      ? {
          origin: location.origin,
          newToken: async (label) => (await tokens.create(label, true)).token,
        }
      : undefined,
  });
  // OPFS access handles are exclusive. Release them when the page goes (including the
  // back/forward cache, which keeps frozen pages alive), and reopen by reloading if a frozen
  // page is restored; otherwise the next page load could not open the database. The last sync
  // (started when the page was hidden) finishes first, or gets a few seconds.
  addEventListener("pagehide", () => {
    const leaving = services.syncBeforeLeaving?.() ?? Promise.resolve();
    const waited = new Promise((r) => setTimeout(r, LEAVE_WAIT_MS));
    void Promise.race([leaving, waited]).finally(() => driver.terminate());
  });
  addEventListener("pageshow", (e) => {
    if (e.persisted) location.reload();
  });
  // Ask the browser not to evict the data under storage pressure. Not waited for long: Firefox
  // asks the user first (a prompt in the address bar), and the page stayed empty until they
  // answered. The answer still comes; the app opens in the meantime.
  const persisted: boolean | null = await Promise.race([
    Promise.resolve(navigator.storage?.persist?.()).then(
      (granted) => granted ?? null,
      () => null,
    ),
    new Promise<null>((done) => setTimeout(() => done(null), 500)),
  ]);
  if (taken.signal.aborted) return { kind: "elsewhere" };
  const secure = isSecureContext;
  const notice = !secure
    ? INSECURE_NOTICE
    : driver.persistent
      ? undefined
      : "Your browser does not allow local storage here (private window), so data will not be saved.";
  const account = server?.account;
  return {
    kind: "app",
    services: timed(services, "services"),
    ...(notice ? { notice } : {}),
    data: {
      mode: "browser",
      persisted,
      persistent: driver.persistent,
      secure,
      admin: createBrowserAdmin(repo, driver),
    },
    ...(account
      ? {
          account: {
            authEnabled: account.authEnabled,
            user: account.user,
            via: account.via,
            signOut: () => auth.signOut(),
            signOutAll: () => auth.signOutAll(),
          },
        }
      : {}),
    ...(server && account?.authEnabled
      ? { session: { methods: server.health.authMethods, user: account.user } }
      : {}),
  };
}

/** The desktop app: data in a local SQLite file, the bundled language server. */
async function bootDesktop(bridge: DesktopBridge): Promise<Boot> {
  const info = await bridge.info().catch(() => null);
  try {
    return await bootDesktopLocal(bridge, info?.nlpBase);
  } catch (e) {
    console.error("The local database could not be opened:", e);
    return {
      kind: "failed",
      reason: `Vuurtoren could not open its data file: ${e instanceof Error ? e.message : String(e)}`,
    };
  }
}

async function boot(): Promise<Boot> {
  const desktop = desktopBridge();
  if (desktop?.home) return bootDesktop(desktop);
  const demo = isDemo();
  // The demo looks like a set-up app: a recent sync, so no "Connect Anki" prompts.
  // The demo data loads only for the demo, not on every start.
  if (demo) {
    const { createMockServices } = await import("./services/mock.js");
    return { kind: "app", services: createMockServices({ synced: true, demoLibrary: true }) };
  }
  const start = await decideStartup({
    demo,
    probe: () => fetchServerHealth(),
    me: () => auth.me(),
  });
  if (start.kind === "signin") return { kind: "signin", health: start.health };
  try {
    return await bootBrowser(start.kind === "browser" ? start.server : null);
  } catch (e) {
    console.error("The saved data could not be opened:", e);
    return NOT_OPENED;
  }
}

const root = document.getElementById("root");
if (!root) throw new Error("#root missing");
const reactRoot = createRoot(root);

/** Render a boot result (also used again after "Use Vuurtoren in this tab" or a login). */
function show(b: Boot): Promise<void> {
  let node: ReactNode;
  switch (b.kind) {
    case "app": {
      if (b.notice) console.warn(b.notice);
      const app = (
        <App
          services={b.services}
          notice={b.notice}
          demo={isDemo()}
          onLeaveDemo={leaveDemo}
          data={b.data}
          account={b.account}
          desktop={b.desktop}
        />
      );
      node = b.session ? (
        <SessionGate
          methods={b.session.methods}
          user={b.session.user}
          signIn={(c) => auth.signIn(c)}
        >
          {app}
        </SessionGate>
      ) : (
        app
      );
      break;
    }
    case "signin":
      node = (
        <SignInScreen
          methods={b.health.authMethods ?? ["token"]}
          signIn={(c) => auth.signIn(c)}
          onSignedIn={() => void boot().then(show)}
        />
      );
      break;
    case "failed":
      node = <StartFailedScreen reason={b.reason} browser={b.browser} />;
      break;
    case "blocked":
      node = <BlockedScreen message={b.message} download={b.download} />;
      break;
    case "busy":
      node = <BusyTabScreen onUseHere={b.takeOver} />;
      break;
    case "closing":
      node = <ClosingScreen stuck={b.stuck} />;
      break;
    case "elsewhere":
      node = <ElsewhereScreen />;
      break;
    case "locked":
      node = (
        <LockedScreen
          path={b.path}
          lock={b.lock}
          onOpenAnyway={async () => show(await b.openAnyway())}
        />
      );
      break;
  }
  reactRoot.render(
    <StrictMode>
      <CrashBoundary>{node}</CrashBoundary>
    </StrictMode>,
  );
  mark("first screen drawn");
  finishBoot();
  return Promise.resolve();
}

void boot().then(show);
