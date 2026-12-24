/**
 * Settings → Cards and new words: the most minutes a day that Today plans (spec S12, 4.6), and what
 * that means in months. Only for words in Vuurtoren (spec S64). The old new words a day is never
 * written: a 0.4.x device on the same sync still reads it.
 */
import { type Minutes, MINUTES, wordsHere } from "@app/core";
import { StepSlider } from "@app/ui";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { minutesStart, minutesText } from "../../minutesText.js";
import { useServices } from "../../services/context.js";
import { startStop } from "../../services/startStop.js";
import { minutesOf } from "../../services/todayInput.js";
import { SavedNote } from "./SavedNote.js";
import { useAutosave } from "./useAutosave.js";

const inMinutes = (m: number) => `${m} minutes`;

export function MinutesPerDay() {
  const services = useServices();
  const qc = useQueryClient();
  const name = useId();
  const settings = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const profile = useQuery({
    queryKey: ["languageProfile"],
    queryFn: () => services.languageProfile(),
  });
  // Only while a change waits or is being saved: the rest follows the saved settings.
  const [draft, setDraft] = useState<Minutes | null>(null);
  const save = useAutosave(draft, async (minutesPerDay) => {
    await services.saveSettings({ minutesPerDay });
    await Promise.all(
      ["settings", "today", "review"].map((k) => qc.invalidateQueries({ queryKey: [k] })),
    );
    setDraft((d) => (d === minutesPerDay ? null : d));
  });
  if (!settings.data || profile.data === undefined || !wordsHere(profile.data)) return null;
  const minutes = draft ?? minutesOf(settings.data);
  const start = minutesStart(startStop(profile.data ?? {}));
  return (
    <section className="mins" aria-labelledby={name} data-setting="minutesPerDay">
      <div className="settings-h3 mins-head">
        <h3 id={name}>Minutes a day, at most</h3>
        <span className="mins-value">{inMinutes(minutes)}</span>
      </div>
      <StepSlider
        aria-labelledby={name}
        steps={MINUTES}
        value={minutes}
        onValueChange={(v) => setDraft(MINUTES.find((m) => m === v) ?? null)}
        valueText={inMinutes}
      />
      <div className="k-hint mins-line">
        <p aria-live="polite">{minutesText(start, minutes)}</p>
        {/* Every step's line, unseen: the tallest holds the room, so nothing below moves. */}
        {MINUTES.map((m) => (
          <span key={m} data-room={minutesText(start, m)} aria-hidden="true" />
        ))}
      </div>
      {save.status === "error" ? <SavedNote status={save.status} error={save.error} /> : null}
    </section>
  );
}
