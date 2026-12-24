/**
 * Settings → Your devices: your data on every device, through a place you choose, encrypted before it
 * leaves the device. The state of sync decides what shows (deviceState.ts).
 */
import { useQuery } from "@tanstack/react-query";
import { useRouter } from "@tanstack/react-router";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { NoticeLine, RowLink, SectionHead, Skeleton } from "@app/ui";
import { currentDevice } from "../../platform/index.js";
import { useServices } from "../../services/context.js";
import { previousHref } from "../../shell/viewTransition.js";
import { ConnectPhone } from "./ConnectPhone.js";
import { NotSyncing, usePairingInvitation } from "./devices/Connect.js";
import { AwayLine, DeviceState, StopSyncing } from "./devices/DeviceState.js";
import { deviceView } from "./devices/deviceState.js";
import { DevicesAdvanced } from "./devices/DevicesAdvanced.js";
import { OtherDevices } from "./devices/OtherDevices.js";
import { OwnPage, RecoveryKeyPage, SecretsPage, useRecoveryKey } from "./devices/Secrets.js";
import "./devices/devices.css";

/** How often the page looks at its own state: a sync that fails by itself refetches nothing. */
const LOOK_MS = 5_000;

export function DevicesPage({
  sub,
  head,
}: {
  /** The page inside Your devices that the address names: `pair` or `secrets`. */
  sub: string | undefined;
  head: (line?: string) => ReactNode;
}) {
  const router = useRouter();
  const open = (name: string) =>
    void router.navigate({ to: "/settings", search: { section: "devices", page: name } as never });
  /** One step back: the entry before, or Your devices when the app opened on this page. */
  const back = () => {
    if (previousHref(router.history)) router.history.back();
    else
      void router.navigate({
        to: "/settings",
        search: { section: "devices" } as never,
        replace: true,
      });
  };
  const services = useServices();
  const { data: status } = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
    refetchInterval: LOOK_MS,
  });
  const { recovery, setRecovery } = useRecoveryKey();
  const page = useRef<HTMLDivElement>(null);
  const invitation = usePairingInvitation(status);
  const view = status ? deviceView(status) : null;
  const connected = view && view.kind !== "new" && view.kind !== "paired" ? view : null;
  const place = status?.place;
  const away = view?.kind === "on" && view.away;
  // A pairing link from another app asks on Your devices itself.
  const pairs = !!status?.scan && !status.paired && !place && !invitation.prompt;
  const own = recovery
    ? "key"
    : sub === "secrets" && place
      ? "secrets"
      : sub === "pair" && pairs
        ? "pair"
        : null;
  // Kept once opened, hidden: what was typed stays, and a try that runs is not started twice.
  const [visited, setVisited] = useState(false);
  if (own === "pair" && !visited) setVisited(true);
  if (visited && status && (status.paired || status.place)) setVisited(false);
  // Connected: the next step is on Your devices.
  const done = sub === "pair" && !!status && !!(status.paired || status.place);
  useEffect(() => {
    if (done) back();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  // Back from the passphrase, the focus is where it was opened.
  const before = useRef(own);
  useEffect(() => {
    if ((before.current === "secrets" || before.current === "pair") && !own)
      page.current
        ?.querySelector<HTMLElement>(".dev-secrets-row button, .dev-pair button")
        ?.focus();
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
          onBack={back}
          onRecovery={(key) => {
            setRecovery(key);
            back();
          }}
        />
      ) : null}
      {status && (visited || own === "pair") && pairs ? (
        <OwnPage
          title="Connect with a pairing code"
          line="Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)."
          onBack={back}
          hidden={own !== "pair"}
        >
          <NotSyncing status={status} onRecovery={setRecovery} inPage active={own === "pair"} />
        </OwnPage>
      ) : null}
      {own
        ? null
        : head(
            status && !connected && !invitation.active
              ? "Sync keeps the same words, texts and progress on your phone and your computer."
              : undefined,
          )}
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
                    onOpen={() => open("secrets")}
                  />
                </li>
              </ul>
            )}
          </>
        ) : null}
        {currentDevice().bridge?.lan ? (
          <section className="dev-part">
            {connected ? <SectionHead id="dev-connect-h" title="Connect another device" /> : null}
            <ConnectPhone
              under={!!connected}
              waits={away || connected?.kind === "stopped"}
              onRecovery={setRecovery}
            />
          </section>
        ) : null}
        {status && !connected && !invitation.active ? (
          <>
            {pairs ? (
              <ul className="k-list dev-pair">
                <li>
                  <RowLink
                    label="Connect with a pairing code"
                    line="Scan the QR code on your computer or on your server's page."
                    onOpen={() => open("pair")}
                  />
                </li>
              </ul>
            ) : (
              <NotSyncing status={status} onRecovery={setRecovery} />
            )}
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
