/**
 * "Connect a phone" on a computer: the computer is its phone's sync place on the home Wi-Fi. "Show
 * the QR code" starts listening, starts sync here when there is none (no
 * passphrase: a recovery key, shown once) or serves the computer's own sync folder, and shows a QR code with this computer's address, the
 * certificate's fingerprint and a ten-minute code; the phone that scans it gets the sync key and
 * joins at once. The connected phones are listed with Remove. Plain words, nothing more.
 */
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Button, Dialog, SectionHead, Spinner } from "@app/ui";
import { useEffect, useState } from "react";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { lanLink, typedComputer } from "../../sync/connect.js";
import { PHONE_REFUSED } from "../../shell/PhoneAsking.js";
import { QrCode } from "./QrCode.js";

export function ConnectPhone({
  under = false,
  waits = false,
  onRecovery,
}: {
  /** Under Connect another device, which is the section's head. */
  under?: boolean;
  /** The computer's place is away or sync is stopped: no code can be made. */
  waits?: boolean;
  /** The first code turned sync on: the new recovery key, for the page to show until saved. */
  onRecovery: (key: string) => void;
}) {
  const lan = currentDevice().bridge?.lan;
  const services = useServices();
  const qc = useQueryClient();
  const [shown, setShown] = useState<{
    link: string;
    code: string;
    /** The phones there were when the code appeared: a new one is the phone that scanned it. */
    before: Set<string>;
    /** When the code stops working (ms). */
    until: number;
    /** For a new code: the computer's address, port and certificate. */
    at: { address: string; port: number; fingerprint: string };
    /** The address to type on the phone: a home-network IPv4 only, else none. */
    typed?: string;
  } | null>(null);
  // The code's minutes left, counted down while it shows.
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!shown) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [shown]);
  const [removing, setRemoving] = useState<{ hash: string; name: string } | null>(null);
  const phones = useQuery({
    queryKey: ["lan-phones"],
    queryFn: () => lan!.phones(),
    enabled: !!lan,
    refetchInterval: shown ? 3000 : false,
  });
  const show = useMutation({
    mutationFn: async () => {
      const info = await lan!.start();
      // Starts sync here when there is none (a recovery key, shown once); explains when the
      // computer syncs through another place.
      const made = await services.startForPhones!(info.placeDir, "");
      if (made.recoveryKey) onRecovery(made.recoveryKey);
      // A computer on Syncthing or Dropbox: its phone joins that same folder.
      if (made.folder !== info.placeDir) await lan!.start(made.folder);
      const key = await services.phoneHandover!();
      if (!key) throw new Error("Sync is not open on this computer. Unlock it first.");
      const address = info.addresses[0];
      if (!address) throw new Error("This computer is not on a network. Connect it to your Wi-Fi.");
      const code = await lan!.code({ key });
      // Not waited for: the page's newer-app line asks the database, which can be busy.
      void qc.invalidateQueries({ queryKey: ["sync"] });
      const before = new Set((await lan!.phones()).map((p) => p.hash));
      const at = { address, port: info.port, fingerprint: info.fingerprint };
      const home = info.addresses.find((a) => typedComputer(`https://${a}`));
      return { ...withCode(at, code), before, at, ...(home ? { typed: home } : {}) };
    },
    onSuccess: (s) => {
      setRefused(false);
      setShown(s);
    },
  });
  // A new code when the old one ran out (the computer keeps listening).
  const again = useMutation({
    mutationFn: async () => {
      const key = await services.phoneHandover!();
      if (!key || !shown) throw new Error("Sync is not open on this computer. Unlock it first.");
      return withCode(shown.at, await lan!.code({ key }));
    },
    onSuccess: (fresh) => {
      setRefused(false);
      setShown((s) => (s ? { ...s, ...fresh } : s));
    },
  });
  // Linux with firewalld keeps the phone out unless the port is open (Pavlo's case): ask, and
  // offer to open it.
  const firewall = useQuery({
    queryKey: ["lan-firewall", shown?.at.port],
    queryFn: () => lan!.firewall!(shown!.at.port),
    enabled: !!shown && !!lan?.firewall,
  });
  const allow = useMutation({
    mutationFn: () => lan!.allowFirewall!(shown!.at.port),
    onSuccess: () => firewall.refetch(),
  });
  // "Is this your phone?" shows on any screen (shell/PhoneAsking). After a no the code is used up,
  // so a new one is needed to try again.
  const [refused, setRefused] = useState(false);
  useEffect(() => {
    const no = () => {
      setRefused(true);
      setShown((s) => (s ? { ...s, until: Date.now() } : s));
    };
    window.addEventListener(PHONE_REFUSED, no);
    return () => window.removeEventListener(PHONE_REFUSED, no);
  }, []);
  const remove = useMutation({
    mutationFn: (hash: string) => lan!.remove(hash),
    onSuccess: () => qc.invalidateQueries({ queryKey: ["lan-phones"] }),
  });
  if (!lan || !services.startForPhones || !services.phoneHandover) return null;
  const arrived = shown ? phones.data?.find((p) => !shown.before.has(p.hash)) : undefined;
  // How long the code has been waiting: ufw can't say whether the port is open, so its note
  // shows only when no phone came for a while.
  const waited = shown ? now - (shown.until - CODE_MS) : 0;
  const windows = typeof navigator !== "undefined" && /Windows/.test(navigator.userAgent);

  return (
    <section className="stack connect-phone" aria-labelledby="connect-phone-h" style={{ gap: 10 }}>
      {under ? (
        <h3 className="settings-h4" id="connect-phone-h">
          Connect a phone
        </h3>
      ) : (
        <SectionHead id="connect-phone-h" title="Connect a phone" />
      )}
      {shown && arrived ? (
        <div className="stack" style={{ gap: 8 }} role="status">
          <p style={{ margin: 0 }}>
            ✓ <b>{arrived.name}</b> is connected. It&apos;s bringing your data over now.
          </p>
          <div className="row">
            <Button onClick={() => setShown(null)}>Done</Button>
          </div>
        </div>
      ) : shown ? (
        <div className="stack" style={{ gap: 8 }}>
          <QrCode text={shown.link} label="Code to scan with your phone" />
          <p style={{ margin: 0 }}>
            Scan with your Android camera, Google Lens or Vuurtoren. Keep both devices on the same
            Wi-Fi.
          </p>
          {now < shown.until ? (
            <>
              <p className="k-hint" style={{ margin: 0 }}>
                {shown.typed ? (
                  <>
                    Or type it on your phone (Connect manually):{" "}
                    <b>
                      {shown.typed}
                      {shown.at.port === 47120 ? "" : `:${shown.at.port}`}
                    </b>{" "}
                    and <b>{shown.code}</b>.{" "}
                  </>
                ) : null}
                It works for {left(shown.until - now)} more.
              </p>
              <p className="k-hint row" role="status" style={{ margin: 0, gap: 8 }}>
                <Spinner label="Waiting" />
                Waiting for your phone…
              </p>
            </>
          ) : (
            <div className="row" style={{ alignItems: "center" }}>
              <span className="k-hint">
                {refused
                  ? "That phone was not connected. Press Show a new QR code to try again."
                  : "This code expired."}
              </span>
              <Button onClick={() => again.mutate()} busy={again.isPending} disabled={waits}>
                Show a new QR code
              </Button>
            </div>
          )}
          {windows ? (
            <p className="k-hint" style={{ margin: 0 }}>
              Windows may ask to allow Vuurtoren on private networks. Say yes.
            </p>
          ) : null}
          {(firewall.data?.tool === "firewalld" && firewall.data.open === false) ||
          (firewall.data?.tool === "ufw" && !allow.isSuccess && waited >= UFW_AFTER_MS) ? (
            <div role="note" className="stack firewall-note" style={{ gap: 6 }}>
              <p style={{ margin: 0 }}>
                {firewall.data.tool === "ufw"
                  ? "Phone can't connect? This computer's firewall may be blocking it. Allow Vuurtoren in the firewall?"
                  : "This computer's firewall is blocking your phone. Allow Vuurtoren in the firewall?"}
              </p>
              <div className="row">
                <Button onClick={() => allow.mutate()} busy={allow.isPending}>
                  Allow Vuurtoren
                </Button>
              </div>
              <p className="k-hint" style={{ margin: 0 }}>
                It asks for your password. Or type it yourself:{" "}
                <code style={{ userSelect: "all" }}>{firewall.data.command}</code>
              </p>
              {allow.isError ? (
                <p role="alert" className="error-text" style={{ margin: 0 }}>
                  {errorText(allow.error)}
                </p>
              ) : null}
            </div>
          ) : null}
          {allow.isSuccess && (firewall.data?.open || firewall.data?.tool === "ufw") ? (
            <p className="k-hint" role="status" style={{ margin: 0 }}>
              ✓ The firewall lets your phone in now.
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <p className="k-hint" style={{ margin: 0 }}>
            Your phone gets your words and texts from this computer when both are on the same Wi-Fi.
          </p>
          <div className="row">
            <Button onClick={() => show.mutate()} busy={show.isPending} disabled={waits}>
              Show the QR code
            </Button>
          </div>
        </>
      )}
      {show.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(show.error)}
        </p>
      ) : null}
      {phones.data?.length ? (
        <ul className="k-list">
          {phones.data.map((p) => (
            <li key={p.hash} className="k-row">
              <span className="k-row-main">{p.name}</span>
              <Button variant="ghost" onClick={() => setRemoving(p)}>
                Remove
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      {removing ? (
        <Dialog
          open
          onOpenChange={(open) => (open ? undefined : setRemoving(null))}
          title={`Remove “${removing.name}”?`}
        >
          <div className="row" style={{ gap: 8, justifyContent: "flex-end" }}>
            <Button onClick={() => setRemoving(null)}>Cancel</Button>
            <Button
              variant="primary"
              onClick={() => {
                remove.mutate(removing.hash);
                setRemoving(null);
              }}
            >
              Remove
            </Button>
          </div>
        </Dialog>
      ) : null}
    </section>
  );
}

/** How long a pairing code works (the computer's lan.rs says the same). */
const CODE_MS = 10 * 60_000;
/** ufw: offer to open the port when no phone came within this time. */
const UFW_AFTER_MS = 30_000;

function withCode(at: { address: string; port: number; fingerprint: string }, code: string) {
  return {
    link: lanLink(at.address, at.port, at.fingerprint, code),
    code,
    until: Date.now() + CODE_MS,
  };
}

/** "9:41" for the time left. */
function left(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}
