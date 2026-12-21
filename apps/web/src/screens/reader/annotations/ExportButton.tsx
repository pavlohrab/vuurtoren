/**
 * Export, in the Highlights tab's top row: saves the text's highlights and notes as
 * "<title> - notes.md" (exportNotes.ts) through saveFile. Off, with a line that says so, while the
 * text has no highlights. Not in the Android app: a download saves nothing there yet, and the
 * app must never say a file was saved when it was not.
 */
import type { OutlineEntry } from "@app/core";
import type { Annotation } from "@app/db";
import { Button, useToast } from "@app/ui";
import { Download } from "lucide-react";
import { useId, useState } from "react";
import { currentDevice } from "../../../platform/index.js";
import { saveFile } from "../../../saveFile.js";
import { notesMarkdown, safeName } from "./exportNotes.js";

export function ExportButton({
  title,
  outline,
  highlights,
  content,
}: {
  title: string;
  outline: readonly OutlineEntry[];
  highlights: Annotation[];
  content: string;
}) {
  const toast = useToast();
  const why = useId();
  const none = !highlights.some((a) => a.kind === "highlight");
  const [android] = useState(() => currentDevice().kind === "android");
  const save = () => {
    const name = `${safeName(title)} - notes.md`;
    saveFile(notesMarkdown(title, outline, highlights, content), name, "text/markdown");
    toast(`Your highlights and notes are saved in ${name}.`);
  };
  if (android) return null;
  return (
    <>
      {none ? (
        <span id={why} className="hl-export-none">
          You have no highlights to export.
        </span>
      ) : null}
      <Button disabled={none} {...(none ? { "aria-describedby": why } : {})} onClick={save}>
        <Download size={16} aria-hidden />
        Export
      </Button>
    </>
  );
}
