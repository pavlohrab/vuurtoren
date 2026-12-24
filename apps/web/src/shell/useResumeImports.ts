import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useToast } from "@app/ui";
import { currentDevice } from "../platform/index.js";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";
import { dropDraft } from "../screens/import/draft.js";
import { SAVED_SCANS_KEY } from "../screens/import/SavedScans.js";

/**
 * Load Your texts again with a new text in it. A first load still running started before the
 * text was saved, and invalidating alone would hand back its result, so it is cancelled first.
 */
export async function refreshTexts(qc: QueryClient): Promise<void> {
  await qc.cancelQueries({ queryKey: ["texts"] });
  await qc.invalidateQueries({ queryKey: ["texts"] });
}

/** After a reload, the texts that were being prepared go on (textImports.resume). */
export function useResumeImports(services: AppServices, qc: QueryClient): void {
  const toast = useToast();
  useEffect(() => {
    textImports.resume(
      (input, { onProgress, ...opts }) => services.importText(input, onProgress, opts),
      (_textId, added) => {
        dropDraft(added);
        void refreshTexts(qc);
        toast("Text added", "It is in Library.");
      },
      // A failed import may still have changed Your texts.
      () => void refreshTexts(qc),
      // A scan added before Android closed the app: its photos leave the phone.
      (scanId) =>
        void currentDevice()
          .pageScanner?.discard(scanId)
          .catch((e: unknown) => console.warn("Could not delete the scanned pages:", e))
          .then(() => qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY })),
    );
  }, [services, qc, toast]);
}
