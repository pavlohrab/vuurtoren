/** Settings → Your devices: a phone beside this computer, and sync. */
import { ConnectPhone } from "./ConnectPhone.js";
import { SyncSettings } from "./SyncSettings.js";

export function DevicesPage() {
  return (
    <>
      <ConnectPhone />
      <SyncSettings />
    </>
  );
}
