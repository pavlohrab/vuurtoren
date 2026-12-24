/**
 * Connect with a pairing code: the code (scanned, pasted as a link, or typed) is traded for this
 * device's own sync token.
 */
import { ChevronRight } from "lucide-react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { type ComponentProps, useEffect, useId, useState } from "react";
import { Button, Input, RowLink, SectionHead, Skeleton, Spinner } from "@app/ui";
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
import { Segment } from "../Segment.js";
import "./devices.css";
import { RecoveryKey, useRecoveryKey } from "./Secrets.js";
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
 * Settings. First a row for each way in, which opens its form (`way`), then the passphrase to join
 * the synced data; once sync is on, one line says so. `onState` tells the welcome how far it got.
 */
export function ConnectYourServer({
  way,
  onWay,
  onState,
}: {
  way: "computer" | "server" | undefined;
  onWay: (way: "computer" | "server") => void;
  onState?: (state: "none" | "paired" | "on") => void;
}) {
  const services = useServices();
  const status = useQuery({ queryKey: ["sync", "status"], queryFn: () => services.syncStatus() });
  const { recovery, setRecovery } = useRecoveryKey();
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
      ) : host || way === "computer" ? (
        <NotSyncing status={status.data} onRecovery={setRecovery} bare />
      ) : way ? (
        <ConnectServer status={status.data} bare own />
      ) : (
        <ul className="k-list">
          <li>
            <RowLink
              label="Connect your computer"
              line="With a pairing code from your computer."
              go="angle"
              onOpen={() => onWay("computer")}
            />
          </li>
          <li>
            <RowLink
              label="Use your own server"
              line="With a username and password."
              go="angle"
              onOpen={() => onWay("server")}
            />
          </li>
        </ul>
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
  inPage = false,
  active = true,
  places,
}: {
  status: SyncStatus;
  onRecovery: (key: string) => void;
  bare?: boolean;
  /** On the page Connect with a pairing code, whose head says where the code is. */
  inPage?: boolean;
  /** False while that page is out of sight. */
  active?: boolean;
  /** In Settings: the places offered here, where the others stand under Advanced. */
  places?: ComponentProps<typeof SetUp>["places"];
}) {
  const [withToken, setWithToken] = useState(false);
  const small = usePhoneWindow();
  const phone = status.scan;
  // A passphrase does not outlive leaving the page.
  if (withToken && !active) setWithToken(false);
  if (status.paired) {
    return (
      <SetUp places={places} key={status.paired ?? ""} status={status} onRecovery={onRecovery} />
    );
  }
  if (phone && withToken) {
    return (
      <div className="stack settings-stack">
        <SetUp places={places} key="token" status={status} onRecovery={onRecovery} />
        <div className="row">
          <Button variant="ghost" onClick={() => setWithToken(false)}>
            Scan the QR code instead
          </Button>
        </div>
      </div>
    );
  }
  if (phone)
    return (
      <ConnectServer
        status={status}
        bare={bare || inPage}
        inPage={inPage}
        active={active}
        onUseToken={() => setWithToken(true)}
      />
    );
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
      <SetUp places={places} key="" status={status} onRecovery={onRecovery} needsChoice={small} />
      {small ? null : code}
    </>
  );
}

/**
 * A phone that can't reach its computer: the computer's address may have changed. Scanning its
 * code again (Settings → Your devices → Connect a phone) updates the address; the phone stays
 * paired. With `main` it is the next step: sync stopped, and the line above says why.
 */
export function ScanComputerAgain({ main }: { main: boolean }) {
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
      <div className="row">
        <Button
          variant={main ? "primary" : "secondary"}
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
  inPage = false,
  active = true,
  own = false,
  onUseToken,
}: {
  status: SyncStatus;
  bare?: boolean;
  inPage?: boolean;
  active?: boolean;
  /** The first visit's Use your own server: its address first, with a username and password. */
  own?: boolean;
  /** On a phone: Connect manually also offers a sync token made on the server. */
  onUseToken?: () => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const [text, setText] = useState("");
  const [code, setCode] = useState("");
  const [withPassword, setWithPassword] = useState(own);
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
  const id = useId();
  // A try that failed: the focus goes to what it was about.
  const failed = connect.error;
  useEffect(() => {
    if (!failed) return;
    const tried = connect.variables!;
    const field = "password" in tried ? "password" : "code" in tried ? "code" : null;
    const at = field && document.getElementById(`${id}-${field}`);
    (at || document.getElementById(`${id}-link`))?.focus();
  }, [failed, connect.variables, id]);
  // Out of sight: the camera stops and the password goes.
  const scanning = scan.isPending;
  if (!active && password) setPassword("");
  useEffect(() => {
    if (!active && scanning) void services.cancelScan().catch(() => undefined);
  }, [active, scanning, services]);
  const error = problem ?? (connect.error ? errorText(connect.error) : null);
  const manual = (
    <>
      <Input
        id={`${id}-link`}
        label="Link or server address"
        placeholder="https://vuurtoren.app/connect#… or https://vuurtoren.example.org"
        value={text}
        onChange={(e) => setText(e.target.value)}
        autoComplete="off"
      />
      {fromLink ? null : (
        <div className="connect-with">
          <span className="k-sr" id={`${id}-with`}>
            Connect with
          </span>
          <Segment
            aria-labelledby={`${id}-with`}
            options={[
              { value: "code", label: "A pairing code" },
              { value: "password", label: "Username and password" },
            ]}
            value={withPassword ? "password" : "code"}
            onValueChange={(v) => setWithPassword(v === "password")}
          />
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
            id={`${id}-password`}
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
          id={`${id}-code`}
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
      className="dev-connect"
      {...(bare
        ? { "aria-label": own ? "Use your own server" : "Connect with a pairing code" }
        : { "aria-labelledby": "connect-h" })}
      onSubmit={(e) => {
        e.preventDefault();
        if (link && !busy) start(link);
      }}
    >
      {bare ? null : <SectionHead id="connect-h" title="Connect with a pairing code" />}
      <Input
        label="This device's name"
        value={name}
        onChange={(e) => setName(e.target.value)}
        hint="Your other devices show this name."
      />
      {inPage || own ? null : (
        <p className="k-hint" style={{ margin: 0 }}>
          {status.scan
            ? "Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)."
            : "Open your server's address in a browser, press Show the QR code and Copy the link, then paste it under Link or server address."}
        </p>
      )}
      {scan.isPending ? (
        <ScanOverlay onCancel={() => void services.cancelScan().catch(() => undefined)} />
      ) : null}
      {status.scan && !own ? (
        <Button type="button" variant="primary" onClick={() => scan.mutate()} disabled={busy}>
          {scan.isPending ? <Spinner label="Scanning" /> : null}
          Scan the code
        </Button>
      ) : null}
      {status.scan && !own ? (
        <details className="k-disclosure sync-manual">
          <summary>
            <ChevronRight size={16} className="k-disclosure-icon" aria-hidden />
            Connect manually
          </summary>
          <div className="stack">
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
