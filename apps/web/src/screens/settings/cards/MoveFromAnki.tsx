/** Cards and new words, with words in Anki: move them to Vuurtoren, or start here without Anki. */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { defaultProfile } from "@app/core";
import { Button, Spinner, useToast } from "@app/ui";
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
      <h3 className="settings-h3" id="cards-h">
        Reviews
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        Move your decks into Vuurtoren once, with every card and its past reviews. Anki itself is
        not changed.
      </p>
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
          {move.isPending && progress ? (
            <p className="k-hint" role="status" style={{ margin: 0 }}>
              {progress}
            </p>
          ) : null}
        </div>
      ) : (
        <div className="row">
          <Button onClick={() => setConfirm(true)}>Move from Anki to Vuurtoren</Button>
          <Button variant="ghost" disabled={fresh.isPending} onClick={() => fresh.mutate()}>
            I don&apos;t use Anki: keep my cards in Vuurtoren
          </Button>
        </div>
      )}
      {move.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          The move did not finish. {errorText(move.error)}
        </p>
      ) : null}
    </section>
  );
}
