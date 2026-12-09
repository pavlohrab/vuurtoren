import { useState } from "react";
import { Button, LogoMark, Spinner } from "@app/ui";
import { relativeTime } from "../format.js";
import type { DbLock } from "./bridge.js";

/**
 * Offline mode: the data file is open in Vuurtoren on another computer (the lock file next to it
 * says so; the folder is synced by Dropbox, OneDrive, …). Opening it here too can lose changes,
 * so the user decides.
 */
export function LockedScreen({
  path,
  lock,
  onOpenAnyway,
}: {
  path: string;
  lock: DbLock;
  onOpenAnyway: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="signin">
      <main className="signin-main" aria-labelledby="locked-title">
        <header className="signin-brand">
          <LogoMark size={56} />
        </header>
        <section className="signin-card">
          <h1 id="locked-title" className="signin-title">
            Vuurtoren is open on another computer
          </h1>
          <p className="signin-lede" role="alert">
            Vuurtoren is open on <strong>{lock.host}</strong> (last active{" "}
            {relativeTime(lock.seen * 1000)}) with the same data file. If both change it, one side’s
            changes are lost.
          </p>
          <p className="signin-lede">
            Close Vuurtoren on {lock.host}, wait until the sync tool has finished, and try again. If
            Vuurtoren is not running there any more, open it here.
          </p>
          <p className="signin-lede" style={{ overflowWrap: "anywhere" }}>
            <code>{path}</code>
          </p>
          <div className="row">
            <Button variant="primary" onClick={() => location.reload()} disabled={busy}>
              Try again
            </Button>
            <Button
              disabled={busy}
              onClick={() => {
                setBusy(true);
                void onOpenAnyway().finally(() => setBusy(false));
              }}
            >
              {busy ? <Spinner label="Opening" /> : null}
              Open anyway
            </Button>
          </div>
        </section>
      </main>
    </div>
  );
}
