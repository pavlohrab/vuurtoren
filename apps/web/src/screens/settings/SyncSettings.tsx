/**
 * Settings → Your devices: your data on every device, through a place you choose, encrypted with a
 * passphrase before it leaves the device. Connect with a pairing code trades the code (scanned,
 * pasted as a link, or typed) for this device's own sync token.
 */
import { ChevronRight, Dices } from "lucide-react";
import { makePassphrase } from "../../sync/passphrase.js";
import { currentDevice } from "../../platform/index.js";
import { NewerSynced } from "../library/NewerSynced.js";
import { ScanOverlay } from "./ScanOverlay.js";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type FormEvent, useEffect, useState } from "react";
import { Button, Input, Skeleton, Spinner, useToast } from "@app/ui";
import { placeName } from "@app/db";
import {
  type ServerAccess,
  pairingCode,
  parseConnectLink,
  serverAddress,
} from "../../sync/connect.js";
import { relativeTime } from "../../format.js";
import { useServices } from "../../services/context.js";
import type { SetUpHow, SyncPlace, SyncStatus } from "../../services/syncTypes.js";
import { useBackClose } from "../../shell/backStack.js";
import { usePhoneWindow } from "../../shell/revealAboveSheet.js";
import { CopyBlock } from "./shared.js";
import { errorText } from "../../services/errors.js";

type Kind = SyncPlace["kind"];
/** A choice under Where: the server connected with a pairing code, a server, a folder or WebDAV. */
type Choice = "paired" | Kind;
const HOWS: { how: SetUpHow; title: string; sub: string }[] = [
  {
    how: "join",
    title: "Join your synced data",
    sub: "Get the data you synced before. You need its passphrase or recovery key.",
  },
  {
    how: "start",
    title: "Start syncing from this device",
    sub: "Start with the data on this device. You choose a passphrase and get a recovery key.",
  },
];
/** SY-R's button shows only with this device's flag set (until the three-device check). */
function replaceFlag(): boolean {
  try {
    return localStorage.getItem("vuurtoren.flags.replaceSync") === "1";
  } catch {
    return false;
  }
}

/** The places this device can choose. */
function choices(status: SyncStatus): { id: Choice; title: string; sub: string }[] {
  return [
    ...(status.paired
      ? [
          {
            id: "paired" as const,
            title: "Your Vuurtoren server",
            sub: `This device is connected to ${new URL(status.paired).host}.`,
          },
        ]
      : []),
    // A phone connected with a pairing code has its server: Change server starts over instead.
    ...(status.paired && status.scan
      ? []
      : [
          {
            id: "server" as const,
            // The connected server is Your Vuurtoren server, so this one is another.
            title: status.paired ? "Another Vuurtoren server" : "Your Vuurtoren server",
            sub: "A Vuurtoren server you run yourself.",
          },
        ]),
    ...(status.places.includes("folder")
      ? [
          {
            id: "folder" as const,
            title: "A folder you already sync",
            sub: "A folder that Syncthing, Dropbox or iCloud Drive keeps in sync.",
          },
        ]
      : []),
    ...(status.places.includes("webdav")
      ? [
          {
            id: "webdav" as const,
            title: "WebDAV",
            sub: "Nextcloud, ownCloud or a NAS.",
          },
        ]
      : []),
  ];
}

/** The recovery key waiting to be saved: it stays across reloads of this tab until confirmed. */
const RECOVERY_KEY = "vuurtoren.sync.recovery";
function readPending(): string | null {
  try {
    return sessionStorage.getItem(RECOVERY_KEY);
  } catch {
    return null;
  }
}
function writePending(key: string | null): void {
  try {
    if (key) sessionStorage.setItem(RECOVERY_KEY, key);
    else sessionStorage.removeItem(RECOVERY_KEY);
  } catch {
    // Kept in the page only.
  }
}

