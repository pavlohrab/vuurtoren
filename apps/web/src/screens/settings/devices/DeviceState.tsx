/**
 * This device in Your devices, while it syncs through a place: its state, why it is so, and the one
 * next step.
 */
import { ChevronRight } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button, Dialog, NoticeLine, SectionHead, Spinner } from "@app/ui";
import { relativeTime } from "../../../format.js";
import { currentDevice } from "../../../platform/index.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { NewerSynced } from "../../library/NewerSynced.js";
import { ScanComputerAgain } from "./Connect.js";
import { AccountName, PassphraseField } from "./Secrets.js";
import { type DeviceView, atTime, focusOn, nameOf, useThisDevice } from "./deviceState.js";

type Connected = Extract<DeviceView, { kind: "on" | "locked" | "stopped" }>;
type Place = NonNullable<SyncStatus["place"]>;

/** The place out of reach: what still works, and what happens when it is back. */
export function AwayLine({ place }: { place: Place }) {
  const here = useThisDevice();
  return (
    <NoticeLine>
      {nameOf(place, "The")} cannot be reached right now. What you read and practice is saved on{" "}
      {here} and syncs when {nameOf(place)} is back.
    </NoticeLine>
  );
}

/** What stands beside the dot. Times are left out where this device did not keep them. */
function title(status: SyncStatus, view: Connected): string {
  if (view.kind === "locked") return "Sync is locked";
  if (view.kind === "stopped") return "Sync is stopped";
  if (view.away)
    return status.errorSince ? `Not reachable since ${atTime(status.errorSince)}` : "Not reachable";
  return "Sync is on";
}

export function DeviceState({ status, view }: { status: SyncStatus; view: Connected }) {
  const services = useServices();
  const qc = useQueryClient();
  const here = useThisDevice();
  const [progress, setProgress] = useState<string | null>(null);
  const now = useMutation({
    mutationFn: () => services.syncNow(setProgress),
    onSettled: () => qc.invalidateQueries(),
  });
  // Unlocked: the form with the focus is gone.
  const was = useRef(view.kind);
  useEffect(() => {
    if (was.current === "locked" && view.kind !== "locked") focusOn("dev-this-h");
    was.current = view.kind;
  }, [view.kind]);
  const place = status.place!;
  const last = status.last;
  const works = view.kind === "on" && !status.error;
  const away = view.kind === "on" && view.away;
  const stopped = view.kind === "stopped";
  // A phone's computer may have another address now: its code, scanned again, has it.
  const scan = stopped ? view.canScan : !!(status.error && place.computer && status.scan);
  const counts =
    last && (last.sent || last.received) ? ` (${last.sent} sent, ${last.received} received)` : "";
  return (
    <>
      {away ? <AwayLine place={place} /> : null}
      <section className="dev-part" aria-labelledby="dev-this-h">
        <SectionHead
          id="dev-this-h"
          title={here === "this phone" ? "This phone" : "This computer"}
        />
        <div className="dev-state">
          <span className="dev-dot" data-ok={works ? "" : undefined} aria-hidden />
          <b>
            {/* Told when sync works again. Every other state is told by its own line. */}
            <span role="status">{works && last ? "In sync" : ""}</span>
            {works && last ? `, ${relativeTime(last.at)}` : title(status, view)}
          </b>
          {view.kind === "on" ? (
            <button
              type="button"
              className="k-link k-link--sm"
              aria-disabled={now.isPending || undefined}
              onClick={() => {
                if (!now.isPending) now.mutate();
              }}
            >
              {now.isPending ? <Spinner label="Syncing" /> : null}
              Sync now
            </button>
          ) : null}
        </div>
        {now.isPending && progress ? <p className="k-hint">{progress}</p> : null}
        <Why status={status} view={view} here={here} scan={scan} />
        <p className="k-hint">
          {(place.computer
            ? place.label.replace(/^Vuurtoren server/, "Your computer")
            : place.label
          ).replace(" · ", ", ")}
          {last && !stopped ? `${works ? "" : `, synced ${relativeTime(last.at)}`}${counts}` : ""}
        </p>
        <NewerSynced as="note" />
        {/* Said once: the state gives the reason of the last sync already. */}
        {now.isError && now.error.message !== status.error && (last?.at ?? 0) < now.submittedAt ? (
          <p role="alert" className="error-text">
            {errorText(now.error)}
          </p>
        ) : null}
        {view.kind === "locked" ? <Unlock account={place.label} /> : null}
        {scan ? <ScanComputerAgain main={stopped} /> : null}
        {stopped ? (
          <div className="dev-acts">
            <StopSyncing status={status} view={view} look={scan ? "ghost" : "primary"} />
          </div>
        ) : null}
        {status.problems.length ? <Problems problems={status.problems} /> : null}
      </section>
    </>
  );
}

