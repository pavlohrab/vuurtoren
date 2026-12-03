/**
 * The dictionary pack in a browser (BD2, BD3): what the phone app's `bridge.dictionary` does
 * (`dictionary.rs`), for app.vuurtoren.app and an iPhone on the Home Screen. The pack comes
 * from the data host (data.vuurtoren.app allows other sites), checked against packs.json, and
 * stays in the browser's private storage; a worker reads it.
 */
import type { EntryResult } from "@app/nlp-client";
import manifest from "../../../../server/nlp/src/vuurtoren_nlp/packs.json";
import type { DictReply, DictRequest } from "./dictionary.worker.js";
import type { GlossEntry } from "./lookup.js";

/** Where the published packs are (`packs-<version>/<name>-<version>.tar.gz`). */
const DATA_HOST =
  (import.meta.env["VITE_DATA_URL"] as string | undefined) ?? "https://data.vuurtoren.app";

/** The pack this build wants, from the language server's manifest. */
function wantedPack(): { version: string; sha256: string; size: number; url: string } {
  const p = (
    manifest as { packs: Record<string, { version: string; sha256: string; size: number }> }
  ).packs["dictionary-nl"]!;
  return { ...p, url: `${DATA_HOST}/packs-${p.version}/dictionary-nl-${p.version}.tar.gz` };
}

interface PackStatus {
  installed: boolean;
  bytes: number;
  download: number;
  downloading?: boolean;
  received?: number;
}

/** The same shape as the phone app's `bridge.dictionary`. */
export interface BrowserDictionary {
  status(): Promise<PackStatus>;
  gloss(words: string[]): Promise<Record<string, GlossEntry[]> | null>;
  entry(word: string, pos?: string): Promise<EntryResult | null>;
  install(from?: unknown): Promise<"release">;
  remove(): Promise<void>;
}

/** A request without its id (the id is added when it is sent). */
type Ask = DictRequest extends infer R ? (R extends { id: number } ? Omit<R, "id"> : never) : never;

function createBrowserDictionary(): BrowserDictionary {
  let worker: Worker | null = null;
  let next = 1;
  const waiting = new Map<
    number,
    { ok: (v: unknown) => void; fail: (e: Error) => void; progress?: (n: number) => void }
  >();
  let downloading = false;
  let received = 0;

  const ask = <T>(req: Ask, progress?: (n: number) => void): Promise<T> => {
    if (!worker) {
      worker = new Worker(new URL("./dictionary.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = (ev: MessageEvent<DictReply>) => {
        const w = waiting.get(ev.data.id);
        if (!w) return;
        if ("progress" in ev.data) return w.progress?.(ev.data.progress);
        waiting.delete(ev.data.id);
        if (ev.data.ok) w.ok(ev.data.result);
        else w.fail(new Error(ev.data.error));
      };
    }
    const id = next++;
    return new Promise<T>((ok, fail) => {
      waiting.set(id, { ok: ok as (v: unknown) => void, fail, ...(progress ? { progress } : {}) });
      worker!.postMessage({ ...req, id } as DictRequest);
    });
  };

  return {
    async status() {
      const s = await ask<{ installed: boolean; bytes: number; version: string | null }>({
        op: "status",
      });
      const wanted = wantedPack();
      // An older version keeps working until the new one is here.
      return {
        installed: s.installed && s.version === wanted.version,
        bytes: s.bytes,
        download: wanted.size,
        ...(downloading ? { downloading, received } : {}),
      };
    },
    gloss: (words) => ask({ op: "gloss", words }),
    entry: (word, pos) => ask({ op: "entry", word, ...(pos ? { pos } : {}) }),
    async install() {
      if (downloading) throw new Error("The dictionary is already downloading.");
      const w = wantedPack();
      downloading = true;
      received = 0;
      try {
        await ask(
          { op: "install", url: w.url, sha256: w.sha256, size: w.size, version: w.version },
          (n) => (received = n),
        );
        return "release";
      } finally {
        downloading = false;
      }
    },
    remove: () => ask({ op: "remove" }),
  };
}

let shared: BrowserDictionary | null | undefined;

/**
 * The browser's dictionary, or null where it can't be kept (no private storage) or isn't
 * needed (the phone and computer apps have their own).
 */
export function browserDictionary(): BrowserDictionary | null {
  if (shared !== undefined) return shared;
  const can =
    typeof window !== "undefined" &&
    typeof Worker !== "undefined" &&
    typeof navigator.storage?.getDirectory === "function" &&
    typeof DecompressionStream !== "undefined" &&
    !window.__VUURTOREN_DESKTOP__;
  shared = can ? createBrowserDictionary() : null;
  return shared;
}
