/**
 * Add text on a computer: one large field for a text or a link, a file dropped anywhere on the
 * page, and one button. What is typed and chosen is the same draft that a narrow window shows in
 * its tabs, so nothing is lost when the window changes size.
 */
import { Camera, FileText, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { Button, Input } from "@app/ui";
import { usePreview, useTouch } from "./AddTextForm.js";
import type { Draft } from "./draft.js";
import { type FieldSlot, fileKind, kindOf, type SheetPart, siteOf } from "./kindOf.js";

/** What the learner is told at the foot, until the next thing they do. */
type Said = { text: string; undo?: () => void } | null;

const NOT_OPENED = "Vuurtoren cannot open this file. Use a PDF or a photo.";
const DECK =
  "This is an Anki deck. Open Settings → Cards and new words and press Import a deck file.";
const ONE_FILE = "You can add one file at a time.";

const wordsOf = (text: string) => text.trim().split(/\s+/).length;
const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && el.matches("input, textarea, select, [contenteditable]");

/**
 * Files, texts and links dropped anywhere in the window, and a text pasted while no field has the
 * focus. The browser would open a dropped file in the place of the app.
 */
function useDropped(onFiles: (files: File[]) => void, onText: (text: string) => void): boolean {
  const [over, setOver] = useState(false);
  const act = useRef({ onFiles, onText });
  useEffect(() => {
    act.current = { onFiles, onText };
  });
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const end = () => {
      clearTimeout(timer);
      setOver(false);
    };
    const dragOver = (e: DragEvent) => {
      const files = e.dataTransfer?.types.includes("Files") ?? false;
      if (!files && isField(e.target)) return;
      e.preventDefault();
      if (!files) return;
      setOver(true);
      // It repeats while the file is over the window. A window that is left says so in no way that
      // is the same in every web view.
      clearTimeout(timer);
      timer = setTimeout(end, 500);
    };
    const drop = (e: DragEvent) => {
      end();
      const files = [...(e.dataTransfer?.files ?? [])];
      if (!files.length && isField(e.target)) return;
      e.preventDefault();
      if (files.length) act.current.onFiles(files);
      else act.current.onText(e.dataTransfer?.getData("text/plain") ?? "");
    };
    const paste = (e: ClipboardEvent) => {
      if (isField(e.target) || document.querySelector('[role="dialog"], [role="alertdialog"]'))
        return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      if (!text) return;
      e.preventDefault();
      act.current.onText(text);
    };
    window.addEventListener("dragover", dragOver);
    window.addEventListener("drop", drop);
    window.addEventListener("paste", paste);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("dragover", dragOver);
      window.removeEventListener("drop", drop);
      window.removeEventListener("paste", paste);
    };
  }, []);
  return over;
}

interface AddSheetProps {
  draft: Pick<Draft, "title" | "content" | "url" | "pdfFile" | "imageFile">;
  part: SheetPart;
  /** What is typed in the field, and which of the two it stands in. */
  onText: (text: string, slot: FieldSlot) => void;
  onTitle: (title: string) => void;
  onFile: (file: File, kind: "pdf" | "image") => void;
  /** Take the file off the sheet, or put it back. */
  onKeepFile: (slot: "pdfFile" | "imageFile", file: File | null) => void;
  /** Open the story, or leave it. Null where there is no AI provider. */
  onStory: ((open: boolean) => void) | null;
  story: ReactNode;
  /** The server reads photos of pages. */
  readsPhotos: boolean;
  /** Scan pages and what belongs to it, on a tablet that has a scanner. */
  scans: ReactNode;
  /** Lines and choices about the chosen file. */
  aboutFile: ReactNode;
  /** The texts that are being added. */
  adding: ReactNode;
  /** Why the button is off. */
  why: string | null;
  /** The button. */
  submit: ReactNode;
  onSubmit: () => void;
}

