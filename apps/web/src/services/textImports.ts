/**
 * Texts being added: the import runs here, outside Add text, so leaving the page does not hide
 * it. Each one is listed while it is prepared (with the steps so far) and after it failed (with
 * the error), on Add text and in Your texts on Read, until it is ready or removed. The list is
 * kept in localStorage, so it is still there after a reload: a pasted text or a web link is
 * then prepared again, a PDF or a photo (its file is gone) is said to have stopped.
 *
 * Each text belongs to the tab that runs it. A tab holds a Web Lock for as long as it is open,
 * and another tab takes a text over only once that lock is free (the tab was closed or
 * reloaded). Every write reads the list again first, so tabs keep each other's texts.
 */
import { useSyncExternalStore } from "react";
import { errorText } from "./errors.js";
import { ImportCancelledError, type OcrReviewDoc } from "./ocrReview.js";
import type { ImportInput } from "./types.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { titleFrom } from "./textTitle.js";

/** What an import is given by the list it runs in. */
export interface ImportHooks {
  onProgress: (step: string) => void;
  /** The text is saved: from here on it is never added again (also not after a reload). */
  onSaved: (textId: string) => void;
  /** A photo or scanned PDF waits here until the learner has checked its words. */
  review: (doc: OcrReviewDoc) => Promise<string | null>;
  /** Aborted on Cancel, or when it takes too long. */
  signal: AbortSignal;
}

/** Runs one import (AppServices.importText with the hooks passed on). */
export type ImportRun = (input: ImportInput, hooks: ImportHooks) => Promise<string>;

/** What a pasted text or a web link needs to be prepared again after a reload. */
type KeptInput = Extract<ImportInput, { kind: "paste" | "url" }>;

export interface TextImport {
  id: string;
  title: string;
  kind: ImportInput["kind"];
  state: "preparing" | "failed";
  /** The progress lines so far, oldest first. */
  steps: string[];
  /** The plain error, once failed. */
  error?: string;
  /** False when the input is gone (a file after a reload): only Remove is left. */
  canRetry: boolean;
  startedAt: number;
  /** The recognized text waiting for the learner to check it (in the tab that runs it). */
  review?: OcrReviewDoc;
}

interface Stored extends Omit<TextImport, "canRetry" | "review"> {
  /** The tab that runs it. */
  owner: string;
  /** Set once the text is saved. */
  textId?: string;
}

/** Said on a PDF or a photo that was being prepared when Vuurtoren closed. */
export const IMPORT_STOPPED = "Vuurtoren closed before this text was ready. Add it again.";

/** Said on a text that was still not ready after LIMIT_MS. */
export const IMPORT_TOO_LONG =
  "Preparing this text took more than an hour, so Vuurtoren stopped it.";

const LIMIT_MS = 60 * 60 * 1000;

const KEY = "vuurtoren-text-imports";
/** A pasted text or a web link, kept once per text (the list is rewritten on every step). */
const inputKey = (id: string) => `${KEY}:${id}`;
const lockName = (owner: string) => `vuurtoren-text-import:${owner}`;

const KINDS = new Set<string>(["paste", "talk", "url", "pdf", "image"]);

/** The title the text will get, for the list. */
function titleOf(input: ImportInput): string {
  if (input.kind === "url") return input.url;
  if ("file" in input) return input.title?.trim() || input.file.name;
  return input.title?.trim() || titleFrom(input.content);
}

function kept(input: ImportInput): KeptInput | undefined {
  return input.kind === "paste" || input.kind === "url" ? input : undefined;
}

/** The same text, added again. */
function same(a: ImportInput, b: ImportInput): boolean {
  if (a.kind === "url" && b.kind === "url") return a.url.trim() === b.url.trim();
  if ("content" in a && "content" in b)
    return a.kind === b.kind && a.content.trim() === b.content.trim();
  if ("file" in a && "file" in b)
    return (
      a.kind === b.kind &&
      a.file.name === b.file.name &&
      a.file.size === b.file.size &&
      a.file.lastModified === b.file.lastModified
    );
  return false;
}

/** A stored entry as it should be, or null when it cannot be read. */
function valid(v: unknown): Stored | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o["id"] !== "string" || typeof o["title"] !== "string") return null;
  if (typeof o["kind"] !== "string" || !KINDS.has(o["kind"])) return null;
  if (o["state"] !== "preparing" && o["state"] !== "failed") return null;
  const steps = o["steps"];
  return {
    id: o["id"],
    title: o["title"],
    kind: o["kind"] as ImportInput["kind"],
    state: o["state"],
    steps: Array.isArray(steps) ? steps.filter((s): s is string => typeof s === "string") : [],
    ...(typeof o["error"] === "string" ? { error: o["error"] } : {}),
    startedAt: typeof o["startedAt"] === "number" ? o["startedAt"] : Date.now(),
    owner: typeof o["owner"] === "string" ? o["owner"] : "",
    ...(typeof o["textId"] === "string" ? { textId: o["textId"] } : {}),
  };
}

