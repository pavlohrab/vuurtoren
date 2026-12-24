/**
 * Texts being added: the import runs here, outside Add text, so leaving the page does not hide
 * it. Each one is listed while it is prepared (with the steps so far) and after it failed (with
 * the error), on Add text and in Your texts on Read, until it is ready or removed. The list is
 * kept in localStorage, so it is still there after a reload: a pasted text or a web link is
 * then prepared again, a PDF or a photo (its file is gone) is said to have stopped.
 *
 * Each text belongs to the tab that runs it. A tab holds a Web Lock for as long as it is open,
 * and another tab takes a text over only once that lock is free (the tab was closed or
 * reloaded). Without Web Locks, a tab marks its texts as seen every few seconds, and another tab
 * takes a text over only once it has not been seen for three times that long.
 *
 * The list in this tab is what it shows; localStorage is a copy of it that other tabs read and
 * that outlives a reload. Every write merges in what other tabs stored, so tabs keep each other's
 * texts, and a write that fails (storage full or blocked) loses nothing in this tab.
 */
import { useSyncExternalStore } from "react";
import { errorText } from "./errors.js";
import {
  type CheckedRead,
  type CheckedText,
  ImportCancelledError,
  type OcrReviewDoc,
  ScanKeptError,
} from "./ocrReview.js";
import type { ImportInput } from "./types.js";
import { readLocal } from "../storage/local.js";
import { titleFrom } from "./textTitle.js";

/** What an import is given by the list it runs in. */
export interface ImportHooks {
  onProgress: (step: string) => void;
  /** The text is saved: from here on it is never added again (also not after a reload). */
  onSaved: (textId: string) => void;
  /** A photo or scanned PDF waits here until the learner has checked its words. */
  review: (doc: OcrReviewDoc) => Promise<CheckedText | null>;
  /** The checked text, kept with the input so that Try again reads and asks nothing again. */
  onChecked: (read: CheckedRead) => void;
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
  /** Saved to Your texts already, and being finished (a cover): too late to cancel, only Remove. */
  saved: boolean;
  /** The id of the saved text. */
  textId?: string;
  startedAt: number;
  /** The recognized text waiting for the learner to check it (in the tab that runs it). */
  review?: OcrReviewDoc;
}

interface Stored extends Omit<TextImport, "canRetry" | "review" | "saved"> {
  /** The tab that runs it. */
  owner: string;
  /** Set once the text is saved. */
  textId?: string;
  /** A scan's id on the phone, so its photos can be deleted if the app closed before. */
  scan?: string;
  /** When its tab last said it is still open (without Web Locks). */
  seenAt?: number;
}

/** Said on a PDF or a photo that was being prepared when Vuurtoren closed. */
export const IMPORT_STOPPED = "Vuurtoren closed before this text was ready. Add it again.";

/** Said on a text that was still not ready after LIMIT_MS. */
export const IMPORT_TOO_LONG =
  "Preparing this text took more than an hour, so Vuurtoren stopped it.";

const LIMIT_MS = 60 * 60 * 1000;
/** How long a saved text may take to finish (a cover) before it is taken as done. */
const SAVED_LIMIT_MS = 5 * 60 * 1000;
const HEARTBEAT_MS = 5000;

const KEY = "vuurtoren-text-imports";
/** A pasted text or a web link, kept once per text (the list is rewritten on every step). */
const inputKey = (id: string) => `${KEY}:${id}`;
const lockName = (owner: string) => `vuurtoren-text-import:${owner}`;

const KINDS = new Set<string>(["paste", "talk", "url", "pdf", "image", "scan"]);

/** The title of scanned pages without one, as the import gives it. */
const SCAN_TITLE = "Scanned pages";

/** The title the text will get, for the list. */
function titleOf(input: ImportInput): string {
  if (input.kind === "url") return input.title?.trim() || input.url;
  if (input.kind === "scan") return input.title?.trim() || SCAN_TITLE;
  if ("file" in input) return input.title?.trim() || input.file.name;
  return input.title?.trim() || titleFrom(input.content);
}

function kept(input: ImportInput): KeptInput | undefined {
  return input.kind === "paste" || input.kind === "url" ? input : undefined;
}

/** The same text, added again. */
function same(a: ImportInput, b: ImportInput): boolean {
  if (a.kind === "url" && b.kind === "url") return a.url.trim() === b.url.trim();
  if (a.kind === "scan" && b.kind === "scan") return a.scan.id === b.scan.id;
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
    ...(typeof o["scan"] === "string" ? { scan: o["scan"] } : {}),
    ...(typeof o["seenAt"] === "number" ? { seenAt: o["seenAt"] } : {}),
  };
}

