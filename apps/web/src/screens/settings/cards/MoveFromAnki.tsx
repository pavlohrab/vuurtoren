/** Cards and new words, with words in Anki: move them to Vuurtoren, or start here without Anki. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { defaultProfile } from "@app/core";
import { Button, SectionHead, Spinner, useToast } from "@app/ui";
import { ArrowRight } from "lucide-react";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { AFFECTED, summaryText } from "./imported.js";

export function MoveFromAnki() {
  const services = useServices();
  const qc = useQueryClient();
  const [progress, setProgress] = useState<string | null>(null);
  const [confirm, setConfirm] = useState(false);
  const toast = useToast();
  // Without Anki: Vuurtoren holds the cards from now on; nothing is imported.
  const fresh = useMutation({
    mutationFn: async () => {
      const current = await services.languageProfile();
      const lang = current?.lang ?? (await services.getSettings()).lang;
      const base = current ?? defaultProfile(lang, [], "native");
      await services.saveLanguageProfile({ ...base, mode: "native" });
    },
    onSuccess: async () => {
      toast("Vuurtoren keeps your cards now", "Review is in the sidebar.");
      for (const k of [...AFFECTED, "languageProfile", "review"])
        await qc.invalidateQueries({ queryKey: [k] });
    },
    onError: (e) => toast("Could not switch", errorText(e)),
  });
  const move = useMutation({
    mutationFn: () => services.moveFromAnki(setProgress),
    onSuccess: async (summary) => {
      // This part of Settings is replaced by the native one: the result goes to a toast.
      toast("Your reviews now happen in Vuurtoren", summaryText(summary));
      for (const k of AFFECTED) await qc.invalidateQueries({ queryKey: [k] });
    },
  });
  return (
    <section className="stack" aria-labelledby="cards-h">
      <SectionHead id="cards-h" title="Where your cards live" />
      {move.isSuccess ? (
        <p role="status" style={{ margin: 0 }}>
          {summaryText(move.data)} Your reviews now happen in Vuurtoren.
        </p>
      ) : confirm ? (
        <div className="stack" style={{ gap: 8 }}>
          <p style={{ margin: 0 }}>
            Import the decks Vuurtoren reads from Anki and review in Vuurtoren from now on? Keep
            Anki open while it runs.
          </p>
          <div className="row">
            <Button variant="primary" disabled={move.isPending} onClick={() => move.mutate()}>
              {move.isPending ? <Spinner label="Importing" /> : null}
              Move to Vuurtoren
            </Button>
            <Button variant="ghost" disabled={move.isPending} onClick={() => setConfirm(false)}>
              Cancel
            </Button>
          </div>
          {move.isPending ? (
            <p role="status" style={{ margin: 0 }}>
              Vuurtoren is saving your cards. This can take a minute.
            </p>
          ) : null}
          {move.isPending && progress ? (
            <p className="k-hint" role="status" style={{ margin: 0 }}>
              {progress}
            </p>
          ) : null}
        </div>
      ) : (
        <>
          <p className="anki-move-say">
            Your words are in Anki. Move them to Vuurtoren to get daily lessons and the words goal.
          </p>
          <div>
            <Button onClick={() => setConfirm(true)}>Move my words</Button>
          </div>
          <p className="k-hint">
            Your decks and their review history are copied once. Anki stays as it is.
          </p>
          <button
            type="button"
            className="k-link k-link--sm anki-check"
            disabled={fresh.isPending}
            onClick={() => fresh.mutate()}
          >
            I don&apos;t use Anki: keep my cards in Vuurtoren <ArrowRight size={14} aria-hidden />
          </button>
        </>
      )}
      {move.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          The move did not finish. {errorText(move.error)}
        </p>
      ) : null}
    </section>
  );
}
