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
import { ChangeServer, Connected, JoinSynced, SetUp } from "./devices/SetUp.js";
import "./devices/devices.css";

/** How often the page looks at its own state: a sync that fails by itself refetches nothing. */
const LOOK_MS = 5_000;

/** What stays on the page itself of the places to sync through. */
const HERE = ["paired", "server"] as const;

const JOIN_ROWS = {
  start: {
    label: "Start syncing from this device",
    line: "Start with the data on this device. You choose a passphrase and get a recovery key.",
  },
  join: {
    label: "Join your synced data",
    line: "Get the data you synced before. You need its passphrase or recovery key.",
  },
};

export function DevicesPage({
  sub,
  head,
}: {
  /** The page inside Your devices that the address names: `pair`, `start`, `join` or `secrets`. */
  sub: string | undefined;
  head: (line?: string) => ReactNode;
}) {
  const router = useRouter();
  const open = (name: string, replace = false) =>
    void router.navigate({
      to: "/settings",
      search: { section: "devices", page: name } as never,
      replace,
    });
  /** One step back: the entry before, or Your devices when the app opened on this page. */
  const leaving = useRef<string | null>(null);
  const back = () => {
    // A second press comes before the first has gone back.
    const from = router.history.location.href;
    if (leaving.current === from || !from.includes("page=")) return;
    leaving.current = from;
    if (previousHref(router.history)) router.history.back();
    else
      void router.navigate({
        to: "/settings",
        search: { section: "devices" } as never,
        replace: true,
      });
  };
  useEffect(() => {
    leaving.current = null;
  }, [sub]);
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
  // While there is no sync, a folder and WebDAV stand under Advanced; with a connected server, a
  // second server too.
  const others =
    status && !place
      ? [
          ...(status.paired && !status.scan ? (["server"] as const) : []),
          ...status.places.filter((p) => p !== "server"),
        ]
      : [];
  // Connected with a pairing code, not syncing yet: Start and Join, each on a page.
  const joins = !!status?.paired && !place && !invitation.active;
  const named = sub === "start" || sub === "join" ? sub : null;
  const own = recovery
    ? "key"
    : sub === "secrets" && place
      ? "secrets"
      : sub === "pair" && pairs
        ? "pair"
        : joins
          ? named
          : null;
  // Kept once opened, hidden: what was typed stays, and a try that runs is not started twice.
  const [visited, setVisited] = useState(false);
  if (own === "pair" && !visited) setVisited(true);
  if (visited && status && (status.paired || status.place)) setVisited(false);
  const [seen, setSeen] = useState<("start" | "join")[]>([]);
  if ((own === "start" || own === "join") && !seen.includes(own)) setSeen([...seen, own]);
  if (seen.length && status && (!status.paired || status.place)) setSeen([]);
  // Connected, or no connection to start or join on: the next step is on Your devices.
  const done =
    !!status &&
    ((sub === "pair" && !!(status.paired || status.place)) ||
      (!!named && (!status.paired || !!place)));
  useEffect(() => {
    if (done) back();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [done]);
  // Back from the passphrase, the focus is where it was opened.
  const before = useRef(own);
  useEffect(() => {
    const from = before.current;
    if (from && from !== "key" && !own)
      page.current
        ?.querySelector<HTMLElement>(
          from === "start" || from === "join"
            ? `[data-page="${from}"] button`
            : ".dev-secrets-row button, .dev-pair button",
        )
        ?.focus();
    before.current = own;
  }, [own]);
  // Connected on this page itself, on a computer: the form with the focus is gone.
  const joinsBefore = useRef(true);
  useEffect(() => {
    if (!status) return;
    if (joins && !joinsBefore.current && !own && document.activeElement === document.body)
      page.current?.querySelector<HTMLElement>(".dev-join button")?.focus();
    joinsBefore.current = joins;
  }, [status, joins, own]);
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
          onRecovery={setRecovery}
        />
      ) : null}
      {status && (visited || own === "pair") && pairs ? (
        <OwnPage
          title="Connect with a pairing code"
          line="Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)."
          onBack={back}
          hidden={own !== "pair"}
        >
          <NotSyncing
            status={status}
            onRecovery={setRecovery}
            inPage
            active={own === "pair"}
            places={HERE}
          />
        </OwnPage>
      ) : null}
      {joins
        ? seen.map((name) => (
            <OwnPage
              key={name}
              title={name === "start" ? "Start syncing from this device" : "Join your synced data"}
              line={
                name === "join" ? "Enter the passphrase you chose on your other device." : undefined
              }
              onBack={back}
              hidden={own !== name}
            >
              {name === "start" ? (
                <SetUp
                  status={status}
                  onRecovery={setRecovery}
                  page={{
                    active: own === name,
                    onBack: back,
                    onJoin: () => open("join", true),
                  }}
                />
              ) : (
                <div className="dev-connect">
                  <JoinSynced
                    onDone={() => undefined}
                    onBack={back}
                    page={{ active: own === name }}
                  />
                  <ChangeServer host={new URL(status.paired!).host} />
                </div>
              )}
            </OwnPage>
          ))
        : null}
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
                    go="angle"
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
        {status && !connected && !invitation.active && (!own || own === "key") ? (
          <>
            {joins ? (
              <>
                <Connected host={new URL(status.paired!).host} />
                <ul className="k-list dev-join">
                  {/* The one that fits what the server held stands first. */}
                  {(status.pairedEmpty === false
                    ? (["join", "start"] as const)
                    : (["start", "join"] as const)
                  ).map((name) => (
                    <li key={name} data-page={name}>
                      <RowLink {...JOIN_ROWS[name]} go="angle" onOpen={() => open(name)} />
                    </li>
                  ))}
                </ul>
                {/* A link to another server asks for this first. */}
                {invitation.prompt ? <ChangeServer host={new URL(status.paired!).host} /> : null}
              </>
            ) : pairs ? (
              <ul className="k-list dev-pair">
                <li>
                  <RowLink
                    label="Connect with a pairing code"
                    line="Scan the QR code on your computer or on your server's page."
                    go="angle"
                    onOpen={() => open("pair")}
                  />
                </li>
              </ul>
            ) : (
              <NotSyncing status={status} onRecovery={setRecovery} places={HERE} />
            )}
            <p className="k-hint">
              Sync is encrypted with your passphrase. The server cannot read it.
            </p>
          </>
        ) : null}
        <DevicesAdvanced
          hint={
            others.includes("folder") && others.includes("webdav")
              ? "WebDAV, a folder on this computer"
              : undefined
          }
          other={
            others.length && !invitation.active ? (
              <SetUp
                key="other"
                status={status!}
                onRecovery={setRecovery}
                places={others}
                active={!own}
              />
            ) : null
          }
        />
        {status && connected && connected.kind !== "stopped" && !invitation.active ? (
          <p className="dev-stop">
            <StopSyncing status={status} view={connected} look="link" />
          </p>
        ) : null}
      </div>
    </>
  );
}
