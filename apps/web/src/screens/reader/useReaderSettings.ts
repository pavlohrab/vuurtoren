import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useToast } from "@app/ui";
import { useServices } from "../../services/context.js";
import { errorText } from "../../services/errors.js";
import { useDebounced } from "../../useDebounced.js";

/** The settings the reader reads and changes. */
export function useReaderSettings({
  textId,
  resetSegmentState,
  setEpoch,
}: {
  textId: string;
  /** Both for a new budget of new words: the segment starts again. */
  resetSegmentState: () => void;
  setEpoch: (next: (n: number) => number) => void;
}) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  // Reader settings: the help dial (which words get a translation) and the new-word budget.
  const settingsQ = useQuery({ queryKey: ["settings"], queryFn: () => services.getSettings() });
  const [helpDraft, setHelpDraft] = useState<number | null>(null);
  const help = helpDraft ?? settingsQ.data?.help ?? 0.25;
  // The English is asked for where the slider rests, not at each step on the way: each new set
  // of words is a request to the language server, seconds each.
  const glossHelp = useDebounced(help, 300);
  const saveSettings = useMutation({
    mutationFn: (patch: Parameters<typeof services.saveSettings>[0]) =>
      services.saveSettings(patch),
    onSuccess: async (_r, patch) => {
      await qc.invalidateQueries({ queryKey: ["settings"] });
      if ("newWords" in patch) {
        // A new budget re-plans the text: refetch, then start the segment again from the
        // fresh plan (the old answers were keyed to the old blanks).
        await qc.invalidateQueries({ queryKey: ["reading", textId] });
        void qc.invalidateQueries({ queryKey: ["texts"], refetchType: "none" });
        resetSegmentState();
        setEpoch((n) => n + 1);
      }
    },
    onError: (e) => toast("Could not save the reading setting", errorText(e)),
    onSettled: () => setHelpDraft(null),
  });
  return { settingsQ, help, setHelpDraft, glossHelp, saveSettings };
}
