/**
 * Settings → Your devices: your data on every device, through a place you choose, encrypted with a
 * passphrase before it leaves the device.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Button, Input, Skeleton, Spinner } from "@app/ui";
import { relativeTime } from "../../../format.js";
import { currentDevice } from "../../../platform/index.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { NewerSynced } from "../../library/NewerSynced.js";
import { NotSyncing, ScanComputerAgain, usePairingInvitation } from "./Connect.js";
import { OtherDevices } from "./OtherDevices.js";
import { RecoveryKey, Secrets, readPending, writePending } from "./Secrets.js";

export function SyncSettings() {
  const services = useServices();
  const status = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const [recovery, setRecoveryState] = useState<string | null>(readPending);
  const setRecovery = (key: string | null) => {
    writePending(key);
    setRecoveryState(key);
  };
  const invitation = usePairingInvitation(status.data);
  if (!status.data) return <Skeleton style={{ height: 120 }} />;
  return (
    <div className="stack settings-stack">
      {recovery ? <RecoveryKey value={recovery} onDone={() => setRecovery(null)} /> : null}
      {invitation.prompt}
      {invitation.active ? null : status.data.place ? (
        <>
          <SyncOn status={status.data} />
          {/* Stopped: the passphrase would change data this device no longer syncs. */}
          {status.data.stopped ? null : <Secrets onRecovery={setRecovery} />}
        </>
      ) : (
        <NotSyncing status={status.data} onRecovery={setRecovery} />
      )}
    </div>
  );
}

/** Sync is on: when it last ran, the devices, Sync now and Stop. */
function SyncOn({ status }: { status: SyncStatus }) {
  const services = useServices();
  const qc = useQueryClient();
  const [progress, setProgress] = useState<string | null>(null);
  const [stopping, setStopping] = useState(false);
  // A computer that shares its folder with phones: stopping (or moving) leaves them behind.
  const lan = currentDevice().bridge?.lan;
  const phones = useQuery({
    queryKey: ["lan-phones"],
    queryFn: () => lan!.phones(),
    enabled: !!lan && stopping && status.place?.kind === "folder",
  });
  const now = useMutation({
    mutationFn: () => services.syncNow(setProgress),
    onSettled: () => qc.invalidateQueries(),
  });
  const stop = useMutation({
    mutationFn: () => services.stopSync(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  const last = status.last;
  // Stopped by itself (`SyncStatus.stopped`): Stop syncing is the next step, and Sync now is gone.
  const stopped = status.stopped;
  // A phone its computer stopped scans the code again: that is the next step, not Stop.
  const scanAgain = !!(status.error && status.place?.computer && status.scan);
  const stopButton = !stopping ? (
    <Button variant={stopped && !scanAgain ? "primary" : "ghost"} onClick={() => setStopping(true)}>
      Stop syncing…
    </Button>
  ) : null;
  return (
    <section className="stack" aria-labelledby="sync-h">
      <h3 className="settings-h3" id="sync-h">
        {stopped ? "Sync stopped" : "Sync is on"}
      </h3>
      <p style={{ margin: 0 }}>
        {status.place!.label}
        {last && !stopped ? (
          <span className="k-hint">
            {" "}
            · synced {relativeTime(last.at)}
            {last.sent || last.received ? ` (${last.sent} sent, ${last.received} received)` : ""}
          </span>
        ) : null}
      </p>
      <NewerSynced as="hint" />
      {status.needsKey ? (
        <Unlock />
      ) : stopped ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {status.error} Your changes stay on this device.
        </p>
      ) : status.error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          The last sync did not finish. {status.error} Your changes stay on this device.
        </p>
      ) : null}
      {scanAgain ? <ScanComputerAgain hint={!stopped} /> : null}
      <OtherDevices status={status} />
      {status.problems.length ? <Problems problems={status.problems} /> : null}
      <div className="row">
        {stopped ? null : (
          <Button variant="primary" onClick={() => now.mutate()} disabled={now.isPending}>
            {now.isPending ? <Spinner label="Syncing" /> : null}
            Sync now
          </Button>
        )}
        {now.isPending && progress ? <span className="k-hint">{progress}</span> : null}
        {stopButton}
      </div>
      {/* Said once: the line above already gives the reason of the last sync. */}
      {now.isError && now.error.message !== status.error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(now.error)}
        </p>
      ) : null}
      {stopping ? (
        <div className="stack" style={{ gap: 8 }}>
          {stopped === "loggedOut" ? (
            <p style={{ margin: 0 }}>
              Stop syncing on this device? Your data stays here. Then connect it again with a new
              pairing code from your server's page.
            </p>
          ) : stopped ? (
            <p style={{ margin: 0 }}>
              Stop syncing on this device? Your data stays here, and you can set up sync again.
            </p>
          ) : (
            <p style={{ margin: 0 }}>
              Stop syncing on this device? Your data stays here, and you can set up sync again
              later.
            </p>
          )}
          {phones.data?.length ? (
            <p role="note" style={{ margin: 0 }}>
              {phones.data.length === 1
                ? `${phones.data[0]!.name} syncs with this computer. It will ask you to connect it again: scan the new code, or choose the sync option this computer moves to.`
                : `${phones.data.length} phones sync with this computer. They will ask you to connect them again.`}
            </p>
          ) : null}
          <div className="row">
            <Button onClick={() => stop.mutate()} disabled={stop.isPending}>
              {stop.isPending ? <Spinner label="Stopping" /> : null}
              {stop.isPending ? "Stopping…" : "Stop syncing"}
            </Button>
            <Button variant="ghost" onClick={() => setStopping(false)}>
              Cancel
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}

/** This device lost its sync key: the passphrase or the recovery key brings it back. */
function Unlock() {
  const services = useServices();
  const qc = useQueryClient();
  const [secret, setSecret] = useState("");
  const unlock = useMutation({
    mutationFn: () => services.unlockSync(secret),
    onSuccess: () => setSecret(""),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <form
      className="stack"
      onSubmit={(e) => {
        e.preventDefault();
        if (secret.trim() && !unlock.isPending) unlock.mutate();
      }}
    >
      <p role="alert" style={{ margin: 0 }}>
        Type your passphrase to sync on this device again.
      </p>
      <Input
        label="Enter passphrase"
        type="password"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        autoComplete="current-password"
        hint="You can also type your recovery key."
      />
      <div className="row">
        <Button type="submit" variant="primary" disabled={!secret.trim() || unlock.isPending}>
          {unlock.isPending ? <Spinner label="Unlocking" /> : null}
          Unlock sync
        </Button>
      </div>
      {unlock.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(unlock.error)}
        </p>
      ) : null}
    </form>
  );
}

/** Files and changes sync left out, or still waits for. */
function Problems({ problems }: { problems: SyncStatus["problems"] }) {
  return (
    <details className="sync-problems">
      <summary>
        {problems.length === 1 ? "1 file or change" : `${problems.length} files or changes`} not
        synced
      </summary>
      <ul aria-label="Not synced">
        {problems.map((p) => (
          <li key={p.what}>
            <code>{p.what}</code>{" "}
            <span className="k-hint">
              {p.leftOut ? "left out: " : "waiting: "}
              {p.error}
            </span>
          </li>
        ))}
      </ul>
    </details>
  );
}