function validInput(v: unknown): KeptInput | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (o["kind"] === "url" && typeof o["url"] === "string") return { kind: "url", url: o["url"] };
  if (o["kind"] === "paste" && typeof o["content"] === "string")
    return {
      kind: "paste",
      content: o["content"],
      ...(typeof o["title"] === "string" ? { title: o["title"] } : {}),
      ...(typeof o["ref"] === "string" ? { ref: o["ref"] } : {}),
    };
  return undefined;
}

interface Storage {
  read: (key: string) => string | null;
  write: (key: string, value: string | null) => void;
  /** Call `f` when another tab changed the list. */
  listen?: (f: () => void) => void;
}

/** Which tabs are open: a name is held for as long as its tab lives. */
export interface Owners {
  hold: (name: string) => void;
  /** Call `then` once nobody holds `name` (at once when nobody does). */
  whenGone: (name: string, then: () => void) => void;
}

const localStore: Storage = {
  read: readLocal,
  write: writeLocal,
  listen: (f) => {
    if (typeof window === "undefined") return;
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === KEY) f();
    });
  },
};

/** Web Locks; without them (an old browser) a text is taken over at once, as before. */
function lockOwners(): Owners {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return { hold: () => {}, whenGone: (_name, then) => then() };
  return {
    hold: (name) => void locks.request(name, () => new Promise<void>(() => {})),
    whenGone: (name, then) =>
      void locks.request(name, () => {
        then();
      }),
  };
}

interface Options {
  storage?: Storage;
  owners?: Owners;
  /** How long one run may take, the learner's check of the words not counted. */
  limitMs?: number;
}