// Anyone can compose a pairing URL. Confirm the destination before contacting it.
// A phone already paired with a computer can rescan that computer's code when its Wi-Fi address
// changes. Another computer's code waits for Stop syncing, like a server's.
function usePairingInvitation(status: SyncStatus | undefined, onboarding = false) {
  const services = useServices();
  const qc = useQueryClient();
  const { data: raw } = useQuery({
    queryKey: ["sync", "pending-link"],
    queryFn: () => services.pendingConnectLink(),
    enabled: !!status?.scan,
    gcTime: 0,
  });
  const incoming = raw ? parseConnectLink(raw) : null;
  const [progress, setProgress] = useState<string | null>(null);
  const connect = useMutation({
    mutationFn: (link: ServerAccess) =>
      services.connectServer(link, status?.deviceName ?? "", setProgress),
    // Everything: the account's profile and words can have come in.
    onSuccess: () => qc.invalidateQueries(),
    onSettled: () => setProgress(null),
  });
  if (!status || !raw || !incoming) return { prompt: null, active: false };
  const blocked = status.paired
    ? "Change server"
    : status.place && !(status.place.pinned && incoming.pinned === status.place.pinned)
      ? "Stop syncing"
      : null;
  return {
    active: !blocked,
    prompt: (
      <div className="stack">
        <h3 className="settings-h3">Connect to {new URL(incoming.server).host}?</h3>
        <p className="k-hint">
          {blocked
            ? `To use this code, choose ${blocked} ${
                // The welcome shows no Stop syncing: it is in Settings.
                onboarding && blocked === "Stop syncing" ? "in Settings → Your devices" : "below"
              } first. Your data stays on this device.`
            : `Only connect if you recognize this ${incoming.pinned ? "computer" : "server"}.`}
        </p>
        <div className="row">
          {blocked ? null : (
            <Button disabled={connect.isPending} onClick={() => connect.mutate(incoming)}>
              Connect
            </Button>
          )}
          <Button
            variant="ghost"
            disabled={connect.isPending}
            onClick={() => {
              services.dismissConnectLink(raw);
              qc.setQueryData(["sync", "pending-link"], null);
              connect.reset();
            }}
          >
            Cancel
          </Button>
        </div>
        {connect.isPending ? <p role="status">{progress ?? "Connecting…"}</p> : null}
        {connect.error ? (
          <p role="alert" className="error-text">
            {errorText(connect.error)}
          </p>
        ) : null}
      </div>
    ),
  };
}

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

/**
 * The welcome's Connect your phone (phones): the same steps as here, without the rest of
 * Settings. First the pairing code (scanned, a link or typed), then the passphrase to join the
 * synced data; once sync is on, one line says so. `onState` tells the welcome how far it got.
 */
export function ConnectYourServer({
  onState,
}: {
  onState?: (state: "none" | "paired" | "on") => void;
}) {
  const services = useServices();
  const status = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const [recovery, setRecoveryState] = useState<string | null>(readPending);
  const setRecovery = (key: string | null) => {
    writePending(key);
    setRecoveryState(key);
  };
  const state = !status.data
    ? null
    : status.data.place
      ? "on"
      : status.data.paired
        ? "paired"
        : "none";
  useEffect(() => {
    if (state) onState?.(state);
  }, [state, onState]);
  const invitation = usePairingInvitation(status.data, true);
  if (!status.data) return <Skeleton style={{ height: 120 }} />;
  const host = status.data.paired ? new URL(status.data.paired).host : null;
  return (
    <div className="stack settings-stack">
      {recovery ? <RecoveryKey value={recovery} onDone={() => setRecovery(null)} /> : null}
      {invitation.prompt}
      {invitation.active ? null : status.data.place ? (
        <p role="status" style={{ margin: 0 }}>
          Connected{host ? ` to ${host}` : ""}. Sync is on.
        </p>
      ) : (
        <NotSyncing status={status.data} onRecovery={setRecovery} bare />
      )}
    </div>
  );
}

/**
 * Not syncing yet. On a phone (it scans) there is one way in: Scan QR code first, with Enter
 * pairing code and Use an existing sync token under Connect manually; once paired, the
 * connected server and the passphrase. Elsewhere Connect with a pairing code is a fold-out next to
 * Set up sync.
 */
function NotSyncing({
  status,
  onRecovery,
  bare = false,
}: {
  status: SyncStatus;
  onRecovery: (key: string) => void;
  bare?: boolean;
}) {
  const [withToken, setWithToken] = useState(false);
  const small = usePhoneWindow();
  const phone = status.scan;
  if (status.paired) {
    return <SetUp key={status.paired ?? ""} status={status} onRecovery={onRecovery} />;
  }
  if (phone && withToken) {
    return (
      <div className="stack settings-stack">
        <SetUp key="token" status={status} onRecovery={onRecovery} />
        <div className="row">
          <Button variant="ghost" onClick={() => setWithToken(false)}>
            Scan the QR code instead
          </Button>
        </div>
      </div>
    );
  }
  if (phone)
    return <ConnectServer status={status} bare={bare} onUseToken={() => setWithToken(true)} />;
  if (bare) return <ConnectServer status={status} bare />;
  // A phone-sized window joins a computer or server: the pairing code first and open, then the
  // passphrase steps. Elsewhere: setting up sync, the code folded under it.
  const code = (
    <details className="k-disclosure" open={small || undefined}>
      <summary>
        <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
        Connect with a pairing code
      </summary>
      <div className="k-disclosure-body">
        <ConnectServer status={status} bare />
      </div>
    </details>
  );
  return (
    <>
      {small ? code : null}
      <SetUp key="" status={status} onRecovery={onRecovery} needsChoice={small} />
      {small ? null : code}
    </>
  );
}

