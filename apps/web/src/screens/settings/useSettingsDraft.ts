import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useServices } from "../../services/context.js";
import type { Settings } from "../../services/types.js";
import { useTheme } from "../../theme.js";
import { useAutosave } from "./useAutosave.js";

/** The app settings (addresses, reading) as an autosaved draft. */
export function useSettingsDraft() {
  const services = useServices();
  const qc = useQueryClient();
  const [theme] = useTheme();
  const saved = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  // Only what was changed here: the rest follows the saved settings, which a sync or the
  // carry-over from 0.4.x can write while this is open.
  const [draft, setDraft] = useState<Partial<Settings> | null>(null);
  const form = saved.data ? { ...saved.data, ...draft } : null;
  const save = useAutosave(draft, async (changed) => {
    await services.saveSettings({ ...changed, theme });
    await qc.invalidateQueries({ queryKey: ["settings"] });
    // A changed address may connect (or disconnect) Anki.
    void qc.invalidateQueries({ queryKey: ["anki-status"] });
    // ... and the language server status asks the server the calls now use.
    void qc.invalidateQueries({ queryKey: ["server-status"] });
  });
  const set = (patch: Partial<Settings>) => setDraft((d) => ({ ...d, ...patch }));
  return { form, set, save };
}
