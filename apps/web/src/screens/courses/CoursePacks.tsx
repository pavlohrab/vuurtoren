import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { FileUp } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import {
  type CoursePack,
  type PackMode,
  type PackSummary,
  parseCoursePack,
  summarizePack,
} from "@app/core";
import { Button, Dialog, useToast } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { useWordsPlace } from "../settings/useWordsPlace.js";
import { useServices } from "../../services/context.js";
import type { ImportProgress, PackImportResult } from "../../services/courseTypes.js";
import { ProgressBar } from "./ImportSteps.js";
import { plural } from "../../format.js";
import "./courses.css";
import { saveFile } from "../../saveFile.js";

/** Course page → "Export course pack…": full (with the book's text) or structure only. */
export function ExportPackDialog({
  courseId,
  open,
  onOpenChange,
}: {
  courseId: string;
  open: boolean;
  onOpenChange: (o: boolean) => void;
}) {
  const services = useServices();
  const toast = useToast();
  const [mode, setMode] = useState<PackMode>("structure");
  const [busy, setBusy] = useState(false);
  const run = async () => {
    setBusy(true);
    try {
      const pack = await services.exportCoursePack(courseId, mode);
      saveFile(pack.json, pack.fileName, "application/json");
      toast("Course pack saved", pack.fileName);
      onOpenChange(false);
    } catch (e) {
      toast("Could not export the course", errorText(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Dialog
      look="0.5"
      open={open}
      onOpenChange={onOpenChange}
      title="Export course pack"
      description="One file with the whole course and your corrections."
    >
      <fieldset className="stack cs-pack-modes" style={{ gap: 10 }}>
        <legend className="cs-meta">What to include</legend>
        <label className="cs-pack-mode">
          <input
            type="radio"
            name="pack-mode"
            checked={mode === "structure"}
            onChange={() => setMode("structure")}
          />
          <span>
            <strong>Structure only</strong>
            <span className="cs-meta">
              Units, page ranges, word lists, exercise types and answers, without the book&rsquo;s
              text. Applied to your own copy of the same book.
            </span>
          </span>
        </label>
        <label className="cs-pack-mode">
          <input
            type="radio"
            name="pack-mode"
            checked={mode === "full"}
            onChange={() => setMode("full")}
          />
          <span>
            <strong>Full</strong>
            <span className="cs-meta">
              Everything, including the recognized text, so the book is not needed to import it.
            </span>
          </span>
        </label>
      </fieldset>
      {mode === "full" ? (
        <div className="banner" role="note">
          <span>A full pack has the book&rsquo;s text in it, so keep it for yourself.</span>
        </div>
      ) : null}
      <div className="row" style={{ justifyContent: "flex-end", marginTop: 12 }}>
        <Button onClick={() => onOpenChange(false)}>Cancel</Button>
        <Button variant="primary" busy={busy} onClick={() => void run()}>
          {busy ? "Exporting…" : "Download"}
        </Button>
      </div>
    </Dialog>
  );
}

function Preview({ s }: { s: PackSummary }) {
  return (
    <div className="cs-pack">
      <h2 className="k-section-title" dir="auto">
        {s.title}
      </h2>
      <p className="cs-meta">
        {s.mode === "full" ? "full pack (with the book's text)" : "structure only"},{" "}
        {plural(s.pageCount, "page")}
      </p>
      <p className="cs-meta" data-testid="pack-counts">
        {plural(s.units.length, "unit")}, {plural(s.words, "word")},{" "}
        {plural(s.exercises, "exercise")} ({plural(s.answers, "answer")})
        {s.corrections ? `, ${plural(s.corrections, "correction")}` : ""}
      </p>
      <ul className="cs-pack-units">
        {s.units.map((u) => (
          <li key={u.n}>
            <span dir="auto">{u.title}</span>
            <span className="cs-meta">
              Pages {u.pages[0]} to {u.pages[1]}
              {u.words ? `, ${plural(u.words, "word")}` : ""}
              {u.exercises ? `, ${plural(u.exercises, "exercise")}` : ""}
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}

/** Add a course, Course pack: choose or drop the file, look at what is in it, import. */
export function ImportPack() {
  const services = useServices();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const packInput = useRef<HTMLInputElement>(null);
  const bookInput = useRef<HTMLInputElement>(null);
  const done = useRef<HTMLDivElement>(null);
  const wordsPlace = useWordsPlace();
  const [pack, setPack] = useState<CoursePack | null>(null);
  const [book, setBook] = useState<File[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [drag, setDrag] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [result, setResult] = useState<PackImportResult | null>(null);
  // Import is gone once it is done, so the focus goes to the way on.
  useEffect(() => {
    if (result) done.current?.querySelector("button")?.focus();
  }, [result]);

  const readPack = async (file: File | undefined) => {
    if (!file || busy) return;
    setPack(null);
    setBook([]);
    setError(null);
    setProgress(null);
    try {
      setPack(parseCoursePack(JSON.parse(await file.text())));
    } catch (e) {
      setError(
        e instanceof SyntaxError ? "This file is not a Vuurtoren course pack." : errorText(e),
      );
    }
  };

  const run = async () => {
    if (!pack || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await services.importCoursePack(pack, {
        ...(book.length ? { files: book } : {}),
        onProgress: setProgress,
      });
      setResult(r);
      await qc.invalidateQueries({ queryKey: ["courses"] });
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  if (result)
    return (
      <div className="cs-form">
        <p role="status">
          Imported {plural(result.units, "unit")}, {plural(result.words, "word")},{" "}
          {plural(result.exercises, "exercise")} and {plural(result.texts, "text")}.
          {result.matched !== undefined
            ? ` ${plural(result.matched, "exercise")} matched your copy${result.missing ? `, ${result.missing} not found in it` : ""}.`
            : ""}
        </p>
        {result.textsFailed ? (
          <p className="error-text">
            {plural(result.textsFailed, "text")} could not be analyzed. Check that Vuurtoren can
            reach the server that prepares texts. Then open the course&rsquo;s menu, choose Edit
            outline
            {wordsPlace === "anki"
              ? ", press Save the outline and then press Find the exercises."
              : " and press Save the outline."}
          </p>
        ) : null}
        <div className="cs-actions" ref={done}>
          <Button
            variant="primary"
            onClick={() =>
              void navigate({ to: "/courses/$courseId", params: { courseId: result.courseId } })
            }
          >
            Open the course
          </Button>
        </div>
      </div>
    );

  const summary = pack ? summarizePack(pack) : null;
  return (
    <div
      className="cs-form cs-drop"
      data-active={drag}
      onDragOver={(e) => {
        e.preventDefault();
        setDrag(true);
      }}
      onDragLeave={() => setDrag(false)}
      onDrop={(e) => {
        e.preventDefault();
        setDrag(false);
        void readPack(e.dataTransfer.files[0]);
      }}
    >
      <p>A .vuurtoren-course.json file exported from Vuurtoren.</p>
      <Button className="cs-choose" disabled={busy} onClick={() => packInput.current?.click()}>
        <FileUp size={16} aria-hidden />
        <span>{pack ? "Choose another pack" : "Choose or drop a course pack"}</span>
      </Button>
      <input
        ref={packInput}
        type="file"
        accept=".json,application/json"
        hidden
        aria-label="Course pack file"
        onChange={(e) => {
          void readPack(e.target.files?.[0]);
          // The same file can be chosen again after it was refused.
          e.target.value = "";
        }}
      />
      {summary ? <Preview s={summary} /> : null}
      {pack?.mode === "structure" ? (
        <>
          <p className="cs-meta">
            This pack has no text of the book. Choose your own copy of it (
            {plural(pack.course.pageCount, "page")}); it is read like a normal import, from the
            server&rsquo;s cache if it read the file before, and the pack is applied on top.
          </p>
          <Button className="cs-choose" disabled={busy} onClick={() => bookInput.current?.click()}>
            <span dir="auto">{book.length ? book[0]?.name : "Choose the book file…"}</span>
          </Button>
          <input
            ref={bookInput}
            type="file"
            accept="application/pdf,image/*"
            multiple
            hidden
            aria-label="Book file"
            onChange={(e) => setBook([...(e.target.files ?? [])])}
          />
        </>
      ) : null}
      {busy ? <ProgressBar p={progress} /> : null}
      {error ? (
        <p className="error-text" role="alert">
          {error}
        </p>
      ) : null}
      <Button
        size="lg"
        className="k-btn--block"
        variant="primary"
        disabled={!pack || (pack.mode === "structure" && book.length === 0)}
        busy={busy}
        onClick={() => void run()}
      >
        {busy ? "Importing…" : "Import"}
      </Button>
    </div>
  );
}