function validInput(v: unknown): KeptInput | undefined {
  if (!v || typeof v !== "object") return undefined;
  const o = v as Record<string, unknown>;
  if (o["kind"] === "url" && typeof o["url"] === "string")
    return {
      kind: "url",
      url: o["url"],
      ...(typeof o["title"] === "string" ? { title: o["title"] } : {}),
    };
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
  /** Throws when the value could not be stored. */
  write: (key: string, value: string | null) => void;
  /** Every stored key. */
  keys?: () => string[];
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
  write: (key, value) => {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  },
  keys: () => {
    try {
      return Object.keys(localStorage);
    } catch {
      // storage blocked: nothing stored
      return [];
    }
  },
  listen: (f) => {
    if (typeof window === "undefined") return;
    window.addEventListener("storage", (e) => {
      if (e.key === null || e.key === KEY) f();
    });
  },
};

/** Web Locks, or null without them (an old browser): then the texts carry a heartbeat. */
function lockOwners(): Owners | null {
  const locks = typeof navigator === "undefined" ? undefined : navigator.locks;
  if (!locks) return null;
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
  /** Null: no Web Locks, so each tab marks its texts as seen every `heartbeatMs`. */
  owners?: Owners | null;
  heartbeatMs?: number;
  /** How long one run may take, the learner's check of the words not counted. */
  limitMs?: number;
  /** How long the run may go on once the text is saved. */
  savedLimitMs?: number;
}

