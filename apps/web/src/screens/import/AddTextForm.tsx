import { Camera, FileText, UploadCloud } from "lucide-react";
import { useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import { Button } from "@app/ui";

/** A finger, not a mouse: no drag and drop, and a camera may be at hand. */
export function useTouch(): boolean {
  const [touch] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true,
  );
  return touch;
}

/** An address to show a chosen photo with, for as long as it is on the screen. */
export function usePreview(photo: File | null): string | null {
  const preview = useMemo(
    () => (photo && typeof URL.createObjectURL === "function" ? URL.createObjectURL(photo) : null),
    [photo],
  );
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  return preview;
}

interface FilePickProps {
  kind: "pdf" | "image";
  file: File | null;
  onFile: (f: File | null) => void;
}

/**
 * Choose a PDF or a photo. With a mouse: a box to click or drop on. With a finger: Choose PDF,
 * or Choose photo and Take photo (the camera). Once chosen, the file stays in view (a photo as
 * a preview) with Replace and Remove, also when the import fails, until it is removed.
 */
export function FilePick({ kind, file, onFile }: FilePickProps) {
  const touch = useTouch();
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const preview = usePreview(kind === "image" ? file : null);
  const accept = kind === "pdf" ? "application/pdf" : "image/*";
  const noun = kind === "pdf" ? "PDF" : "photo";
  const inputs = (
    <>
      <input
        ref={pick}
        type="file"
        accept={accept}
        hidden
        aria-label={touch ? `Choose ${noun}` : `Choose a ${noun} or drop it here`}
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      {kind === "image" ? (
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          aria-label="Take photo"
          onChange={(e) => {
            onFile(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      ) : null}
    </>
  );
  if (file) {
    return (
      <div className="file-chosen">
        {inputs}
        {preview ? (
          <img
            className="file-chosen-preview"
            src={preview}
            alt={`The chosen photo, ${file.name}`}
          />
        ) : null}
        <p className="file-chosen-name">
          <FileText size={16} aria-hidden /> {file.name}
        </p>
        <div className="row">
          <Button size="sm" onClick={() => pick.current?.click()}>
            Replace
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onFile(null)}>
            Remove
          </Button>
        </div>
      </div>
    );
  }
  if (touch) {
    return (
      <div className="file-picks row">
        {inputs}
        <Button onClick={() => pick.current?.click()}>
          <UploadCloud size={16} aria-hidden /> Choose {noun}
        </Button>
        {kind === "image" ? (
          <Button onClick={() => camera.current?.click()}>
            <Camera size={16} aria-hidden /> Take photo
          </Button>
        ) : null}
      </div>
    );
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setActive(false);
    onFile(e.dataTransfer.files[0] ?? null);
  };
  return (
    <div
      className="dropzone"
      data-active={active}
      role="button"
      tabIndex={0}
      onClick={() => pick.current?.click()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setActive(true);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={onDrop}
    >
      <UploadCloud size={24} aria-hidden />
      <span>{`Choose a ${noun} or drop it here`}</span>
      {inputs}
    </div>
  );
}
