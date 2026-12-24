/** The devices that sync with this one, with when each synced. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef } from "react";
import { Button, SectionHead } from "@app/ui";
import { relativeTime } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import type { SyncStatus } from "../../../services/syncTypes.js";
import { atTime, focusOn } from "./deviceState.js";

export function OtherDevices({
  status,
  current,
}: {
  status: SyncStatus;
  /** Sync works, so what is known of them is of now. Else each has the time it last synced. */
  current: boolean;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const replace = useMutation({
    mutationFn: (id: string) => services.replaceDevice(id),
    onSettled: () => qc.invalidateQueries(),
  });
  // Another device with this one's name: often this same phone before a reinstall.
  const self = status.devices.find((d) => d.self);
  const others = status.devices.filter((d) => !d.self);
  const twins = self
    ? others.filter((d) => d.name.trim().toLowerCase() === self.name.trim().toLowerCase())
    : [];
  // The answered question goes, with its button.
  const asked = useRef(twins.length);
  useEffect(() => {
    if (twins.length < asked.current) focusOn("dev-others-h", "dev-this-h");
    asked.current = twins.length;
  }, [twins.length]);
  if (!others.length) return null;
  return (
    <section className="dev-part" aria-labelledby="dev-others-h">
      <SectionHead id="dev-others-h" title="Your other devices" />
      <ul className="k-list" aria-labelledby="dev-others-h">
        {others.map((d) => (
          <li key={d.id}>
            <div className="k-row">
              <span className="k-row-main">
                <span className="k-row-title" dir="auto">
                  {d.name}
                </span>
                {d.at ? (
                  <span className="k-row-hint">
                    {current ? `Synced ${relativeTime(d.at)}` : `Last synced at ${atTime(d.at)}`}
                  </span>
                ) : null}
              </span>
            </div>
          </li>
        ))}
      </ul>
      {twins.map((d) => (
        <div key={d.id} className="row" style={{ alignItems: "center" }}>
          <span className="k-hint">
            Another device is also called “{d.name}”{d.at ? `, synced ${relativeTime(d.at)}` : ""}.
            Was it this same device?
          </span>
          <Button
            variant="ghost"
            onClick={() => replace.mutate(d.id)}
            busy={replace.isPending}
            disabled={!current}
          >
            Yes, it was this device
          </Button>
        </div>
      ))}
    </section>
  );
}
