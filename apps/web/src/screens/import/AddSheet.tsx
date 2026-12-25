/**
 * Add text on a computer: one large field for a text or a link, a file dropped anywhere on the
 * page, and one button. What is typed and chosen is the same draft that a narrow window shows in
 * its tabs, so nothing is lost when the window changes size.
 */
import { Camera, FileText, Sparkles } from "lucide-react";
import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button, Input } from "@app/ui";
import { usePreview, useTouch } from "./AddTextForm.js";
import type { Draft } from "./draft.js";
import { type FieldSlot, fileKind, kindOf, type SheetPart, siteOf } from "./kindOf.js";

/** What Clear took off the sheet. */
type Cleared = { title: string } & ({ slot: FieldSlot; text: string } | { file: File });
/**
 * What the learner is told at the foot, until the next thing they do. The way back from Clear stays
 * until something is typed or added, and `before` it that of an earlier Clear.
 */
type Said = { text: string; undo?: Cleared; before?: Said } | null;

const CLEARED = "Cleared.";
const NOT_OPENED = "Vuurtoren can't open this file. Use a PDF";
const DECK =
  "This is an Anki deck. Open Settings → Cards and new words and press Import a deck file.";
const ONE_FILE = "You can add one file at a time.";

const UNSEEN = { visibility: "hidden" } as const;

const wordsOf = (text: string) => text.trim().split(/\s+/).length;
const isField = (el: EventTarget | null) =>
  el instanceof HTMLElement && el.matches("input, textarea, select, [contenteditable]");

/**
 * Files, texts and links dropped anywhere in the window, a file that is pasted, and a text pasted
 * while no field has the focus.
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
      e.dataTransfer!.dropEffect = "copy";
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
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      const text = e.clipboardData?.getData("text/plain") ?? "";
      const files = [...(e.clipboardData?.files ?? [])];
      if (!text && files.length) {
        e.preventDefault();
        return act.current.onFiles(files);
      }
      if (!text || isField(e.target)) return;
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
  /** Take what is on the sheet off it. */
  onClear: (slot: FieldSlot | "pdfFile" | "imageFile") => void;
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
  const { draft, part, onText, onTitle, onFile, onClear, onStory, readsPhotos } = props;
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
  const words = useMemo(() => (filled ? wordsOf(text) : 0), [filled, text]);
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
  /** Another message in the place of the one there is, which keeps its Undo. */
  const say = (message: string | null) =>
    setSaid((now) =>
      now?.undo ? { ...now, text: message ?? CLEARED } : message ? { text: message } : null,
    );

  const take = (files: File[]) => {
    const first = files.map((f) => ({ f, kind: fileKind(f) }));
    const good = first.find(({ kind }) => kind === "pdf" || kind === "image");
    if (!good || good.kind === "deck" || good.kind === null)
      return say(
        first.some(({ kind }) => kind === "deck")
          ? DECK
          : NOT_OPENED + (readsPhotos ? " or a photo." : "."),
      );
    say(files.length > 1 ? ONE_FILE : null);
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
    if (part.part === "story") return;
    const { title } = draft;
    const undo = part.part === "field" ? { title, slot: part.slot, text } : file && { title, file };
    // What waited behind it, or the empty field, is there at once and takes the focus.
    flushSync(() => {
      onClear(part.slot);
      onTitle("");
      if (undo) setSaid({ text: CLEARED, undo, before: said?.undo ? said : null });
    });
    (field.current ?? name.current)?.focus();
  };
  const undo = ({ undo, before }: { undo: Cleared; before?: Said }) => {
    setSaid(before ?? null);
    if ("text" in undo) {
      // The field that is on the sheet stays; else it comes in the place of the file.
      if (part.part === "field") field.current?.focus();
      else move();
      onText(undo.text, undo.slot);
    } else {
      move();
      onFile(undo.file, fileKind(undo.file) === "pdf" ? "pdf" : "image");
    }
    onTitle(undo.title);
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
                  say(null);
                  onStory?.(false);
                }}
              >
                Paste a text or a link
              </Button>
            </div>
            {/* Undo waits for the way back. */}
            <div role="status" className="ax-story-said">
              {said && said.text !== CLEARED ? <p>{said.text}</p> : null}
            </div>
            {props.story}
          </div>
          {over ? <p className="ax-drop">Drop it here</p> : null}
        </div>
      </div>
    );

  // Small under a text, which is the main thing then.
  const small = filled ? ({ size: "sm", variant: "ghost" } as const) : ({ size: "lg" } as const);
  const icon = { size: filled ? 16 : 18, "aria-hidden": true };
  const ways =
    part.part === "field" ? (
      <div className="ax-ways">
        {touch || filled ? null : (
          <p>
            {readsPhotos
              ? "You can also drop a PDF or a photo of a page here."
              : "You can also drop a PDF here."}
          </p>
        )}
        <div className="row">
          <Button {...small} onClick={() => pick.current?.click()}>
            <FileText {...icon} /> Choose a file
          </Button>
          {touch && readsPhotos && !props.scans ? (
            <Button {...small} onClick={() => camera.current?.click()}>
              <Camera {...icon} /> Take photo
            </Button>
          ) : null}
          {onStory ? (
            <Button
              {...small}
              onClick={() => {
                move();
                say(null);
                onStory(true);
              }}
            >
              <Sparkles {...icon} /> Write a text with AI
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
              <Button size="sm" onClick={() => pick.current?.click()}>
                Replace
              </Button>
              {props.aboutFile}
            </div>
          ) : part.part === "field" ? (
            <textarea
              ref={field}
              lang="nl"
              aria-label="Dutch text or a web address"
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
          <div role="status">
            {link ? (
              <p id="add-site" className="ax-site">
                A web page from {siteOf(text)}
              </p>
            ) : null}
          </div>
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
                    onClick={() => undo({ ...said, undo: said.undo! })}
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
              {words.toLocaleString("en")} {words === 1 ? "word" : "words"}
            </p>
          ) : null}
        </div>
        {/* Out of sight they keep their place, so the foot is as high once a text is there. */}
        <div
          className="ax-title"
          style={filled || file || props.scans || draft.title ? undefined : UNSEEN}
        >
          <Input
            label="Title (optional)"
            value={draft.title}
            onChange={(e) => onTitle(e.target.value)}
          />
        </div>
        <Button
          size="lg"
          variant="ghost"
          style={filled || file ? undefined : UNSEEN}
          onClick={clear}
        >
          Clear
        </Button>
        {props.submit}
      </div>
    </form>
  );
}
