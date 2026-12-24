/** Settings → Your devices: a phone beside this computer, sync, and the server that prepares texts. */
import { ConnectPhone } from "./ConnectPhone.js";
import { DevicesAdvanced } from "./devices/DevicesAdvanced.js";
import { SyncSettings } from "./devices/DeviceState.js";

export function DevicesPage() {
  return (
    <>
      <ConnectPhone />
      <SyncSettings />
      <DevicesAdvanced />
    </>
  );
}
