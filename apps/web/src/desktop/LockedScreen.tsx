import { useState } from "react";
import { Button, Spinner } from "@app/ui";
import { relativeTime } from "../format.js";
import type { DbLock } from "./bridge.js";
import { LonePage } from "../shell/LonePage.js";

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
    <LonePage title="Vuurtoren is open on another computer" alone>
      <p role="alert">
        Vuurtoren is open on <strong>{lock.host}</strong> (last active{" "}
        {relativeTime(lock.seen * 1000)}) with the same data file. If both change it, one side’s
        changes are lost.
      </p>
      <p>
        Close Vuurtoren on {lock.host}, wait until the sync tool has finished, and try again. If
        Vuurtoren is not running there anymore, open it here.
      </p>
      <p className="lone-quiet">
        <code>{path}</code>
      </p>
      <div className="lone-act">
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
    </LonePage>
  );
}
