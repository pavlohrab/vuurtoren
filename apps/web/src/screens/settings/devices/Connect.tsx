/**
 * Connect with a pairing code: the code (scanned, pasted as a link, or typed) is traded for this
 * device's own sync token.
 */
import { ChevronRight } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Button, Input, Skeleton, Spinner } from "@app/ui";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { usePhoneWindow } from "../../../shell/revealAboveSheet.js";
import {
  type ServerAccess,
  pairingCode,
  parseConnectLink,
  serverAddress,
} from "../../../sync/connect.js";
import { ScanOverlay } from "../ScanOverlay.js";
import { RecoveryKey, readPending, writePending } from "./Secrets.js";
import { SetUp } from "./SetUp.js";

// Anyone can compose a pairing URL. Confirm the destination before contacting it.
// A phone already paired with a computer can rescan that computer's code when its Wi-Fi address
// changes. Another computer's code waits for Stop syncing, like a server's.
export function usePairingInvitation(status: SyncStatus | undefined, onboarding = false) {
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
export function NotSyncing({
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
 * A phone that can't reach its computer: the computer's address may have changed. Scanning its
 * code again (Settings → Your devices → Connect a phone) updates the address; the phone stays
 * paired. Without `hint` only the button shows, as the main one: sync stopped, and the line above
 * says why.
 */
export function ScanComputerAgain({ hint }: { hint: boolean }) {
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
