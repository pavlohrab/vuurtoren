/**
 * Words in Vuurtoren: at the start of the app, go on with a move from Anki that stopped, and with
 * words that waited for the language server (spec S65). Quiet: Settings has the same step by hand.
 * It speaks up once, when a file was saved before words were joined.
 */
import { useToast } from "@app/ui";
import type { QueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { plural } from "../format.js";
import type { AppServices } from "../services/types.js";

/** The language server of the desktop app takes a moment to start. */
const AGAIN_MS = 60_000;

export function useFinishWords(
  services: Pick<AppServices, "finishWords">,
  qc: QueryClient,
  enabled: boolean,
): void {
  const toast = useToast();
  useEffect(() => {
    if (!enabled) return;
    let timer: number | undefined;
    let gone = false;
    const run = async (first: boolean) => {
      try {
        const r = await services.finishWords();
        // Also after the cleanup: it is returned only once.
        if (r.backup)
          toast(
            `Vuurtoren joined ${plural(r.backup.words, "word")} that you had twice. Your cards from before are saved in Downloads as ${r.backup.file}.`,
          );
        if (r.done || r.merged) await qc.invalidateQueries();
        if (r.waiting && first && !gone) timer = window.setTimeout(() => void run(false), AGAIN_MS);
      } catch (e) {
        console.warn("The words from Anki are not all in yet:", e);
      }
    };
    void run(true);
    return () => {
      gone = true;
      window.clearTimeout(timer);
    };
  }, [services, qc, enabled, toast]);
}