export function createTextImports({
  storage = localStore,
  owners = lockOwners(),
  limitMs = LIMIT_MS,
  savedLimitMs = SAVED_LIMIT_MS,
  heartbeatMs = HEARTBEAT_MS,
}: Options = {}) {
  const me = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  owners?.hold(lockName(me));
  let jobs: Stored[] = load();
  let view: TextImport[] = [];
  // Saved texts that left the list, kept until Library's list of texts has been read.
  let landed: TextImport[] = [];
  // Whether the last write of the list got through, so the stored list holds this tab's texts.
  let synced = true;
  // Texts removed in this tab, kept out even while the stored list still has them.
  const gone = new Set<string>();
  let beat: ReturnType<typeof setInterval> | undefined;
  dropOrphans();
  // The inputs (files too), errors and checks of this visit; only `jobs` is stored.
  const inputs = new Map<string, ImportInput>();
  const causes = new Map<string, unknown>();
  const reviews = new Map<
    string,
    { doc: OcrReviewDoc; answer: (checked: CheckedText | null) => void }
  >();
  // How to stop each text this tab runs.
  const stops = new Map<string, (why: "cancel") => void>();
  const listeners = new Set<() => void>();
  // Owners whose texts this tab takes over once they are gone.
  const watched = new Set<string>();
  let resumer:
    | {
        go: ImportRun;
        onDone: (textId: string, added: ImportInput | { title: string }) => void;
        onFailed: (e: unknown) => void;
        discardScan: (scanId: string) => void;
      }
    | undefined;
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

  /** Store a value; false when storage is full or blocked. */
  function put(key: string, value: string | null): boolean {
    try {
      storage.write(key, value);
      return true;
    } catch {
      // storage full or blocked: this tab keeps the value for this visit
      return false;
    }
  }

  /** Remove the stored inputs of texts that are not on the list (an entry that could not be read). */
  function dropOrphans() {
    const ids = new Set(jobs.map((j) => j.id));
    for (const k of storage.keys?.() ?? [])
      if (k.startsWith(`${KEY}:`) && !ids.has(k.slice(KEY.length + 1))) put(k, null);
  }

  /**
   * The stored list with this tab's own texts as this tab has them. One of its texts missing
   * from a list it last stored was removed in another tab; missing after a failed write, it stays.
   */
  function merge(stored: Stored[]): Stored[] {
    const mine = new Map(jobs.filter((j) => j.owner === me).map((j) => [j.id, j]));
    const out: Stored[] = [];
    for (const s of stored) {
      if (gone.has(s.id)) continue;
      const m = mine.get(s.id);
      mine.delete(s.id);
      // Taken over in another tab (Try again there) once this tab's list was stored.
      if (m && (s.owner === me || !synced)) out.push(m);
      else if (s.owner !== me) out.push(s);
    }
    if (!synced) out.push(...mine.values());
    return out;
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
    const left = view.filter((v) => v.textId && !jobs.some((j) => j.id === v.id));
    if (left.length) landed = [...landed, ...left];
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
        saved: j.textId !== undefined,
        ...(j.textId === undefined ? {} : { textId: j.textId }),
        ...(r ? { review: r.doc } : {}),
      };
    });
    for (const l of listeners) l();
    pace();
  }

  const preparingHere = () => jobs.some((j) => j.owner === me && j.state === "preparing");

  /** Without Web Locks: beat while any text is being prepared, here or in another tab. */
  function pace() {
    if (owners !== null) return;
    const need = jobs.some((j) => j.state === "preparing");
    if (need && !beat)
      beat = setInterval(() => {
        if (preparingHere()) edit((all) => all);
        refresh();
      }, heartbeatMs);
    else if (!need && beat) {
      clearInterval(beat);
      beat = undefined;
    }
  }

  /** Change the list, with what other tabs stored merged in, and store it. */
  function edit(f: (all: Stored[]) => Stored[]) {
    jobs = f(merge(load()));
    if (owners === null) {
      const now = Date.now();
      jobs = jobs.map((j) =>
        j.owner === me && j.state === "preparing" ? { ...j, seenAt: now } : j,
      );
    }
    synced = put(KEY, jobs.length ? JSON.stringify(jobs) : null);
    publish();
  }

  function update(id: string, f: (j: Stored) => Stored) {
    edit((all) => all.map((j) => (j.id === id ? f(j) : j)));
  }

  /** Another tab wrote the list: show it, and stop the texts it removed (Cancel there). */
  function refresh() {
    jobs = merge(load());
    for (const [id, stop] of stops) if (!jobs.some((j) => j.id === id)) stop("cancel");
    publish();
    if (resumer) watch();
  }
  storage.listen?.(refresh);
  publish();

  function remove(id: string) {
    stops.get(id)?.("cancel");
    gone.add(id);
    edit((all) => all.filter((j) => j.id !== id));
    put(inputKey(id), null);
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
    // Settles the run once the text is saved and its last stage takes too long.
    let finish!: (textId: string) => void;
    const finished = new Promise<string>((resolve) => (finish = resolve));
    stops.set(id, stop);
    clock();
    try {
      const running = go(input, {
        onProgress: (step) => {
          if (!stopped) update(id, (j) => ({ ...j, steps: [...j.steps, step] }));
        },
        onChecked: (checked) => {
          if (stopped !== "cancel" && (input.kind === "scan" || "file" in input))
            inputs.set(id, { ...input, checked });
        },
        onSaved: (textId) => {
          saved = true;
          clearTimeout(timer);
          update(id, (j) => ({ ...j, textId }));
          // The text is in Your texts: a later stage that hangs does not keep it on the list.
          timer = setTimeout(() => {
            remove(id);
            finish(textId);
          }, savedLimitMs);
        },
        review: (doc) =>
          new Promise((resolve) => {
            if (stopped) return resolve(null);
            clearTimeout(timer);
            reviews.set(id, {
              doc,
              answer: (checked) => {
                reviews.delete(id);
                if (!stopped) clock();
                publish();
                resolve(checked);
              },
            });
            publish();
          }),
        signal: ctl.signal,
      });
      const textId = await Promise.race([running, finished]);
      // Cancelled before it was saved, but the run did not stop: it is not opened.
      const cancelled = stopped === "cancel";
      remove(id);
      if (cancelled) throw new ImportCancelledError();
      return textId;
    } catch (e) {
      if (stopped === "time") throw tooLong;
      // A scan saved on the phone for later is not a failed text: it waits under Saved scans.
      if (e instanceof ScanKeptError) {
        remove(id);
        throw e;
      }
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
    jobs = merge(load());
    for (const j of jobs) {
      if (j.owner !== owner || j.state !== "preparing") continue;
      const input = readInput(j.id);
      if (j.textId) {
        // Saved before the tab closed: it is in Your texts already, so a scan's photos go.
        const textId = j.textId;
        remove(j.id);
        // A scan job stored by an older version has no `scan`, and its input was never stored,
        // so its photos stay under Saved scans and could be added a second time.
        if (j.scan) r.discardScan(j.scan);
        r.onDone(textId, input ?? { title: j.title });
        continue;
      }
      // A scan not added yet waits under Saved scans, where Finish adds it.
      if (j.kind === "scan") {
        remove(j.id);
        continue;
      }
      if (input) {
        update(j.id, (x) => ({ ...x, owner: me, steps: [] }));
        run(j.id, input, r.go).then((textId) => r.onDone(textId, input), r.onFailed);
      } else update(j.id, (x) => ({ ...x, owner: me, state: "failed", error: IMPORT_STOPPED }));
    }
  }

  /** Wait for each other tab with texts being prepared to close. */
  function watch() {
    if (owners === null) {
      // No Web Locks: a tab is gone once its texts have not been seen for three heartbeats.
      const stale = Date.now() - 3 * heartbeatMs;
      const others = new Set(
        jobs
          .filter((j) => j.state === "preparing" && j.owner !== me && (j.seenAt ?? 0) <= stale)
          .map((j) => j.owner),
      );
      for (const owner of others) adopt(owner);
      return;
    }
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
    landed: (): TextImport[] => landed,
    /** The list of texts has been read since: the saved text needs no row any more. */
    settle(id: string): void {
      if (!landed.some((j) => j.id === id)) return;
      landed = landed.filter((j) => j.id !== id);
      publish();
    },
    /** What a text was added from, while this visit lasts (or kept for a pasted text or link). */
    input: (id: string): ImportInput | undefined => inputs.get(id) ?? readInput(id),
    /** The error a failed import ended with, while this visit lasts. */
    cause: (id: string): unknown => causes.get(id),
    subscribe(l: () => void): () => void {
      listeners.add(l);
      return () => listeners.delete(l);
    },
    /**
     * Start an import; `done` settles as the import does. A failed try of the same text is
     * dropped, since this one replaces it and goes on from its checked text, if it has one.
     */
    start(given: ImportInput, go: ImportRun): { id: string; done: Promise<string> } {
      let input = given;
      for (const j of jobs) {
        const before = j.state === "failed" ? (inputs.get(j.id) ?? readInput(j.id)) : undefined;
        if (!before || !same(before, given)) continue;
        // Its text was checked: kept, under the title typed now.
        if ("checked" in before && before.checked && (given.kind === "scan" || "file" in given)) {
          const title = given.title?.trim() || before.checked.title;
          input = { ...given, checked: { ...before.checked, title } };
        }
        remove(j.id);
      }
      const id = `imp-${Date.now().toString(36)}-${(seq++).toString(36)}`;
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
          ...(input.kind === "scan" ? { scan: input.scan.id } : {}),
        },
      ]);
      // Stored after the list, so a tab that clears inputs not on the list keeps it.
      const k = kept(input);
      if (k) put(inputKey(id), JSON.stringify(k));
      return { id, done: run(id, input, go) };
    },
    /** Prepare a failed text again from the start. */
    retry(id: string, go: ImportRun): Promise<string> {
      const input = inputs.get(id) ?? readInput(id);
      if (!input) return Promise.reject(new Error(IMPORT_STOPPED));
      // Pressed twice, or removed or added again meanwhile: only one of them adds the text.
      if (jobs.find((j) => j.id === id)?.state !== "failed")
        return Promise.reject(new ImportCancelledError());
      update(id, (j) => {
        const next: Stored = { ...j, state: "preparing", steps: [], owner: me };
        delete next.error;
        return next;
      });
      causes.delete(id);
      return run(id, input, go);
    },
    /**
     * Remove a failed text, or cancel one being prepared. A text saved already is only taken off
     * the list, and its run goes on, in this tab or another: it is in Your texts.
     */
    remove,
    /** The learner's checked text and headings for a photo or scanned PDF (null: Cancel). */
    answer(id: string, checked: CheckedText | null): void {
      reviews.get(id)?.answer(checked);
    },
    /**
     * Once per visit: the texts that were being prepared when Vuurtoren closed, and later those
     * of other tabs as they close. A pasted text or a web link is prepared again; a file is
     * gone, so it is marked as stopped; a scan waits under Saved scans; a text already saved is
     * only taken off the list (`discardScan`: a saved scan's photos leave the phone).
     */
    resume(
      go: ImportRun,
      onDone: (textId: string, added: ImportInput | { title: string }) => void,
      onFailed: (e: unknown) => void = () => {},
      discardScan: (scanId: string) => void = () => {},
    ): void {
      if (resumer) return;
      resumer = { go, onDone, onFailed, discardScan };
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

/** The saved texts whose row stays until the list of texts has them. */
export function useLandedTexts(): TextImport[] {
  return useSyncExternalStore(textImports.subscribe, textImports.landed, textImports.landed);
}
