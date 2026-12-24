/** Cards and new words: a deck file out (.apkg) and in (.apkg, .colpkg). */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ChangeEvent, useState } from "react";
import { Button, Select, Spinner, useToast } from "@app/ui";
import { plural } from "../../../format.js";
import { saveFile } from "../../../saveFile.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { AFFECTED, summaryText } from "./imported.js";

/** Export to .apkg: some decks or all of them, with history, for Anki or a backup. */
export function ExportPackage({ decks }: { decks: string[] }) {
  const services = useServices();
  // Only top-level choices: a deck brings its subdecks.
  const tops = [...new Set(decks.map((d) => d.split("::")[0]!))];
  const [deck, setDeck] = useState("");
  const run = useMutation({
    mutationFn: () => services.exportPackage(deck ? [deck] : []),
    onSuccess: (r) => saveFile(r.bytes, r.fileName, "application/octet-stream"),
  });
  return (
    <section className="stack" aria-labelledby="export-deck-h">
      <h3 className="settings-h3" id="export-deck-h">
        Export to a deck file
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        A deck file (.apkg) with your cards and their past reviews. In Anki: File › Import.
      </p>
      <div className="row" style={{ alignItems: "flex-end" }}>
        {tops.length > 1 ? (
          <Select
            label="Decks"
            value={deck || "all"}
            onValueChange={(v) => setDeck(v === "all" ? "" : v)}
            options={[
              { value: "all", label: "All decks" },
              ...tops.map((d) => ({ value: d, label: d })),
            ]}
          />
        ) : null}
        <Button disabled={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <Spinner label="Exporting" /> : null}
          Export to .apkg
        </Button>
      </div>
      {run.isSuccess ? (
        <p role="status" style={{ margin: 0 }}>
          Exported {plural(run.data.summary.notes, "note")},{" "}
          {plural(run.data.summary.cards, "card")} and {plural(run.data.summary.reviews, "review")}{" "}
          to {run.data.fileName}.
        </p>
      ) : null}
      {run.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          The export did not finish. {errorText(run.error)}
        </p>
      ) : null}
    </section>
  );
}

/** `moves`: the words are in Anki, so the import also moves the reviews into Vuurtoren. */
export function ImportPackage({ moves = false }: { moves?: boolean }) {
  const services = useServices();
  const qc = useQueryClient();
  const toast = useToast();
  const [chosen, setChosen] = useState<Set<string>>(new Set());
  const [progress, setProgress] = useState<string | null>(null);
  const open = useMutation({
    mutationFn: (file: File) => services.openPackage(file),
    onSuccess: (r) => setChosen(new Set(r.decks.map((d) => d.name))),
  });
  const run = useMutation({
    mutationFn: () => services.importPackage(open.data!.token, [...chosen], setProgress),
    onSuccess: async (summary) => {
      // This part of Settings is replaced by the native one: the result goes to a toast.
      if (moves) toast("Your reviews now happen in Vuurtoren", summaryText(summary));
      for (const k of AFFECTED) await qc.invalidateQueries({ queryKey: [k] });
    },
  });
  const onFile = (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0];
    run.reset();
    if (f) open.mutate(f);
  };
  return (
    <section className="stack" aria-labelledby="import-deck-h">
      <h3 className="settings-h3" id="import-deck-h">
        Import a deck file
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        An Anki deck (.apkg) or collection (.colpkg), with past reviews. Cards you already have stay
        as they are.
      </p>
      <label className="k-btn k-btn--secondary cards-file">
        Choose a file
        <input type="file" accept=".apkg,.colpkg" onChange={onFile} className="k-sr" />
      </label>
      {open.isPending ? (
        <p role="status" style={{ margin: 0 }}>
          <Spinner label="Opening" /> Opening the file
        </p>
      ) : open.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {errorText(open.error)}
        </p>
      ) : open.data && !run.isSuccess ? (
        <fieldset className="stack cards-decks" style={{ gap: 6 }}>
          <legend className="k-label">Decks to import</legend>
          <label className="row" style={{ gap: 8 }}>
            <input
              type="checkbox"
              checked={chosen.size === open.data.decks.length}
              onChange={(e) =>
                setChosen(new Set(e.target.checked ? open.data!.decks.map((d) => d.name) : []))
              }
            />
            <span>All decks</span>
          </label>
          {open.data.decks.map((d) => (
            <label key={d.name} className="row" style={{ gap: 8 }}>
              <input
                type="checkbox"
                checked={chosen.has(d.name)}
                onChange={(e) =>
                  setChosen((s) => {
                    const n = new Set(s);
                    if (e.target.checked) n.add(d.name);
                    else n.delete(d.name);
                    return n;
                  })
                }
              />
              <span>
                {d.name}{" "}
                <span className="k-hint">
                  {plural(d.cards, "card")}
                  {d.reviews ? ` · ${plural(d.reviews, "review")}` : ""}
                </span>
              </span>
            </label>
          ))}
          {moves ? (
            <p style={{ margin: 0 }}>
              If your words are still in Anki, the import also moves your reviews into Vuurtoren.
            </p>
          ) : null}
          <div className="row">
            <Button
              variant="primary"
              disabled={chosen.size === 0 || run.isPending}
              onClick={() => run.mutate()}
            >
              {run.isPending ? <Spinner label="Importing" /> : null}
              Import {plural(chosen.size, "deck")}
            </Button>
            {run.isPending && progress ? <span className="k-hint">{progress}</span> : null}
          </div>
        </fieldset>
      ) : null}
      {run.isSuccess ? (
        <p role="status" style={{ margin: 0 }}>
          {summaryText(run.data)}
        </p>
      ) : null}
      {run.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          The import did not finish. {errorText(run.error)}
        </p>
      ) : null}
    </section>
  );
}