export function createTextImports({
  storage = localStore,
  owners = lockOwners(),
  limitMs = LIMIT_MS,
}: Options = {}) {
  const me = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  owners.hold(lockName(me));
  let jobs: Stored[] = load();
  let view: TextImport[] = [];
  // The inputs (files too), errors and checks of this visit; only `jobs` is stored.
  const inputs = new Map<string, ImportInput>();
  const causes = new Map<string, unknown>();
  const reviews = new Map<string, { doc: OcrReviewDoc; answer: (text: string | null) => void }>();
  // How to stop each text this tab runs.
  const stops = new Map<string, (why: "cancel") => void>();
  const listeners = new Set<() => void>();
  // Owners whose texts this tab takes over once they are gone.
  const watched = new Set<string>();
  let resumer:
    { go: ImportRun; onDone: (textId: string) => void; onFailed: (e: unknown) => void } | undefined;
  let seq = 0;

  function load(): Stored[] {
    try {
      const v: unknown = JSON.parse(storage.read(KEY) ?? "[]");
      return Array.isArray(v) ? v.map(valid).filter((j): j is Stored => j !== null) : [];
    } catch {
      // a corrupt list: nothing to show
      return [];
    }
  }

  function readInput(id: string): KeptInput | undefined {
    try {
      return validInput(JSON.parse(storage.read(inputKey(id)) ?? "null"));
    } catch {
      // a corrupt input: it cannot be prepared again
      return undefined;
    }
  }

  function publish() {
    view = jobs.map((j) => {
      const r = reviews.get(j.id);
      return {
        id: j.id,
        title: j.title,
        kind: j.kind,
        state: j.state,
        steps: j.steps,
        ...(j.error === undefined ? {} : { error: j.error }),
        startedAt: j.startedAt,
        canRetry: inputs.has(j.id) || storage.read(inputKey(j.id)) !== null,
        ...(r ? { review: r.doc } : {}),
      };
    });
    for (const l of listeners) l();
  }

  /** Change the list as it is stored now (another tab may have written it). */
  function edit(f: (all: Stored[]) => Stored[]) {
    jobs = f(load());
    storage.write(KEY, jobs.length ? JSON.stringify(jobs) : null);
    publish();
  }

  function update(id: string, f: (j: Stored) => Stored) {
    edit((all) => all.map((j) => (j.id === id ? f(j) : j)));
  }

  /** Another tab wrote the list: show it, and stop the texts it removed (Cancel there). */
  function refresh() {
    jobs = load();
    for (const [id, stop] of stops) if (!jobs.some((j) => j.id === id)) stop("cancel");
    publish();
    if (resumer) watch();
  }
  storage.listen?.(refresh);
  publish();

  function remove(id: string) {
    stops.get(id)?.("cancel");
    edit((all) => all.filter((j) => j.id !== id));
    storage.write(inputKey(id), null);
    inputs.delete(id);
    causes.delete(id);
  }

  function fail(id: string, e: unknown) {
    causes.set(id, e);
    update(id, (j) => ({ ...j, state: "failed", error: errorText(e) }));
  }

  async function run(id: string, input: ImportInput, go: ImportRun): Promise<string> {
    const ctl = new AbortController();
    let stopped: "cancel" | "time" | undefined;
    let saved = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const tooLong = new Error(IMPORT_TOO_LONG);
    const stop = (why: "cancel" | "time") => {
      if (stopped || saved) return;
      stopped = why;
      clearTimeout(timer);
      ctl.abort();
      reviews.get(id)?.answer(null);
      if (why === "time") fail(id, tooLong);
    };
    const clock = () => {
      clearTimeout(timer);
      timer = setTimeout(() => stop("time"), limitMs);
    };
    stops.set(id, stop);
    clock();
    try {
      const textId = await go(input, {
        onProgress: (step) => {
          if (!stopped) update(id, (j) => ({ ...j, steps: [...j.steps, step] }));
        },
        onSaved: (textId) => {
          saved = true;
          clearTimeout(timer);
          update(id, (j) => ({ ...j, textId }));
        },
        review: (doc) =>
          new Promise((resolve) => {
            if (stopped) return resolve(null);
            clearTimeout(timer);
            reviews.set(id, {
              doc,
              answer: (text) => {
                reviews.delete(id);
                if (!stopped) clock();
                publish();
                resolve(text);
              },
            });
            publish();
          }),
        signal: ctl.signal,
      });
      remove(id);
      return textId;
    } catch (e) {
      if (stopped === "time") throw tooLong;
      if (stopped === "cancel" || e instanceof ImportCancelledError) {
        remove(id);
        throw e instanceof ImportCancelledError ? e : new ImportCancelledError();
      }
      fail(id, e);
      throw e;
    } finally {
      clearTimeout(timer);
      if (stops.get(id) === stop) stops.delete(id);
    }
  }

  /** Take over the texts of a tab that is gone. */
  function adopt(owner: string) {
    const r = resumer;
    if (!r) return;
    for (const j of load()) {
      if (j.owner !== owner || j.state !== "preparing") continue;
      if (j.textId) {
        // Saved before the tab closed: it is in Your texts already.
        const textId = j.textId;
        remove(j.id);
        r.onDone(textId);
        continue;
      }
      const input = readInput(j.id);
      if (input) {
        update(j.id, (x) => ({ ...x, owner: me, steps: [] }));
        run(j.id, input, r.go).then(r.onDone, r.onFailed);
      } else update(j.id, (x) => ({ ...x, owner: me, state: "failed", error: IMPORT_STOPPED }));
    }
  }

  /** Wait for each other tab with texts being prepared to close. */
  function watch() {
    for (const j of jobs) {
      if (j.state !== "preparing" || j.owner === me || watched.has(j.owner)) continue;
      const owner = j.owner;
      watched.add(owner);
      owners.whenGone(lockName(owner), () => {
        watched.delete(owner);
        adopt(owner);
      });
    }
  }

  return {
    list: (): TextImport[] => view,
    /** The error a failed import ended with, while this visit lasts. */
    cause: (id: string): unknown => causes.get(id),
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /**
     * Start an import; `done` settles as the import does. A failed try of the same text is
     * dropped, since this one replaces it.
     */
    start(input: ImportInput, go: ImportRun): { id: string; done: Promise<string> } {
      for (const j of load()) {
        const before = j.state === "failed" ? (inputs.get(j.id) ?? readInput(j.id)) : undefined;
        if (before && same(before, input)) remove(j.id);
      }
      const id = `imp-${Date.now().toString(36)}-${(seq++).toString(36)}`;
      const k = kept(input);
      if (k) storage.write(inputKey(id), JSON.stringify(k));
      inputs.set(id, input);
      edit((all) => [
        ...all,
        {
          id,
          title: titleOf(input),
          kind: input.kind,
          state: "preparing",
          steps: [],
          startedAt: Date.now(),
          owner: me,
        },
      ]);
      return { id, done: run(id, input, go) };
    },
    /** Prepare a failed text again from the start. */
    retry(id: string, go: ImportRun): Promise<string> {
      const input = inputs.get(id) ?? readInput(id);
      if (!input) return Promise.reject(new Error(IMPORT_STOPPED));
      update(id, (j) => {
        const next: Stored = { ...j, state: "preparing", steps: [], owner: me };
        delete next.error;
        return next;
      });
      causes.delete(id);
      return run(id, input, go);
    },
    /** Remove a failed text, or cancel one being prepared. */
    remove,
    /** The learner's checked text for a photo or scanned PDF (null: Cancel). */
    answer(id: string, text: string | null): void {
      reviews.get(id)?.answer(text);
    },
    /**
     * Once per visit: the texts that were being prepared when Vuurtoren closed, and later those
     * of other tabs as they close. A pasted text or a web link is prepared again; a file is
     * gone, so it is marked as stopped; a text already saved is only taken off the list.
     */
    resume(
      go: ImportRun,
      onDone: (textId: string) => void,
      onFailed: (e: unknown) => void = () => {},
    ): void {
      if (resumer) return;
      resumer = { go, onDone, onFailed };
      watch();
    },
  };
}

/** The texts being added on this device. */
export const textImports = createTextImports();

/** The texts being added, kept current. */
export function useTextImports(): TextImport[] {
  return useSyncExternalStore(textImports.subscribe, textImports.list, textImports.list);
}
