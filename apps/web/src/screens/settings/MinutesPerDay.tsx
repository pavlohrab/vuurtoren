/**
 * Settings → Cards and new words: the most minutes a day that Today plans (spec S12, 4.6), and what
 * that means in months. Only for words in Vuurtoren (spec S64). The old new words a day is never
 * written: a 0.4.x device on the same sync still reads it.
 */
import { type Minutes, MINUTES, type RouteState, STOPS, wordsHere } from "@app/core";
import { StepSlider } from "@app/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { type MinutesStart, minutesStart, minutesText } from "../../minutesText.js";
import { useServices } from "../../services/context.js";
import { startStop } from "../../services/startStop.js";
import { minutesOf } from "../../services/todayInput.js";
import { SavedNote } from "./SavedNote.js";
import { useRoute } from "../today/useRoute.js";
import { useAutosave } from "./useAutosave.js";

const inMinutes = (m: number) => `${m} minutes`;

/** The stop whose goals come next: where the learner is, or the one after it once that is reached. */
function workingOn({ place, stops }: RouteState) {
  const at = STOPS.indexOf(place);
  return stops[at]!.reachedAt === null ? place : (STOPS[at + 1] ?? place);
}

export function MinutesPerDay() {
  const services = useServices();
  const qc = useQueryClient();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  const route = useRoute(!!profile.data && wordsHere(profile.data));
  // Only while a change waits or is being saved: the rest follows the saved settings.
  const [draft, setDraft] = useState<Minutes | null>(null);
  const save = useAutosave(draft, async (minutesPerDay) => {
    await services.saveSettings({ minutesPerDay });
    await Promise.all(
      ["settings", "today", "review"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
    setDraft((d) => (d === minutesPerDay ? null : d));
  });
  // While they are being read the slider keeps its room, unseen, so nothing below moves.
  if (!settings.data || profile.data === undefined || route.isLoading)
    return settings.isError || profile.isError ? null : (
      <div style={{ visibility: "hidden" }}>
        <MinutesSlider
          value={MINUTES[1]!}
          start={minutesStart(startStop({}))}
          label="Minutes a day, at most"
          onChange={setDraft}
        />
      </div>
    );
  if (!wordsHere(profile.data)) return null;
  return (
    <div data-setting="minutesPerDay">
      <MinutesSlider
        value={draft ?? minutesOf(settings.data)}
        // Without the route, the level where the learner began.
        start={minutesStart(
          route.data ? workingOn(route.data.state) : startStop(profile.data ?? {}),
        )}
        label="Minutes a day, at most"
        onChange={setDraft}
      />
      {save.status === "error" ? <SavedNote status={save.status} error={save.error} /> : null}
    </div>
  );
}

/** The slider with its sentence, and no saving: the caller keeps the value. */
export function MinutesSlider({
  value,
  start,
  label,
  onChange,
}: {
  value: Minutes;
  start: MinutesStart;
  label: string;
  onChange: (m: Minutes) => void;
}) {
  const name = useId();
  return (
    <section className="mins" aria-labelledby={name}>
      <div className="mins-head">
        <h3 id={name}>{label}</h3>
        <span className="mins-value">{inMinutes(value)}</span>
      </div>
      <StepSlider
        aria-labelledby={name}
        steps={MINUTES}
        value={value}
        onValueChange={(v) => {
          const m = MINUTES.find((x) => x === v);
          if (m) onChange(m);
        }}
        valueText={inMinutes}
      />
      <div className="k-hint mins-line">
        <p aria-live="polite">{minutesText(start, value)}</p>
        {/* Every step's line, unseen: the tallest holds the room, so nothing below moves. */}
        {MINUTES.map((m) => (
          <span key={m} data-room={minutesText(start, m)} aria-hidden="true" />
        ))}
      </div>
    </section>
  );
}
