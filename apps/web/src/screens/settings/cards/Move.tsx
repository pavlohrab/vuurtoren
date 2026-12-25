import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useRef, useState } from "react";
import { Button, Checkbox, Spinner, useToast } from "@app/ui";
import { plural } from "../../../format.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { AnkiFields } from "./AnkiAdvanced.js";
import { PartRow } from "./DeckFiles.js";
import { AFFECTED } from "./imported.js";

/** Move to Anki, once: the words go to Anki and the profile switches to Keep using Anki. */
export function MoveToAnki() {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const row = useRef<HTMLDetailsElement>(null);
  const [history, setHistory] = useState(false);
  const [progress, setProgress] = useState<string | null>(null);
  const move = useMutation({
    mutationFn: async () => {
      const r = await services.moveToAnki(history, setProgress);
      setProgress("Reading your words from Anki");
      await services.syncAnki(setProgress).catch(() => undefined);
      return r;
    },
    onSuccess: async (r) => {
      const parts = [`${plural(r.added, "word")} added`];
      if (r.existing) parts.push(`${plural(r.existing, "note")} Anki already had`);
      if (r.scheduled) parts.push(`${plural(r.scheduled, "card")} given their due date`);
      if (r.reviews) parts.push(`${plural(r.reviews, "past review")} copied`);
      if (r.skipped) parts.push(`${plural(r.skipped, "note")} left out because they have no word`);
      if (r.mediaLeft)
        parts.push(
          `${plural(r.mediaLeft, "picture or sound", "pictures or sounds")} could not be sent to Anki`,
        );
      // This part of Settings is replaced by the connected one: the result goes to a toast.
      toast("Your reviews now happen in Anki", `${parts.join(", ")}.`);
      for (const k of AFFECTED) await qc.invalidateQueries({ queryKey: [k] });
    },
  });
  // A move that worked is said by the toast.
  const failed = move.isError ? `The move did not finish. ${errorText(move.error)}` : null;
  return (
    <PartRow
      id="to-anki-h"
      title="Move to Anki"
      line="Review in Anki from now on."
      ref={row}
      result={failed}
    >
      <Checkbox checked={history} onCheckedChange={setHistory}>
        Also copy the review history and exact intervals (experimental)
        <span className="k-hint" style={{ display: "block" }}>
          Every answer is copied with its real time. Afterwards, open the deck options in Anki and
          save them, so that Anki uses your answers.
        </span>
      </Checkbox>
      <p style={{ margin: 0 }}>
        Your words become notes in the same decks, due on the same day as here. Keep Anki open while
        it runs.
      </p>
      <div className="row">
        <Button variant="primary" busy={move.isPending} onClick={() => move.mutate()}>
          {move.isPending ? <Spinner label="Moving" /> : null}
          Move to Anki
        </Button>
        <Button
          variant="ghost"
          disabled={move.isPending}
          onClick={() => {
            if (row.current) row.current.open = false;
          }}
        >
          Cancel
        </Button>
      </div>
      {move.isPending && progress ? (
        <p className="k-hint" role="status" style={{ margin: 0 }}>
          {progress}
        </p>
      ) : null}
      {move.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {failed}
        </p>
      ) : null}
      {move.isError ? <AnkiFields /> : null}
    </PartRow>
  );
}