export function AddSheet(props: AddSheetProps) {
  const { draft, part, onText, onTitle, onFile, onKeepFile, onStory, readsPhotos } = props;
  const touch = useTouch();
  const [said, setSaid] = useState<Said>(null);
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const name = useRef<HTMLHeadingElement>(null);

  const text = part.part === "field" ? draft[part.slot] : "";
  const file = part.part === "file" ? draft[part.slot] : null;
  const filled = text.trim() !== "";
  const link = filled && kindOf(text) === "url";
  const preview = usePreview(
    file && part.part === "file" && part.slot === "imageFile" ? file : null,
  );

  // What was pressed is gone when the sheet shows something else: the focus goes to the new part.
  const moved = useRef(false);
  const shown = part.part === "file" ? file : part.part;
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    (part.part === "field" ? field : name).current?.focus();
  }, [shown, part.part]);
  const move = () => {
    moved.current = true;
  };

  const take = (files: File[]) => {
    const first = files.map((f) => ({ f, kind: fileKind(f) }));
    const good = first.find(({ kind }) => kind === "pdf" || kind === "image");
    if (!good || good.kind === "deck" || good.kind === null)
      return setSaid({ text: first.some(({ kind }) => kind === "deck") ? DECK : NOT_OPENED });
    setSaid(files.length > 1 ? { text: ONE_FILE } : null);
    move();
    onFile(good.f, good.kind);
  };
  const over = useDropped(take, (dropped) => {
    // Never over what is there already.
    if (part.part !== "field" || filled || !dropped.trim()) return;
    setSaid(null);
    onText(dropped, part.slot);
    field.current?.focus();
  });

  const clear = () => {
    const { title } = draft;
    const cleared = { text: "Cleared." };
    if (part.part === "field") {
      const { slot } = part;
      onText("", slot);
      field.current?.focus();
      setSaid({ ...cleared, undo: () => (onText(text, slot), onTitle(title)) });
    } else if (part.part === "file") {
      const { slot } = part;
      move();
      onKeepFile(slot, null);
      setSaid({ ...cleared, undo: () => (move(), onKeepFile(slot, file), onTitle(title)) });
    }
    onTitle("");
  };

  const chooser = (
    <>
      <input
        ref={pick}
        type="file"
        accept={readsPhotos ? "application/pdf,image/*" : "application/pdf"}
        hidden
        aria-label="Choose a file"
        onChange={(e) => {
          if (e.target.files?.length) take([...e.target.files]);
          e.target.value = "";
        }}
      />
      <input
        ref={camera}
        type="file"
        accept="image/*"
        capture="environment"
        hidden
        aria-label="Take photo"
        onChange={(e) => {
          if (e.target.files?.length) take([...e.target.files]);
          e.target.value = "";
        }}
      />
    </>
  );

  if (part.part === "story")
    return (
      <div className="ax">
        <div className="ax-sheet">
          <div className="ax-story">
            <div className="ax-story-head">
              <h2 ref={name} tabIndex={-1}>
                Write a text with AI
              </h2>
              <Button
                variant="ghost"
                onClick={() => {
                  move();
                  onStory?.(false);
                }}
              >
                Paste a text or a link
              </Button>
            </div>
            {props.story}
          </div>
          {over ? <p className="ax-drop">Drop it here</p> : null}
        </div>
      </div>
    );

  const ways =
    part.part === "field" && (!filled || props.scans) ? (
      <div className="ax-ways">
        {touch || filled ? null : (
          <p>
            {readsPhotos
              ? "You can also drop a PDF or a photo of a page here."
              : "You can also drop a PDF here."}
          </p>
        )}
        <div className="row">
          <Button size="lg" onClick={() => pick.current?.click()}>
            <FileText size={18} aria-hidden /> Choose a file
          </Button>
          {touch && readsPhotos && !props.scans ? (
            <Button size="lg" onClick={() => camera.current?.click()}>
              <Camera size={18} aria-hidden /> Take photo
            </Button>
          ) : null}
          {onStory ? (
            <Button
              size="lg"
              onClick={() => {
                move();
                setSaid(null);
                onStory(true);
              }}
            >
              <Sparkles size={18} aria-hidden /> Write a text with AI
            </Button>
          ) : null}
        </div>
        {props.scans}
      </div>
    ) : null;

  return (
    <form
      className="ax"
      data-holds={file ? "file" : !filled ? "nothing" : link ? "link" : "text"}
      data-long={!link && text.length > 420 ? "" : undefined}
      onSubmit={(e) => {
        e.preventDefault();
        setSaid(null);
        props.onSubmit();
      }}
    >
      {chooser}
      <div className="ax-sheet">
        <div className="ax-main">
          {file ? (
            <div className="ax-file">
              <h2 ref={name} tabIndex={-1}>
                {file.name}
              </h2>
              {preview ? <img src={preview} alt={`The chosen photo, ${file.name}`} /> : null}
              {props.aboutFile}
            </div>
          ) : part.part === "field" ? (
            <textarea
              ref={field}
              lang="nl"
              aria-label="Dutch text"
              aria-describedby={link ? "add-site" : undefined}
              placeholder="Paste a Dutch text or a link"
              value={text}
              onChange={(e) => {
                setSaid(null);
                onText(e.target.value, part.slot);
              }}
              onKeyDown={(e) => {
                // A link is one line, so Enter adds it. In a text it starts a new line.
                if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                if (!link && !e.ctrlKey && !e.metaKey) return;
                e.preventDefault();
                e.currentTarget.form?.requestSubmit();
              }}
            />
          ) : null}
          {link ? (
            <p id="add-site" className="ax-site">
              A web page from {siteOf(text)}
            </p>
          ) : null}
          {ways}
        </div>
        {props.adding ? <div className="ax-adding">{props.adding}</div> : null}
        {over ? <p className="ax-drop">Drop it here</p> : null}
      </div>
      <div className="ax-foot">
        <div className="ax-said">
          <div role="status">
            {said ? (
              <p>
                {said.text}{" "}
                {said.undo ? (
                  <button
                    type="button"
                    className="k-link"
                    onClick={() => {
                      said.undo?.();
                      setSaid(null);
                      field.current?.focus();
                    }}
                  >
                    Undo
                  </button>
                ) : null}
              </p>
            ) : null}
          </div>
          {said ? null : props.why ? (
            <p id="add-why" className="ax-why">
              {props.why}
            </p>
          ) : filled && !link ? (
            <p>
              {wordsOf(text).toLocaleString("en")} {wordsOf(text) === 1 ? "word" : "words"}
            </p>
          ) : null}
        </div>
        {filled || file || props.scans || draft.title ? (
          <div className="ax-title">
            <Input
              label="Title (optional)"
              value={draft.title}
              onChange={(e) => onTitle(e.target.value)}
            />
          </div>
        ) : null}
        {filled || file ? (
          <Button size="lg" variant="ghost" onClick={clear}>
            Clear
          </Button>
        ) : null}
        {props.submit}
      </div>
    </form>
  );
}