/** The line under the state: the device's name, then why it is so and what to do. */
function Why({
  status,
  view,
  here,
  scan,
}: {
  status: SyncStatus;
  view: Connected;
  here: string;
  scan: boolean;
}) {
  const place = status.place!;
  const name = <span dir="auto">{status.deviceName}</span>;
  const alert = (children: ReactNode) => (
    <p role="alert" className="k-hint">
      {name}. {children}
    </p>
  );
  if (view.kind === "locked") return alert(`Enter your passphrase to sync on ${here} again.`);
  if (view.kind === "stopped") {
    if (view.why === "logged-out")
      return alert(
        `Your server logged ${here} out${status.errorSince ? ` at ${atTime(status.errorSince)}` : ""}. What you read and practice is saved on ${here}. To sync again, press Stop syncing, then connect ${here} again with a new pairing code from your server's page.`,
      );
    if (view.why === "restored")
      return alert(
        `You restored a backup, so ${here} has to be connected again. Open Settings → Your devices, press Stop syncing, then connect ${here} again with a new pairing code.`,
      );
    return alert(`${status.error} Your changes stay on this device.`);
  }
  const more = scan
    ? "If this phone doesn't sync at home, scan your computer's QR code again."
    : // A computer reads what it shares with its phones, and a folder has no server.
      place.kind !== "folder" && !place.computer
      ? "Sync is encrypted with your passphrase. The server cannot read it."
      : "";
  return (
    <>
      {status.error && !view.away ? (
        <p role="alert" className="error-text">
          The last sync did not finish. {status.error} Your changes stay on this device.
        </p>
      ) : null}
      <p className="k-hint">
        {name}. {more}
      </p>
    </>
  );
}

/** Stop syncing asks first, and says what happens to the words here and to a computer's phones. */
export function StopSyncing({
  status,
  view,
  look,
}: {
  status: SyncStatus;
  view: Connected;
  look: "primary" | "ghost" | "link";
}) {
  const services = useServices();
  const qc = useQueryClient();
  const here = useThisDevice();
  const [asking, setAsking] = useState(false);
  // A computer that shares its folder with phones: stopping leaves them behind.
  const lan = currentDevice().bridge?.lan;
  const phones = useQuery({
    queryKey: ["lan-phones"],
    queryFn: () => lan!.phones(),
    enabled: !!lan && asking && status.place?.kind === "folder",
  });
  const stop = useMutation({
    mutationFn: () => services.stopSync(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  const then =
    view.kind !== "stopped"
      ? "Your data stays here, and you can set up sync again later."
      : view.why === "logged-out"
        ? "Your data stays here. Then connect it again with a new pairing code from your server's page."
        : "Your data stays here, and you can set up sync again.";
  const open = () => setAsking(true);
  return (
    <>
      {look === "link" ? (
        <button type="button" className="k-link k-link--sm k-link--danger" onClick={open}>
          Stop syncing…
        </button>
      ) : (
        <Button variant={look} onClick={open}>
          Stop syncing…
        </Button>
      )}
      <Dialog
        open={asking}
        onOpenChange={setAsking}
        alert
        title={`Stop syncing on ${here}?`}
        description={then}
      >
        {phones.data?.length ? (
          <p role="note">
            {phones.data.length === 1
              ? `${phones.data[0]!.name} syncs with this computer. It will ask you to connect it again: scan the new code, or choose the sync option this computer moves to.`
              : `${phones.data.length} phones sync with this computer. They will ask you to connect them again.`}
          </p>
        ) : null}
        {stop.isError ? (
          <p role="alert" className="error-text">
            {errorText(stop.error)}
          </p>
        ) : null}
        <div className="row">
          <Button variant="primary" onClick={() => stop.mutate()} busy={stop.isPending}>
            {stop.isPending ? <Spinner label="Stopping" /> : null}
            {stop.isPending ? "Stopping…" : "Stop syncing"}
          </Button>
          <Button data-dialog-cancel="" onClick={() => setAsking(false)}>
            Cancel
          </Button>
        </div>
      </Dialog>
    </>
  );
}

/** This device lost its sync key: the passphrase or the recovery key brings it back. */
function Unlock({ account }: { account: string }) {
  const services = useServices();
  const qc = useQueryClient();
  const [secret, setSecret] = useState("");
  const [shown, setShown] = useState(false);
  const unlock = useMutation({
    mutationFn: () => services.unlockSync(secret),
    onSuccess: () => setSecret(""),
    onSettled: () => qc.invalidateQueries(),
  });
  return (
    <form
      className="dev-form"
      onSubmit={(e) => {
        e.preventDefault();
        if (secret.trim() && !unlock.isPending) unlock.mutate();
      }}
    >
      <AccountName name={account} />
      <PassphraseField
        label="Enter passphrase"
        value={secret}
        onChange={(e) => setSecret(e.target.value)}
        autoComplete="current-password"
        hint="You can also enter your recovery key."
        shown={shown}
        onShown={setShown}
      />
      <Button type="submit" variant="primary" busy={unlock.isPending} disabled={!secret.trim()}>
        {unlock.isPending ? <Spinner label="Unlocking" /> : null}
        Unlock sync
      </Button>
      {unlock.isError ? (
        <p role="alert" className="error-text">
          {errorText(unlock.error)}
        </p>
      ) : null}
    </form>
  );
}

/** Files and changes sync left out, or still waits for. */
function Problems({ problems }: { problems: SyncStatus["problems"] }) {
  return (
    <details className="k-disclosure sync-problems">
      <summary>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
        {problems.length === 1 ? "1 file or change" : `${problems.length} files or changes`} not
        synced
      </summary>
      <div className="k-disclosure-body">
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
      </div>
    </details>
  );
}
