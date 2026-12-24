import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ImportInput } from "../../services/types.js";

/** What was typed or chosen on Add text. The careful tick is not kept: unticked at each visit. */
export interface Draft {
  title: string;
  content: string;
  url: string;
  pdfFile: File | null;
  imageFile: File | null;
  /** The share and the ?url that have filled a field already. */
  sharedSeen: string | undefined;
  urlSeen: string | undefined;
}

const EMPTY: Draft = {
  title: "",
  content: "",
  url: "",
  pdfFile: null,
  imageFile: null,
  sharedSeen: undefined,
  urlSeen: undefined,
};

/** What of a text that was added stood in the form: its input, or the title alone. */
export type Added = ImportInput | { title: string };

/** `d` without the fields that still hold what was added; the rest is for another text. */
function without(d: Draft, added: Added): Draft {
  const next = { ...d };
  if ("content" in added && d.content.trim() === added.content.trim()) next.content = "";
  if ("url" in added && d.url.trim() === added.url.trim()) next.url = "";
  if ("file" in added && d.pdfFile === added.file) next.pdfFile = null;
  if ("file" in added && d.imageFile === added.file) next.imageFile = null;
  if (d.title.trim() === added.title?.trim()) next.title = "";
  return next;
}

/** The form on the screen, told when a text was added. */
let open: ((added: Added) => void) | null = null;

let left: { entry: string | undefined; draft: Draft } | null = null;

/** The text was added: nothing of it stays in the form, here or on the way back to it. */
export function dropDraft(added: Added): void {
  open?.(added);
  if (left) left = { ...left, draft: without(left.draft, added) };
}

/**
 * The form's fields. They come back with the same history entry (Back from Your devices, or the
 * page drawn again), while a new visit starts empty.
 */
export function useDraft() {
  const router = useRouter();
  const at = router.history.location;
  const here = at.pathname === "/import" ? at.state.key : undefined;
  const [draft, setDraft] = useState<Draft>(() =>
    left && left.entry === at.state.key ? left.draft : EMPTY,
  );
  // Kept up to date for the moment the page is left, when the address is already another one.
  const entry = useRef(at.state.key);
  const latest = useRef(draft);
  useEffect(() => {
    if (here !== undefined) entry.current = here;
    latest.current = draft;
  });
  useEffect(() => {
    const taken = (added: Added) => {
      latest.current = without(latest.current, added);
      setDraft((d) => without(d, added));
    };
    open = taken;
    return () => {
      if (open === taken) open = null;
      left = { entry: entry.current, draft: latest.current };
    };
  }, []);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((d) => ({ ...d, [key]: value }));
  return { draft, set };
}