/**
 * Connected with a pairing code but not syncing yet: start over with another server. The
 * stored sync token is deleted, so this asks first.
 */
function ChangeServer({ host }: { host: string }) {
  const services = useServices();
  const qc = useQueryClient();
  const [asking, setAsking] = useState(false);
  const forget = useMutation({
    mutationFn: () => services.stopSync(),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  if (!asking) {
    return (
      <div className="row">
        <Button type="button" variant="ghost" onClick={() => setAsking(true)}>
          Change server…
        </Button>
      </div>
    );
  }
  return (
    <div className="stack sync-confirm" role="group" aria-label="Change server">
      <p style={{ margin: 0 }}>
        Forget {host}? To sync with this server later, you will need to connect this device again.
      </p>
      <div className="row">
        <Button
          type="button"
          variant="primary"
          onClick={() => forget.mutate()}
          disabled={forget.isPending}
        >
          Forget and change server
        </Button>
        <Button type="button" variant="ghost" onClick={() => setAsking(false)}>
          Cancel
        </Button>
      </div>
      {forget.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(forget.error)}
        </p>
      ) : null}
    </div>
  );
}

/** A recovery key, shown once: it opens the synced data when the passphrase is forgotten. */
function RecoveryKey({ value, onDone }: { value: string; onDone: () => void }) {
  return (
    <section className="stack sync-recovery" aria-labelledby="recovery-h" role="status">
      <h3 className="settings-h3" id="recovery-h">
        Your recovery key
      </h3>
      <p style={{ margin: 0 }}>
        Keep it in a password manager or on paper. You see it only once, and it opens your data if
        you forget the passphrase.
      </p>
      <CopyBlock label="Recovery key" text={value} />
      <div className="row">
        <Button onClick={onDone}>I have saved it</Button>
      </div>
    </section>
  );
}

/** Change the passphrase, or make a new recovery key, after proving the current one. */
function Secrets({ onRecovery }: { onRecovery: (key: string) => void }) {
  const services = useServices();
  const toast = useToast();
  const [open, setOpen] = useState<"pass" | "key" | null>(null);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  // A passphrase made for you is shown, so you can write it down.
  const [made, setMade] = useState(false);
  const change = useMutation({
    mutationFn: () => services.changeSyncPassphrase(current, next),
    onSuccess: () => {
      reset();
      toast("Passphrase changed", "Use the new one on new devices; your devices keep syncing.");
    },
  });
  const renew = useMutation({
    mutationFn: () => services.newSyncRecoveryKey(current),
    onSuccess: (key) => {
      reset();
      onRecovery(key);
    },
  });
  /** Close the form (or open another): its fields and the last error go. */
  const reset = (form: "pass" | "key" | null = null) => {
    setOpen(form);
    setCurrent("");
    setNext("");
    change.reset();
    renew.reset();
  };
  const busy = change.isPending || renew.isPending;
  const error = change.error ?? renew.error;
  return (
    <section className="stack" aria-labelledby="secrets-h">
      <h3 className="settings-h3" id="secrets-h">
        Passphrase and recovery key
      </h3>
      {open === null ? (
        <div className="row">
          <Button onClick={() => reset("pass")}>Change passphrase…</Button>
          <Button variant="ghost" onClick={() => reset("key")}>
            Make a new recovery key…
          </Button>
        </div>
      ) : (
        <form
          className="stack"
          onSubmit={(e) => {
            e.preventDefault();
            if (open === "pass") change.mutate();
            else renew.mutate();
          }}
        >
          <Input
            label="Current passphrase or recovery key"
            type="password"
            value={current}
            onChange={(e) => setCurrent(e.target.value)}
            autoComplete="current-password"
          />
          {open === "pass" ? (
            <>
              <Input
                label="New passphrase"
                type={made ? "text" : "password"}
                value={next}
                onChange={(e) => setNext(e.target.value)}
                autoComplete="new-password"
                hint="Use at least 8 characters. Your other devices keep syncing."
              />
              <MakeOne
                onMake={(p) => {
                  setNext(p);
                  setMade(true);
                }}
              />
            </>
          ) : (
            <p className="k-hint" style={{ margin: 0 }}>
              The old recovery key stops working.
            </p>
          )}
          <div className="row">
            <Button
              type="submit"
              variant="primary"
              disabled={busy || !current || (open === "pass" && next.trim().length < 8)}
            >
              {busy ? <Spinner label="Working" /> : null}
              {open === "pass" ? "Change passphrase" : "Make a new recovery key"}
            </Button>
            <Button type="button" variant="ghost" onClick={() => reset()}>
              Cancel
            </Button>
          </div>
        </form>
      )}
      {error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(error)}
        </p>
      ) : null}
    </section>
  );
}

