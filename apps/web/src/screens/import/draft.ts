import { useRouter } from "@tanstack/react-router";
import { useEffect, useRef, useState } from "react";
import type { ImportInput } from "../../services/types.js";
import type { StoryFields, StoryPreset } from "../StoryForm.js";

/** What was typed or chosen on Add text. The careful tick is not kept: unticked at each visit. */
export interface Draft {
  title: string;
  content: string;
  url: string;
  pdfFile: File | null;
  imageFile: File | null;
  /** The story's form, with the topic page or unit it was opened from (null: untouched). */
  story: { preset: StoryPreset; fields: StoryFields } | null;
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
  story: null,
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

/**
 * What was typed in the three text fields, kept on this device until it is added or cleared:
 * per tab for a reload, and in localStorage for the next start of the app. Never a file.
 */
type Typed = Pick<Draft, "title" | "content" | "url">;
const KEPT = "vuurtoren-add-text";
const STORES = [() => sessionStorage, () => localStorage];

function held(store: () => Storage): string | null {
  try {
    return store().getItem(KEPT);
  } catch {
    // storage blocked: nothing kept
    return null;
  }
}

function readTyped(store: () => Storage): Typed | null {
  try {
    const v = JSON.parse(store().getItem(KEPT) ?? "null") as Record<string, unknown> | null;
    if (!v) return null;
    const text = (k: string) => (typeof v[k] === "string" ? v[k] : "");
    return { title: text("title"), content: text("content"), url: text("url") };
  } catch {
    // storage blocked or a corrupt value: nothing kept
    return null;
  }
}

function writeTyped(store: () => Storage, { title, content, url }: Typed): void {
  behind.delete(store);
  try {
    if (title || content || url)
      store().setItem(KEPT, JSON.stringify({ title, content, url } satisfies Typed));
    else store().removeItem(KEPT);
  } catch {
    // storage full or blocked: the form keeps it for this visit
    behind.set(store, held(store));
  }
}

/** What was typed last, for a store that had no room for it and still holds an older version. */
let typedLast: Typed = EMPTY;
/** What such a store holds; once it holds something else, another tab wrote it. */
const behind = new Map<() => Storage, string | null>();

const keep = (typed: Typed) => {
  typedLast = typed;
  for (const store of STORES) writeTyped(store, typed);
};
const typedBefore = () => readTyped(STORES[0]!) ?? readTyped(STORES[1]!);

/** Changes the form on the screen, if there is one. */
let open: ((change: (d: Draft) => Draft) => void) | null = null;

let left: { entry: string | undefined; draft: Draft } | null = null;

function change(f: (d: Draft) => Draft): void {
  open?.(f);
  if (left) left = { ...left, draft: f(left.draft) };
}

/** The story was written: its form is empty for the next one. */
export const dropStory = () => change((d) => ({ ...d, story: null }));

/** Nothing of a text stays in the form, on the way back to it or in a store. */
function takeOut(added: Added): void {
  change((d) => without(d, added));
  // Each store by itself: localStorage may hold what is typed in another open tab.
  for (const store of STORES) {
    const typed = behind.get(store) === held(store) ? typedLast : readTyped(store);
    if (typed) writeTyped(store, without({ ...EMPTY, ...typed }, added));
  }
  typedLast = without({ ...EMPTY, ...typedLast }, added);
}

/** Written and removed at once, so that other tabs hear which text was added. */
const ADDED = `${KEPT}:added`;
if (typeof window !== "undefined")
  window.addEventListener("storage", (e) => {
    if (e.key !== ADDED || !e.newValue) return;
    try {
      takeOut(JSON.parse(e.newValue) as Added);
    } catch {
      // not written by this app: nothing was added
    }
  });

/** The text was added: it leaves the form, also in another tab that opened with the same text. */
export function dropDraft(added: Added): void {
  takeOut(added);
  if (!("content" in added || "url" in added)) return;
  try {
    localStorage.setItem(ADDED, JSON.stringify(added));
    localStorage.removeItem(ADDED);
  } catch {
    // storage full or blocked: the other tabs keep it
  }
}

/** A photo or a PDF waits for its check: the form is free for another text. */
export const lendDraft = (sent: ImportInput) => takeOut(sent);

/**
 * Its check was canceled: the file and its title are in the form again, unless another file was
 * chosen or another text typed meanwhile.
 */
export function returnDraft(sent: ImportInput): void {
  if (!("file" in sent)) return;
  const field = sent.kind === "pdf" ? "pdfFile" : "imageFile";
  change((d) => {
    if (d[field]) return d;
    const free = !d.title && !d.content && !d.url;
    return { ...d, [field]: sent.file, ...(free && sent.title ? { title: sent.title } : {}) };
  });
}

/**
 * The form's fields. They come back with the same history entry (Back from Your devices, or the
 * page drawn again). A new visit starts with the title, text and link typed before, if any.
 */
export function useDraft() {
  const router = useRouter();
  const at = router.history.location;
  const here = at.pathname === "/import" ? at.state.key : undefined;
  const [draft, setDraft] = useState<Draft>(() =>
    left && left.entry === at.state.key ? left.draft : { ...EMPTY, ...typedBefore() },
  );
  // Kept up to date for the moment the page is left, when the address is already another one.
  const entry = useRef(at.state.key);
  const latest = useRef(draft);
  useEffect(() => {
    if (here !== undefined) entry.current = here;
    latest.current = draft;
  });
  useEffect(() => {
    const here = (f: (d: Draft) => Draft) => {
      latest.current = f(latest.current);
      setDraft(f);
    };
    open = here;
    return () => {
      if (open === here) open = null;
      left = { entry: entry.current, draft: latest.current };
    };
  }, []);
  const set = <K extends keyof Draft>(key: K, value: Draft[K]) => {
    latest.current = { ...latest.current, [key]: value };
    setDraft(latest.current);
    if (key === "title" || key === "content" || key === "url") keep(latest.current);
  };
  /** Fill fields while rendering (a share, a link in the address). */
  const fill = (fields: Partial<Draft>) => setDraft((d) => ({ ...d, ...fields }));
  useEffect(() => {
    if (draft.sharedSeen ?? draft.urlSeen) keep(latest.current);
  }, [draft.sharedSeen, draft.urlSeen]);
  return { draft, set, fill };
}
