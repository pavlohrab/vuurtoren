/**
 * Texts being added: the import runs here, outside Add text, so leaving the page does not hide
 * it. Each one is listed while it is prepared (with the steps so far) and after it failed (with
 * the error), on Add text and in Your texts on Read, until it is ready or removed. The list is
 * kept in localStorage, so it is still there after a reload: a pasted text or a web link is
 * then prepared again, a PDF or a photo (its file is gone) is said to have stopped.
 */
import { useSyncExternalStore } from "react";
import { errorText } from "./errors.js";
import { ImportCancelledError } from "./ocrReview.js";
import type { ImportInput } from "./types.js";
import { readLocal, writeLocal } from "../storage/local.js";
import { titleFrom } from "./textTitle.js";

/** Runs one import (AppServices.importText with its options bound). */
export type ImportRun = (input: ImportInput, onProgress: (step: string) => void) => Promise<string>;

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
}

interface Stored extends Omit<TextImport, "canRetry"> {
  input?: KeptInput;
}

/** Said on a PDF or a photo that was being prepared when Vuurtoren closed. */
export const IMPORT_STOPPED = "Vuurtoren closed before this text was ready. Add it again.";

const KEY = "vuurtoren-text-imports";

/** The title the text will get, for the list. */
function titleOf(input: ImportInput): string {
  if (input.kind === "url") return input.url;
  if ("file" in input) return input.title?.trim() || input.file.name;
  return input.title?.trim() || titleFrom(input.content);
}

function kept(input: ImportInput): KeptInput | undefined {
  return input.kind === "paste" || input.kind === "url" ? input : undefined;
}

interface Storage {
  read: (key: string) => string | null;
  write: (key: string, value: string | null) => void;
}

export function createTextImports(storage: Storage = { read: readLocal, write: writeLocal }) {
  let jobs: Stored[] = load();
  let view: TextImport[] = [];
  // The inputs (files too) and errors of this visit; only `jobs` is stored.
  const inputs = new Map<string, ImportInput>();
  const causes = new Map<string, unknown>();
  const listeners = new Set<() => void>();
  let resumed = false;
  let seq = 0;

  function load(): Stored[] {
    try {
      const v: unknown = JSON.parse(storage.read(KEY) ?? "[]");
      return Array.isArray(v) ? (v as Stored[]) : [];
    } catch {
      // a corrupt list: nothing to show
      return [];
    }
  }

  function changed() {
    storage.write(KEY, jobs.length ? JSON.stringify(jobs) : null);
    view = jobs.map(({ input, ...j }) => ({
      ...j,
      canRetry: inputs.has(j.id) || input !== undefined,
    }));
    for (const l of listeners) l();
  }
  changed();

  function update(id: string, f: (j: Stored) => Stored) {
    jobs = jobs.map((j) => (j.id === id ? f(j) : j));
    changed();
  }

  function remove(id: string) {
    jobs = jobs.filter((j) => j.id !== id);
    inputs.delete(id);
    causes.delete(id);
    changed();
  }

  async function run(id: string, input: ImportInput, go: ImportRun): Promise<string> {
    try {
      const textId = await go(input, (step) =>
        update(id, (j) => ({ ...j, steps: [...j.steps, step] })),
      );
      remove(id);
      return textId;
    } catch (e) {
      if (e instanceof ImportCancelledError) remove(id);
      else {
        causes.set(id, e);
        update(id, (j) => ({ ...j, state: "failed", error: errorText(e) }));
      }
      throw e;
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
    /** Start an import; `done` settles as the import does. */
    start(input: ImportInput, go: ImportRun): { id: string; done: Promise<string> } {
      const id = `imp-${Date.now().toString(36)}-${(seq++).toString(36)}`;
      const k = kept(input);
      jobs = [
        ...jobs,
        {
          id,
          title: titleOf(input),
          kind: input.kind,
          state: "preparing",
          steps: [],
          startedAt: Date.now(),
          ...(k ? { input: k } : {}),
        },
      ];
      inputs.set(id, input);
      changed();
      return { id, done: run(id, input, go) };
    },
    /** Prepare a failed text again from the start. */
    retry(id: string, go: ImportRun): Promise<string> {
      const input = inputs.get(id) ?? jobs.find((j) => j.id === id)?.input;
      if (!input) return Promise.reject(new Error(IMPORT_STOPPED));
      update(id, (j) => {
        const next: Stored = { ...j, state: "preparing", steps: [] };
        delete next.error;
        return next;
      });
      causes.delete(id);
      return run(id, input, go);
    },
    remove,
    /**
     * Once per visit: the texts that were being prepared when Vuurtoren closed. A pasted text or
     * a web link is prepared again; a file is gone, so it is marked as stopped.
     */
    resume(go: ImportRun, onDone: (textId: string) => void): void {
      if (resumed) return;
      resumed = true;
      for (const j of jobs) {
        if (j.state !== "preparing" || inputs.has(j.id)) continue;
        if (j.input) {
          const input = j.input;
          update(j.id, (x) => ({ ...x, steps: [] }));
          run(j.id, input, go).then(onDone, () => {});
        } else update(j.id, (x) => ({ ...x, state: "failed", error: IMPORT_STOPPED }));
      }
    },
  };
}

/** The texts being added on this device. */
export const textImports = createTextImports();

/** The texts being added, kept current. */
export function useTextImports(): TextImport[] {
  return useSyncExternalStore(textImports.subscribe, textImports.list, textImports.list);
}