/** Choose a place, a passphrase and this device's name; then the first sync. */
function SetUp({
  status,
  onRecovery,
  needsChoice = false,
}: {
  status: SyncStatus;
  onRecovery: (key: string) => void;
  /** Phones: Next waits until This device has a choice. */
  needsChoice?: boolean;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  // A server connected with a pairing code holds another device's data, unless it was empty when
  // this device paired (a new server, or after Start new sync).
  const [how, setHow] = useState<SetUpHow | null>(
    status.paired ? (status.pairedEmpty ? "start" : "join") : null,
  );
  const options = choices(status);
  const [choice, setChoice] = useState<Choice>(options[0]!.id);
  const kind: Kind = choice === "paired" ? "server" : choice;
  const [fields, setFields] = useState<Record<string, string>>({});
  const [passphrase, setPassphrase] = useState("");
  const [show, setShow] = useState(false);
  const [name, setName] = useState(status.deviceName);
  const [progress, setProgress] = useState<string | null>(null);
  const f = (k: string) => fields[k] ?? "";
  const set = (k: string) => (e: { target: { value: string } }) =>
    setFields((x) => ({ ...x, [k]: e.target.value }));

  const place = (): SyncPlace => {
    switch (kind) {
      case "server":
        return choice === "paired"
          ? { kind, url: status.paired!, token: "", kept: true }
          : { kind, url: f("url").trim(), token: f("token").trim() };
      case "webdav":
        return { kind, url: f("url").trim(), user: f("user").trim(), password: f("password") };
      case "folder":
        return { kind, path: f("path") };
    }
  };
  /** The chosen place in a few words, for "Connected to …". */
  const placeShort = (): string => {
    const p = place();
    if (p.kind === "folder") return p.path;
    try {
      return new URL(p.url).host;
    } catch {
      return p.url;
    }
  };
  const ready =
    how !== null &&
    passphrase.trim().length >= 8 &&
    (choice === "paired"
      ? true
      : kind === "server"
        ? /^https?:\/\/./.test(f("url").trim())
        : kind === "webdav"
          ? /^https?:\/\/./.test(f("url").trim()) && !!f("user").trim()
          : !!f("path"));

  // Replace the place's data with this device's library. Behind a flag until the three-device check
  // has passed (vuurtoren.flags.replaceSync = "1" in this device's storage).
  const canReplace = !!services.replaceSyncData && replaceFlag();
  const [confirmReplace, setConfirmReplace] = useState(false);
  const replace = useMutation({
    mutationFn: () => services.replaceSyncData!(place(), passphrase, name, setProgress),
    onSuccess: async (r) => {
      setPassphrase("");
      setConfirmReplace(false);
      if (r.recoveryKey) onRecovery(r.recoveryKey);
      toast(
        "Sync started again",
        `${
          place().kind === "folder"
            ? "The old data is kept as a backup in this folder."
            : "The old data is kept on the server."
        } Your other devices join again with the new passphrase.`,
      );
      await qc.invalidateQueries();
    },
  });
  const start = useMutation({
    mutationFn: () => services.setUpSync(place(), how!, passphrase, name, setProgress),
    onSuccess: async (r) => {
      setPassphrase("");
      if (r.recoveryKey) onRecovery(r.recoveryKey);
      toast(
        r.error ? "This device is connected" : r.created ? "Sync is on" : "This device is in sync",
        r.error
          ? "Sync hasn't finished yet."
          : r.created
            ? "Choose Join your synced data on your other devices, with the same passphrase."
            : "Your data from your other devices is here.",
        r.error
          ? {
              label: "Sync now",
              onAct: () => void services.syncNow(() => {}).finally(() => qc.invalidateQueries()),
            }
          : undefined,
      );
      await qc.invalidateQueries();
    },
    // Whatever happened, show what is set up now.
    onSettled: () => qc.invalidateQueries({ queryKey: ["sync"] }),
  });
  const pick = useMutation({
    mutationFn: () => services.pickSyncFolder(),
    onSuccess: (path) => path && setFields((x) => ({ ...x, path })),
  });
  // One step at a time: this device and where, then the place's details, then the name and
  // passphrase. Next checks the step and says what is missing, under the field.
  const needsDetails = choice !== "paired";
  const steps: ("how" | "where" | "lock")[] = needsDetails
    ? ["how", "where", "lock"]
    : ["how", "lock"];
  const [step, setStep] = useState<"how" | "where" | "lock">("how");
  const [tried, setTried] = useState<Record<string, boolean>>({});
  const at = Math.max(0, steps.indexOf(step));
  // Android Back goes one step back, like the step's own Back.
  useBackClose(at > 0, () => setStep(steps[at - 1]!));
  const errors = {
    how: how === null ? "Choose Join your synced data or Start syncing from this device." : null,
    url:
      needsDetails && kind !== "folder" && !/^https?:\/\/./.test(f("url").trim())
        ? "Type an address that starts with https://."
        : null,
    token:
      needsDetails && kind === "server" && !f("token").trim()
        ? "Type your sync token, or connect with a pairing code instead."
        : null,
    user: kind === "webdav" && !f("user").trim() ? "Type your username on that server." : null,
    password:
      kind === "webdav" && !f("password") ? "Type the app password you made on that server." : null,
    path: kind === "folder" && !f("path") ? "Choose a folder." : null,
    passphrase: passphrase.trim().length < 8 ? "Type at least 8 characters." : null,
  };
  const stepOk = (st: string) =>
    st === "how"
      ? !errors.how
      : st === "where"
        ? !errors.url && !errors.token && !errors.user && !errors.password && !errors.path
        : !errors.passphrase;
  const err = (st: string, key: keyof typeof errors) => (tried[st] ? errors[key] : null);
  const next = () => {
    setTried((t) => ({ ...t, [step]: true }));
    if (stepOk(step)) setStep(steps[at + 1] ?? step);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (step !== "lock") return next();
    setTried((t) => ({ ...t, lock: true }));
    if (ready && !start.isPending) start.mutate();
  };

  // Start on a place that already has sync data: its own screen with the two ways on, not an error
  // line under the form.
  const occupied =
    start.isError &&
    how === "start" &&
    /already holds Vuurtoren sync data|started sync data .* at the same moment/.test(
      errorText(start.error),
    );
  if (occupied && confirmReplace) {
    return (
      <section className="stack" aria-labelledby="sync-replace-h">
        <h3 className="settings-h3" id="sync-replace-h">
          Replace it with this device&rsquo;s library?
        </h3>
        <p className="k-hint" style={{ margin: 0 }}>
          {place().kind === "folder"
            ? "The data in this folder"
            : `The data at ${placeHost(place())}`}{" "}
          moves aside as a backup and is not deleted. Your other devices join again with the new
          passphrase.
        </p>
        {replace.isPending ? <p className="k-hint">{progress ?? "Starting again…"}</p> : null}
        {replace.isError ? (
          <p className="error-text" role="alert">
            {errorText(replace.error)}
          </p>
        ) : null}
        <div className="row">
          <Button variant="primary" disabled={replace.isPending} onClick={() => replace.mutate()}>
            Replace it
          </Button>
          <Button disabled={replace.isPending} onClick={() => setConfirmReplace(false)}>
            Cancel
          </Button>
        </div>
      </section>
    );
  }
  if (occupied) {
    return (
      <section className="stack" aria-labelledby="sync-occupied-h">
        <h3 className="settings-h3" id="sync-occupied-h">
          {placeName(kind, "This")} already has synced data.
        </h3>
        <p className="k-hint" style={{ margin: 0 }}>
          Join this data with its passphrase, or choose another sync option.
        </p>
        <div className="row">
          <Button
            variant="primary"
            onClick={() => {
              start.reset();
              setHow("join");
              setPassphrase("");
              setStep("lock");
            }}
          >
            Join this data
          </Button>
          <Button
            onClick={() => {
              start.reset();
              setStep(needsDetails ? "where" : "how");
            }}
          >
            Choose another sync option
          </Button>
        </div>
        {canReplace ? (
          <button type="button" className="link-button" onClick={() => setConfirmReplace(true)}>
            Replace it with this device&rsquo;s library
          </button>
        ) : null}
      </section>
    );
  }

  return (
    <form className="stack" onSubmit={submit} aria-labelledby="sync-h" noValidate>
      {/* One heading per step, saying what this step is. */}
      <h3 className="settings-h3" id="sync-h">
        {step === "how"
          ? "Set up sync"
          : step === "where"
            ? "Where do you want to sync?"
            : how === "join"
              ? "Join your synced data"
              : "Start syncing from this device"}
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        Step {at + 1} of {steps.length}
        {step === "how"
          ? ". Sync keeps your words, texts, reviews and progress the same on every device."
          : null}
      </p>

      {step === "how" ? (
        <>
          <fieldset className="sync-kinds">
            <legend className="k-label">This device</legend>
            {HOWS.map((h) => (
              <label key={h.how} className="sync-kind">
                <input
                  type="radio"
                  name="sync-how"
                  checked={how === h.how}
                  onChange={() => {
                    setHow(h.how);
                    start.reset();
                  }}
                />
                <span>
                  <span className="sync-kind-title">{h.title}</span>
                  <span className="k-hint">{h.sub}</span>
                </span>
              </label>
            ))}
            {err("how", "how") ? (
              <span className="k-field-error" role="alert">
                {err("how", "how")}
              </span>
            ) : null}
          </fieldset>
          {options.length === 1 && choice === "paired" ? (
            <p className="sync-connected" role="status" style={{ margin: 0 }}>
              Connected to <strong>{new URL(status.paired!).host}</strong> with a pairing code.
            </p>
          ) : (
            <fieldset className="sync-kinds">
              <legend className="k-label">Where</legend>
              {options.map((k) => (
                <label key={k.id} className="sync-kind">
                  <input
                    type="radio"
                    name="sync-kind"
                    checked={choice === k.id}
                    onChange={() => setChoice(k.id)}
                  />
                  <span>
                    <span className="sync-kind-title">{k.title}</span>
                    <span className="k-hint">{k.sub}</span>
                  </span>
                </label>
              ))}
            </fieldset>
          )}
        </>
      ) : null}

      {step === "where" && kind === "server" ? (
        <>
          <Input
            label="Server address"
            placeholder="https://vuurtoren.example.org"
            value={f("url")}
            onChange={set("url")}
            error={err("where", "url")}
            autoFocus
          />
          <Input
            label="Sync token"
            placeholder="ksync_…"
            value={f("token")}
            onChange={set("token")}
            autoComplete="off"
            error={err("where", "token")}
          />
        </>
      ) : step === "where" && kind === "webdav" ? (
        <>
          <details className="sync-help">
            <summary>How to set it up with Nextcloud</summary>
            <ol>
              <li>In Nextcloud Files, make a folder named Vuurtoren.</li>
              <li>
                Copy the WebDAV address from Files → Files settings (bottom left) and add /Vuurtoren
                to it.
              </li>
              <li>
                Make an app password: Settings → Security → Devices &amp; sessions → Create new app
                password. Use it here, not your main password.
              </li>
            </ol>
          </details>
          <Input
            label="WebDAV address"
            placeholder="https://cloud.example.org/remote.php/dav/files/you/Vuurtoren"
            value={f("url")}
            onChange={set("url")}
            error={err("where", "url")}
            autoFocus
          />
          <Input
            label="Username"
            value={f("user")}
            onChange={set("user")}
            autoComplete="username"
            error={err("where", "user")}
          />
          <Input
            label="App password"
            type="password"
            value={f("password")}
            onChange={set("password")}
            autoComplete="off"
            error={err("where", "password")}
          />
        </>
      ) : step === "where" ? (
        <>
          <details className="sync-help">
            <summary>How to set it up with Syncthing</summary>
            <ol>
              <li>Make a folder, for example ~/Sync/Vuurtoren.</li>
              <li>In Syncthing, share that folder with your other computers.</li>
              <li>Choose it here on each computer. Phones sync through your server or WebDAV.</li>
            </ol>
          </details>
          <div className="row" style={{ alignItems: "center" }}>
            <Button type="button" onClick={() => pick.mutate()} disabled={pick.isPending}>
              Choose a folder
            </Button>
            <span className="k-hint">{f("path") || "No folder chosen"}</span>
          </div>
          {err("where", "path") ? (
            <span className="k-field-error" role="alert">
              {err("where", "path")}
            </span>
          ) : null}
        </>
      ) : null}

      {step === "lock" ? (
        <>
          {how === "join" ? (
            <p className="k-hint" style={{ margin: 0 }}>
              Connected to {placeShort()}
            </p>
          ) : null}
          {/* A paired device gave its name when it connected, and the server lists it so. */}
          {choice === "paired" ? null : (
            <Input
              label="This device's name"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          )}
          <div className="stack" style={{ gap: 4 }}>
            <Input
              label={how === "join" ? "Passphrase or recovery key" : "Passphrase"}
              type={show ? "text" : "password"}
              value={passphrase}
              onChange={(e) => setPassphrase(e.target.value)}
              autoComplete={how === "join" ? "current-password" : "new-password"}
              autoFocus
              error={err("lock", "passphrase")}
              hint={
                how === "join"
                  ? "Type the passphrase of this synced data, or its recovery key."
                  : "Use at least 8 characters, for example a few words. Your other devices ask for this passphrase, so keep it safe."
              }
            />
            {how === "join" ? null : (
              <MakeOne
                onMake={(p) => {
                  setPassphrase(p);
                  setShow(true);
                }}
              />
            )}
            <label className="row k-hint" style={{ gap: 6 }}>
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} />
              Show the passphrase
            </label>
          </div>
        </>
      ) : null}

      <div className="row">
        {at > 0 ? (
          <Button type="button" variant="ghost" onClick={() => setStep(steps[at - 1]!)}>
            Back
          </Button>
        ) : null}
        {step === "lock" ? (
          <Button type="submit" variant="primary" disabled={start.isPending}>
            {start.isPending ? <Spinner label="Starting" /> : null}
            {how === "join" ? "Join and sync" : "Start syncing"}
          </Button>
        ) : (
          <Button
            type="submit"
            variant="primary"
            disabled={needsChoice && step === "how" && how === null}
          >
            Next
          </Button>
        )}
        {start.isPending && progress ? <span className="k-hint">{progress}</span> : null}
      </div>
      {start.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(start.error)}
        </p>
      ) : null}
      {status.paired ? <ChangeServer host={new URL(status.paired).host} /> : null}
    </form>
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
  const replace = useMutation({
    mutationFn: (id: string) => services.replaceDevice(id),
    onSettled: () => qc.invalidateQueries(),
  });
  // Another device with this one's name: often this same phone before a reinstall.
  const self = status.devices.find((d) => d.self);
  const twins = self
    ? status.devices.filter(
        (d) => !d.self && d.name.trim().toLowerCase() === self.name.trim().toLowerCase(),
      )
    : [];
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
      {status.devices.length ? (
        <ul className="sync-devices" aria-label="Devices">
          {status.devices.map((d) => (
            <li key={d.id}>
              <span>{d.name}</span>
              <span className="k-hint">
                {d.self ? "this device" : d.at ? `synced ${relativeTime(d.at)}` : ""}
              </span>
            </li>
          ))}
        </ul>
      ) : null}
      {twins.map((d) => (
        <div key={d.id} className="row" style={{ alignItems: "center" }}>
          <span className="k-hint">
            Another device is also called “{d.name}”{d.at ? `, synced ${relativeTime(d.at)}` : ""}.
            Was it this same device?
          </span>
          <Button variant="ghost" onClick={() => replace.mutate(d.id)} disabled={replace.isPending}>
            Yes, it was this device
          </Button>
        </div>
      ))}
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

