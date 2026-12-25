/** Says once, the first time the lighthouse has weathered, what happened to it. */
import { useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { Dialog, Sheet } from "@app/ui";
import { useServices } from "../../services/context.js";
import type { Weather } from "../../services/todayTypes.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { WEATHER_NOTE } from "../../todayText.js";
import { Lighthouse } from "./Lighthouse.js";

const TEXT_ID = "wx-note-text";

export function WeatherNote({ weather }: { weather: Weather | null }) {
  const services = useServices();
  const qc = useQueryClient();
  const computer = useIsComputer(false);
  const [closed, setClosed] = useState(false);
  const open = !closed && !!weather?.note && !weather.lit;
  const close = () => {
    if (!open) return;
    setClosed(true);
    qc.setQueryData<Weather | null>(["weather"], (w) => w && { ...w, note: false });
    // Not written down, it shows once more on a later visit.
    void services.weatherNoteSeen().catch(() => undefined);
  };
  const onOpenChange = (to: boolean) => {
    if (!to) close();
  };
  const ok = (className: string) => (
    <button type="button" className={`k-btn k-btn--primary k-btn--lg ${className}`} onClick={close}>
      OK
    </button>
  );
  if (computer)
    return (
      <Dialog open={open} onOpenChange={onOpenChange} title={WEATHER_NOTE} look="0.5">
        <div className="wx-note wx-note--dialog">
          <Lighthouse weather={weather} lit={false} />
          {ok("")}
        </div>
      </Dialog>
    );
  return (
    <Sheet kind="menu" open={open} onOpenChange={onOpenChange} labelledBy={TEXT_ID}>
      <div className="wx-note" data-look="0.5">
        <Lighthouse weather={weather} lit={false} />
        <p id={TEXT_ID}>{WEATHER_NOTE}</p>
        {ok("k-btn--block")}
      </div>
    </Sheet>
  );
}
