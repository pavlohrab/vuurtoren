import { useState, type ReactNode } from "react";
import { Button } from "@app/ui";
import { downloadBytes } from "../screens/settings/DataSettings.js";
import { backupFilename } from "@app/db";

/** Full-page message used before the app can start (no router, no providers). */
function Page({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main
      style={{
        maxWidth: 520,
        margin: "12vh auto",
        padding: "0 16px",
        display: "grid",
        gap: 16,
        color: "var(--ink)",
      }}
    >
      <h1 style={{ fontSize: 28 }}>{title}</h1>
      {children}
    </main>
  );
}

/** The stored database was written by a newer Vuurtoren: never fall back to demo data. */
export function BlockedScreen({
  message,
  download,
}: {
  message: string;
  download: () => Promise<Uint8Array>;
}) {
  const [error, setError] = useState<string | null>(null);
  return (
    <Page title="Your data needs a newer Vuurtoren">
      <p role="alert" style={{ margin: 0 }}>
        {message}
      </p>
      <p style={{ margin: 0, color: "var(--ink-muted)" }}>
        Nothing was changed or deleted. Update Vuurtoren (pull the newest version and rebuild or
        redeploy it), then reload this page. You can save a copy of your data first.
      </p>
      <div className="row">
        <Button
          variant="primary"
          onClick={() => {
            setError(null);
            download().then(
              (bytes) => downloadBytes(bytes, backupFilename()),
              (e: unknown) => setError(e instanceof Error ? e.message : "Could not export."),
            );
          }}
        >
          Download backup
        </Button>
        <Button onClick={() => location.reload()}>Reload</Button>
      </div>
      {error ? <p className="error-text">{error}</p> : null}
    </Page>
  );
}

/** The app could not open its data (the desktop app's file, or the browser's). Nothing was changed. */
export function StartFailedScreen({
  reason,
  browser = false,
}: {
  reason: string;
  browser?: boolean | undefined;
}) {
  return (
    <Page title="Vuurtoren could not start">
      <p role="alert" style={{ margin: 0 }}>
        {reason}
      </p>
      <p style={{ margin: 0, color: "var(--ink-muted)" }}>
        {browser
          ? "This page did not change or delete anything. Press Try again. If this page comes back, close your browser or the Vuurtoren app completely and open it again."
          : "Nothing was changed or deleted. Close other programs that may use the file and try again."}
      </p>
      {/* Damaged data never opens, and a page can't repair it. */}
      {browser ? (
        <p style={{ margin: 0, color: "var(--ink-muted)" }}>
          If nothing helps, you can start again by deleting this site&apos;s data in your browser
          settings. That also deletes everything Vuurtoren saved in this browser, so do it only when
          you have a backup or your other devices have the data.
        </p>
      ) : null}
      <div className="row">
        <Button variant="primary" onClick={() => location.reload()}>
          Try again
        </Button>
      </div>
    </Page>
  );
}

/** Another tab already owns the browser database. */
export function BusyTabScreen({ onUseHere }: { onUseHere: () => Promise<void> }) {
  const [state, setState] = useState<"idle" | "waiting" | "failed">("idle");
  return (
    <Page title="Vuurtoren is open in another tab">
      <p style={{ margin: 0 }}>
        The browser lets only one tab use your data at a time, so this tab is paused.
      </p>
      <div className="row">
        <Button
          variant="primary"
          disabled={state === "waiting"}
          onClick={() => {
            setState("waiting");
            onUseHere().catch(() => setState("failed"));
          }}
        >
          Use Vuurtoren in this tab
        </Button>
      </div>
      {state === "failed" ? (
        <p className="error-text" role="alert">
          The other tab is still using your data. Close it and reload this one.
        </p>
      ) : null}
    </Page>
  );
}

/** This tab gave the database to another tab. */
export function ElsewhereScreen() {
  return (
    <Page title="Opened in another tab">
      <p style={{ margin: 0 }}>Vuurtoren is now running in another tab. You can close this one.</p>
      <div className="row">
        <Button onClick={() => location.reload()}>Use Vuurtoren in this tab</Button>
      </div>
    </Page>
  );
}

/**
 * The page before (a reload, another tab) still holds the saved data. This page keeps trying
 * and opens by itself; `stuck` when that takes long.
 */
export function ClosingScreen({ stuck }: { stuck: boolean }) {
  if (!stuck) {
    return (
      <Page title="Opening your data">
        <p role="status" style={{ margin: 0 }}>
          The last page of Vuurtoren is still closing. Your data opens here as soon as it is done.
        </p>
      </Page>
    );
  }
  return (
    <Page title="Your data is still in use">
      <p role="alert" style={{ margin: 0 }}>
        Another Vuurtoren page still uses your data, so this page can&apos;t open it yet. Nothing
        was changed or deleted.
      </p>
      <p style={{ margin: 0, color: "var(--ink-muted)" }}>
        Close Vuurtoren everywhere else and press Try again. If this page comes back, close your
        browser or the Vuurtoren app completely and open it again.
      </p>
      <div className="row">
        <Button variant="primary" onClick={() => location.reload()}>
          Try again
        </Button>
      </div>
    </Page>
  );
}