/** A dice button: five easy words for a passphrase, shown, with a reminder to keep them. */
function MakeOne({ onMake }: { onMake: (passphrase: string) => void }) {
  const [made, setMade] = useState(false);
  return (
    <div className="row" style={{ gap: 8, alignItems: "center" }}>
      <Button
        type="button"
        variant="ghost"
        size="sm"
        aria-label="Make a passphrase for me"
        title="Make a passphrase for me"
        onClick={() => {
          onMake(makePassphrase());
          setMade(true);
        }}
      >
        <Dices size={18} aria-hidden />
      </Button>
      {made ? <span className="k-hint">Write it down somewhere safe.</span> : null}
    </div>
  );
}

/**
 * A phone that can't reach its computer: the computer's address may have changed. Scanning its
 * code again (Settings → Your devices → Connect a phone) updates the address; the phone stays
 * paired. Without `hint` only the button shows, as the main one: sync stopped, and the line above
 * says why.
 */
function ScanComputerAgain({ hint }: { hint: boolean }) {
  const services = useServices();
  const qc = useQueryClient();
  const [problem, setProblem] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const again = useMutation({
    mutationFn: async () => {
      const read = await services.scanConnectLink();
      if (!read) return;
      const link = parseConnectLink(read);
      if (!link || !("pinned" in link)) {
        setProblem("This is not the code from Connect a phone on your computer.");
        return;
      }
      setProblem(null);
      await services.connectServer(link, "", setProgress);
    },
    onSettled: () => {
      setProgress(null);
      // Everything: the sync after the new address can have brought changes in.
      void qc.invalidateQueries();
    },
  });
  const error = problem ?? (again.error ? errorText(again.error) : null);
  return (
    <div className="stack" style={{ gap: 6 }}>
      {hint ? (
        <p className="k-hint" style={{ margin: 0 }}>
          If this phone doesn't sync at home, scan your computer's QR code again.
        </p>
      ) : null}
      <div className="row">
        <Button
          variant={hint ? "secondary" : "primary"}
          onClick={() => again.mutate()}
          disabled={again.isPending}
        >
          Scan the code again
        </Button>
      </div>
      {again.isPending && progress ? (
        <p className="k-hint row" role="status" style={{ margin: 0, gap: 8 }}>
          <Spinner label="Connecting" />
          {progress}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
    </div>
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

/**
 * Connect with a pairing code: the QR code on the server's page (scanned on a phone), the link
 * under it, its address with a pairing code, or its address with the server's username and
 * password. This device gets its own sync token; the passphrase then starts or joins the data
 * (Set up, below).
 */
function ConnectServer({
  status,
  bare = false,
  onUseToken,
}: {
  status: SyncStatus;
  bare?: boolean;
  /** On a phone: Connect manually also offers a sync token made on the server. */
  onUseToken?: () => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [code, setCode] = useState("");
  const [withPassword, setWithPassword] = useState(false);
  const [user, setUser] = useState("");
  const [password, setPassword] = useState("");
  const [problem, setProblem] = useState<string | null>(null);
  const [progress, setProgress] = useState<string | null>(null);
  const [name, setName] = useState(status.deviceName);
  const connect = useMutation({
    mutationFn: (link: ServerAccess) => services.connectServer(link, name, setProgress),
    // Everything: the account's profile and words can have come in.
    onSuccess: () => qc.invalidateQueries(),
    onSettled: () => setProgress(null),
  });
  const start = (link: ServerAccess) => {
    setProblem(null);
    connect.mutate(link);
  };
  const scan = useMutation({
    mutationFn: () => services.scanConnectLink(),
    onSuccess: (read) => {
      if (!read) return;
      const link = parseConnectLink(read);
      if (link) start(link);
      else
        setProblem(
          "This QR code is from somewhere else. Scan the Vuurtoren code on your computer or on your server's page.",
        );
    },
  });
  const fromLink = parseConnectLink(text);
  const server = fromLink ? null : serverAddress(text);
  const typedCode = pairingCode(code);
  const link: ServerAccess | null =
    fromLink ??
    (server && withPassword && user.trim() && password
      ? { server, user: user.trim(), password }
      : server && !withPassword && typedCode
        ? { server, code: typedCode }
        : null);
  const busy = connect.isPending || scan.isPending;
  const error = problem ?? (connect.error ? errorText(connect.error) : null);
  const manual = (
    <>
      <Input
        label="Link or server address"
        placeholder="https://vuurtoren.app/connect#… or https://vuurtoren.example.org"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoComplete="off"
      />
      {fromLink ? null : (
        <div className="practice-options connect-with" role="radiogroup" aria-label="Connect with">
          <button
            type="button"
            role="radio"
            aria-checked={!withPassword}
            className="practice-option"
            aria-pressed={!withPassword}
            onClick={() => setWithPassword(false)}
          >
            A pairing code
          </button>
          <button
            type="button"
            role="radio"
            aria-checked={withPassword}
            className="practice-option"
            aria-pressed={withPassword}
            onClick={() => setWithPassword(true)}
          >
            Username and password
          </button>
        </div>
      )}
      {fromLink ? null : withPassword ? (
        <>
          <Input
            label="Username"
            value={user}
            onChange={(e) => setUser(e.target.value)}
            autoComplete="username"
          />
          <Input
            label="Password"
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            hint="Type the username and password of your server."
          />
        </>
      ) : (
        <Input
          label="Pairing code"
          placeholder="ABCDE-FGHJK"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          autoComplete="off"
          hint="Type the pairing code shown with the QR code. It works once, for 10 minutes."
        />
      )}
      <div className="row">
        <Button type="submit" disabled={!link || busy}>
          {connect.isPending ? <Spinner label="Connecting" /> : null}
          Connect
        </Button>
      </div>
    </>
  );
  return (
    <form
      className="stack"
      {...(bare
        ? { "aria-label": "Connect with a pairing code" }
        : { "aria-labelledby": "connect-h" })}
      onSubmit={(e) => {
        e.preventDefault();
        if (link && !busy) start(link);
      }}
    >
      {bare ? null : (
        <h3 className="settings-h3" id="connect-h">
          Connect with a pairing code
        </h3>
      )}
      <Input
        label="This device's name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        hint="Your other devices show this name."
      />
      <p className="k-hint" style={{ margin: 0 }}>
        {status.scan
          ? "Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)."
          : "Open your server's address in a browser, press Show the QR code and Copy the link, then paste it under Link or server address."}
      </p>
      {scan.isPending ? (
        <ScanOverlay onCancel={() => void services.cancelScan().catch(() => undefined)} />
      ) : null}
      {status.scan ? (
        <div className="row">
          <Button type="button" variant="primary" onClick={() => scan.mutate()} disabled={busy}>
            {scan.isPending ? <Spinner label="Scanning" /> : null}
            Scan the code
          </Button>
        </div>
      ) : null}
      {status.scan ? (
        <details className="sync-manual">
          <summary>Connect manually</summary>
          <div className="stack">
            <h4 className="settings-h4">Enter pairing code</h4>
            {manual}
            {onUseToken ? (
              <>
                <h4 className="settings-h4">Use an existing sync token</h4>
                <p className="k-hint" style={{ margin: 0 }}>
                  Use this only if you already have a sync token for this device.
                </p>
                <div className="row">
                  <Button type="button" onClick={onUseToken}>
                    Use a sync token…
                  </Button>
                </div>
              </>
            ) : null}
          </div>
        </details>
      ) : (
        manual
      )}
      {connect.isPending ? (
        <p className="k-hint row" role="status" style={{ margin: 0, gap: 8 }}>
          <Spinner label="Connecting" />
          {progress ?? "Connecting…"}
        </p>
      ) : null}
      {error ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {error}
        </p>
      ) : null}
    </form>
  );
}

/** The place's host for the confirm ("vuurtoren.example"), or its address as typed. */
function placeHost(p: SyncPlace): string {
  if (!("url" in p)) return "this folder";
  try {
    return new URL(p.url).host;
  } catch {
    return p.url;
  }
}
