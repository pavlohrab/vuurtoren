/** Cards and new words: a deck file out (.apkg) and in (.apkg, .colpkg). */
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ChevronRight, FileText } from "lucide-react";
import {
  type ChangeEvent,
  type ReactNode,
  type Ref,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
} from "react";
import { Button, Checkbox, Select, Spinner, useToast } from "@app/ui";
import { plural } from "../../../format.js";
import { saveFile } from "../../../saveFile.js";
import { useServices } from "../../../services/context.js";
import { errorText } from "../../../services/errors.js";
import { AFFECTED, summaryText } from "./imported.js";
import { useStopOnLeave } from "../useStopOnLeave.js";

/** A row of "Where your cards live" that opens in place. What runs in it goes on when it closes. */
export function PartRow({
  id,
  title,
  line,
  children,
  result = null,
  ref,
}: {
  id: string;
  title: string;
  line: string;
  children: ReactNode;
  /** How its action ended, in words. Said from outside the row when that happens while it is closed. */
  result?: string | null;
  ref?: Ref<HTMLDetailsElement>;
}) {
  const row = useRef<HTMLDetailsElement>(null);
  useImperativeHandle(ref, () => row.current!, []);
  const [told, setTold] = useState<string | null>(null);
  const opened = useRef(false);
  // An open row says it itself; only a row that a person closed has no voice.
  useEffect(() => setTold(opened.current && !row.current!.open ? result : null), [result]);
  const part = (
    <details
      className="part-row"
      ref={row}
      onToggle={() => {
        if (!row.current?.open) return;
        opened.current = true;
        setTold(null);
      }}
    >
      <summary className="k-row k-rowlink">
        <div className="k-row-main">
          <h3 className="k-row-title" id={id}>
            {title}
          </h3>
          <span className="k-row-hint">{line}</span>
        </div>
        <ChevronRight size={16} className="k-row-go" aria-hidden />
      </summary>
      <div className="stack part-row-body">{children}</div>
    </details>
  );
  return (
    <div>
      {part}
      <p className="k-sr" role="status">
        {told}
      </p>
    </div>
  );
}

/** Export to .apkg: some decks or all of them, with history, for Anki or a backup. */
export function ExportPackage({ decks }: { decks: string[] }) {
  const services = useServices();
  // Only top-level choices: a deck brings its subdecks.
  const tops = [...new Set(decks.map((d) => d.split("::")[0]!))];
  const [deck, setDeck] = useState("");
  const stop = useStopOnLeave();
  const [progress, setProgress] = useState<string | null>(null);
  const run = useMutation({
    mutationFn: () => services.exportPackage(deck ? [deck] : [], setProgress, stop()),
    onSettled: () => setProgress(null),
    onSuccess: (r) => saveFile(r.bytes, r.fileName, "application/octet-stream"),
  });
  const said = run.data
    ? `Exported ${plural(run.data.summary.notes, "note")}, ${plural(run.data.summary.cards, "card")} and ${plural(run.data.summary.reviews, "review")} to ${run.data.fileName}.`
    : null;
  const failed = run.isError ? `The export did not finish. ${errorText(run.error)}` : null;
  return (
    <PartRow
      result={said ?? failed}
      id="export-deck-h"
      title="Export to a deck file"
      line="Your cards and their past reviews, for Anki."
    >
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
        <Button busy={run.isPending} onClick={() => run.mutate()}>
          {run.isPending ? <Spinner label="Exporting" /> : null}
          Export to .apkg
        </Button>
        {run.isPending && progress ? <span className="k-hint">{progress}</span> : null}
      </div>
      {said ? (
        <p role="status" style={{ margin: 0 }}>
          {said}
        </p>
      ) : null}
      {failed ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {failed}
        </p>
      ) : null}
    </PartRow>
  );
}

/**
 * `moves`: the words are in Anki, so the import also moves the reviews into Vuurtoren.
 * `row`: the look of Settings, a row that opens. The first start has the open part.
 */
export function ImportPackage({ moves = false, row = false }: { moves?: boolean; row?: boolean }) {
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
    // The same file can be chosen again, for its other decks.
    e.target.value = "";
    run.reset();
    if (f) open.mutate(f);
  };
  const failed = open.isError
    ? errorText(open.error)
    : run.isError
      ? `The import did not finish. ${errorText(run.error)}`
      : null;
  const body = (
    <>
      <label className="k-btn k-btn--secondary cards-file">
        <FileText size={16} aria-hidden />
        Choose a file
        <input type="file" accept=".apkg,.colpkg" onChange={onFile} className="k-sr" />
      </label>
      {open.isPending ? (
        <p role="status" style={{ margin: 0 }}>
          <Spinner label="Opening" /> Opening the file
        </p>
      ) : open.isError ? (
        <p role="alert" className="error-text" style={{ margin: 0 }}>
          {failed}
        </p>
      ) : open.data && !run.isSuccess ? (
        <fieldset className="stack cards-decks" style={{ gap: 6 }}>
          <legend className="k-label">Decks to import</legend>
          <Checkbox
            checked={chosen.size === open.data.decks.length}
            onCheckedChange={(on) =>
              setChosen(new Set(on ? open.data!.decks.map((d) => d.name) : []))
            }
          >
            All decks
          </Checkbox>
          {open.data.decks.map((d) => (
            <Checkbox
              key={d.name}
              checked={chosen.has(d.name)}
              onCheckedChange={(on) =>
                setChosen((s) => {
                  const n = new Set(s);
                  if (on) n.add(d.name);
                  else n.delete(d.name);
                  return n;
                })
              }
            >
              {d.name}{" "}
              <span className="k-hint">
                {plural(d.cards, "card")}
                {d.reviews ? `, ${plural(d.reviews, "review")}` : ""}
              </span>
            </Checkbox>
          ))}
          {run.isPending ? (
            <p role="status" style={{ margin: 0 }}>
              Vuurtoren is saving your cards. This can take a minute.
            </p>
          ) : null}
          <div className="row">
            <Button
              variant="primary"
              busy={run.isPending}
              disabled={chosen.size === 0}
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
          {failed}
        </p>
      ) : null}
    </>
  );
  const before = moves ? (
    <p className="part-before">
      After this import, you review your words in Vuurtoren. Nothing changes in Anki.
    </p>
  ) : null;
  return row ? (
    <div>
      {before}
      <PartRow
        // The toast says the result of a move.
        result={failed ?? (run.data && !moves ? summaryText(run.data) : null)}
        id="import-deck-h"
        title="Import a deck file"
        line="An Anki deck or collection, with past reviews."
      >
        {body}
      </PartRow>
    </div>
  ) : (
    <section className="stack" aria-labelledby="import-deck-h">
      <h3 className="settings-h3" id="import-deck-h">
        Import a deck file
      </h3>
      <p className="k-hint" style={{ margin: 0 }}>
        An Anki deck (.apkg) or collection (.colpkg), with past reviews. Cards you already have stay
        as they are.
      </p>
      {before}
      {body}
    </section>
  );
}
