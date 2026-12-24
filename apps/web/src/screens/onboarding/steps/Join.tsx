/**
 * The way in for a second device: the pairing code of the server or the computer, then the
 * passphrase, as in Settings → Your devices. The questions that the other device has answered are
 * not asked again.
 */
import { PageHead, Skeleton } from "@app/ui";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { useServices } from "../../../services/context.js";
import { NotSyncing, usePairingInvitation } from "../../settings/devices/Connect.js";
import { RecoveryKey, useRecoveryKey } from "../../settings/devices/Secrets.js";
import { ChangeServer, JoinSynced } from "../../settings/devices/SetUp.js";
import type { StepProps } from "../unfinished.js";

export function Join({
  next,
  back,
  joined,
}: StepProps & {
  /** This device syncs now: by the passphrase, or at once with a computer's code. */
  joined: boolean;
}) {
  const services = useServices();
  const { data: status } = useQuery({
    queryKey: ["sync", "status"],
    queryFn: () => services.syncStatus(),
  });
  const { recovery, setRecovery } = useRecoveryKey();
  const invitation = usePairingInvitation(status, true);
  const leaves = joined && !recovery;
  const left = useRef(false);
  useEffect(() => {
    if (!leaves || left.current) return;
    left.current = true;
    next();
  }, [leaves, next]);
  if (!status || leaves) return <Skeleton style={{ height: 120 }} />;
  if (recovery) return <RecoveryKey value={recovery} onDone={() => setRecovery(null)} />;
  if (status.paired && !invitation.active)
    return (
      <>
        <PageHead
          key="join"
          title="Join your synced data"
          line="Enter the passphrase you chose on your other device."
        />
        <div className="dev-connect">
          <JoinSynced onDone={() => undefined} onBack={back} page={{ active: true }} />
          <ChangeServer host={new URL(status.paired).host} />
        </div>
      </>
    );
  return (
    <>
      <PageHead
        key="pair"
        title="Connect with a pairing code"
        line={
          status.scan
            ? "Scan the QR code on your computer (Settings → Your devices → Connect a phone) or on your server's page (open its address in a browser)."
            : "Open your server's address in a browser, press Show the QR code and Copy the link, then paste it under Link or server address."
        }
      />
      {invitation.prompt}
      {invitation.active ? null : (
        <NotSyncing status={status} onRecovery={setRecovery} bare inPage />
      )}
    </>
  );
}
