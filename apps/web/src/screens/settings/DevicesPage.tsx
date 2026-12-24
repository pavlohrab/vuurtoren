/**
 * Settings → Your devices: your data on every device, through a place you choose, encrypted before it
 * leaves the device. The state of sync decides what shows (deviceState.ts).
 */
import { useQuery } from "@tanstack/react-query";
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { NoticeLine, RowLink, SectionHead, Skeleton } from "@app/ui";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { ConnectPhone } from "./ConnectPhone.js";
import { NotSyncing, usePairingInvitation } from "./devices/Connect.js";
import { AwayLine, DeviceState, StopSyncing } from "./devices/DeviceState.js";
import { deviceView } from "./devices/deviceState.js";
import { DevicesAdvanced } from "./devices/DevicesAdvanced.js";
import { OtherDevices } from "./devices/OtherDevices.js";
import { RecoveryKeyPage, SecretsPage, useRecoveryKey } from "./devices/Secrets.js";
import "./devices/devices.css";

/** How often the page looks at its own state: a sync that fails by itself refetches nothing. */
const LOOK_MS = 5_000;

export function DevicesPage() {
  const services = useServices();
  const { data: status } = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    refetchInterval: LOOK_MS,
  });
  const { recovery, setRecovery } = useRecoveryKey();
  const [secrets, setSecrets] = useState(false);
  const page = useRef<HTMLDivElement>(null);
  const invitation = usePairingInvitation(status);
  const view = status ? deviceView(status) : null;
  const connected = view && view.kind !== "new" && view.kind !== "paired" ? view : null;
  const place = status?.place;
  const away = view?.kind === "on" && view.away;
  const own = recovery ? "key" : secrets && place ? "secrets" : null;
  // Back from the passphrase, the focus is where it was opened.
  const before = useRef(own);
  useEffect(() => {
    if (before.current === "secrets" && !own)
      page.current?.querySelector<HTMLElement>(".dev-secrets-row button")?.focus();
    before.current = own;
  }, [own]);
  return (
    <>
      {own === "key" ? (
        <RecoveryKeyPage value={recovery!} onDone={() => setRecovery(null)} />
      ) : own === "secrets" ? (
        <SecretsPage
          account={place!.label}
          waits={
            away ? (
              <AwayLine place={place!} />
            ) : view?.kind === "stopped" ? (
              <NoticeLine>Sync is stopped</NoticeLine>
            ) : null
          }
          onBack={() => setSecrets(false)}
          onRecovery={(key) => {
            setRecovery(key);
            setSecrets(false);
          }}
        />
      ) : null}
      {/* Hidden, not gone: Connect a phone can show a code or a recovery key that is not kept. */}
      <div className="dev-page" hidden={own !== null} ref={page}>
        {invitation.prompt}
        {!status ? <Skeleton style={{ height: 120 }} /> : null}
        {status && connected && !invitation.active ? (
          <>
            <DeviceState status={status} view={connected} />
            <OtherDevices status={status} current={connected.kind === "on" && !away} />
            {connected.kind === "stopped" ? null : (
              <ul className="k-list dev-secrets-row">
                <li>
                  <RowLink
                    label="Passphrase and recovery key"
                    line="Change your passphrase or make a new recovery key."
                    disabled={away}
                    onOpen={() => setSecrets(true)}
                  />
                </li>
              </ul>
            )}
          </>
        ) : null}
        {status && !connected && !invitation.active ? (
          <HeadLine>
            Sync keeps the same words, texts and progress on your phone and your computer.
          </HeadLine>
        ) : null}
        {currentDevice().bridge?.lan ? (
          <section className="dev-part">
            {connected ? <SectionHead id="dev-connect-h" title="Connect another device" /> : null}
            <fieldset className="dev-waits" disabled={away || connected?.kind === "stopped"}>
              <ConnectPhone />
            </fieldset>
          </section>
        ) : null}
        {status && !connected && !invitation.active ? (
          <>
            <NotSyncing status={status} onRecovery={setRecovery} />
            <p className="k-hint">
              Sync is encrypted with your passphrase. The server cannot read it.
            </p>
          </>
        ) : null}
        <DevicesAdvanced />
        {status && connected && connected.kind !== "stopped" && !invitation.active ? (
          <p className="dev-stop">
            <StopSyncing status={status} view={connected} look="link" />
          </p>
        ) : null}
      </div>
    </>
  );
}

/** A line in the page's own head, which Settings draws for every page. */
function HeadLine({ children }: { children: string }) {
  const at = useRef<HTMLSpanElement>(null);
  const [head, setHead] = useState<Element | null>(null);
  useLayoutEffect(() => {
    setHead(at.current?.closest(".settings-panel")?.querySelector(":scope > .k-pagehead") ?? null);
  }, []);
  return head ? (
    createPortal(<p className="k-pagehead-line">{children}</p>, head)
  ) : (
    <span ref={at} hidden />
  );
}
