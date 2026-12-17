import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useToast } from "@app/ui";
import { textImports } from "../services/textImports.js";
import type { AppServices } from "../services/types.js";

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
      (input, onProgress) => services.importText(input, onProgress),
      () => {
        void refreshTexts(qc);
        toast("Text added", "It is in Your texts on Read.");
      },
    );
  }, [services, qc, toast]);
}
