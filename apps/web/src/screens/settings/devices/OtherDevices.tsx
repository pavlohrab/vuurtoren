/** The devices that sync with this one, with when each synced. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Button } from "@app/ui";
import { relativeTime } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import type { SyncStatus } from "../../../services/syncTypes.js";

export function OtherDevices({ status }: { status: SyncStatus }) {
  const services = useServices();
  const qc = useQueryClient();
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
  return (
    <>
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
    </>
  );
}
