/**
 * The browser's dictionary pack: a worker that downloads `dictionary-nl`, checks it against
 * packs.json (size and SHA-256), keeps the SQLite file in the browser's private storage
 * (OPFS, the opfs-sahpool VFS the library uses too) and answers lookups from it. One file, the
 * version in its name; installing a new version removes the old one.
 */
import sqlite3InitModule from "@sqlite.org/sqlite-wasm";
import { entryLookup, glossLookup, untarFile, type Query } from "./lookup.js";

export type DictRequest =
  | { id: number; op: "status" }
  | { id: number; op: "install"; url: string; sha256: string; size: number; version: string }
  | { id: number; op: "gloss"; words: string[] }
  | { id: number; op: "entry"; word: string; pos?: string }
  | { id: number; op: "remove" };

export type DictReply =
  | { id: number; ok: true; result: unknown }
  | { id: number; ok: false; error: string }
  | { id: number; progress: number };

type Sqlite3 = Awaited<ReturnType<typeof sqlite3InitModule>>;
type Pool = Awaited<ReturnType<Sqlite3["installOpfsSAHPoolVfs"]>>;
type Db = InstanceType<Pool["OpfsSAHPoolDb"]>;

const PREFIX = "/dictionary-nl-";

/**
 * The same options as the library's database (packages/db/src/web/open.ts): without them a start
 * while the page before still holds the files can delete the downloaded dictionary.
 */
const POOL = {
  name: "opfs-sahpool-dictionary",
  preserveOnInitFailure: true,
  forceReinitIfPreviouslyFailed: true,
};

let ready: Promise<{ pool: Pool | null }> | null = null;
let db: { path: string; handle: Db } | null = null;

function start(): Promise<{ pool: Pool | null }> {
  ready ??= (async () => {
    const sqlite3 = await sqlite3InitModule();
    try {
      return { pool: await sqlite3.installOpfsSAHPoolVfs(POOL) };
    } catch {
      // No private storage in this browser: no pack, meanings come from the server as before.
      return { pool: null };
    }
  })();
  return ready;
}

const installed = (pool: Pool): string | null =>
  pool.getFileNames().find((n) => n.startsWith(PREFIX)) ?? null;

function open(pool: Pool): Db | null {
  const path = installed(pool);
  if (!path) return null;
  if (db?.path === path) return db.handle;
  db?.handle.close();
  const handle = new pool.OpfsSAHPoolDb(path);
  db = { path, handle };
  return handle;
}

const query =
  (d: Db): Query =>
  (sql, params) =>
    d.exec({ sql, bind: params, rowMode: "object", returnValue: "resultRows" }) as Record<
      string,
      unknown
    >[];

const hex = (buf: ArrayBuffer) =>
  [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");

async function download(
  url: string,
  size: number,
  onProgress: (n: number) => void,
): Promise<Uint8Array> {
  const res = await fetch(url, { cache: "no-store" });
  if (!res.ok || !res.body)
    throw new Error(`The download server returned an error (${res.status}).`);
  const out = new Uint8Array(size);
  let got = 0;
  let told = 0;
  const reader = res.body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (got + value.length > size) throw new Error("The download is bigger than it should be.");
    out.set(value, got);
    got += value.length;
    if (got - told > 256 * 1024) {
      told = got;
      onProgress(got);
    }
  }
  if (got !== size) throw new Error("The download stopped before the end.");
  onProgress(got);
  return out;
}

async function gunzip(gz: Uint8Array): Promise<Uint8Array> {
  const stream = new Blob([gz as BlobPart]).stream().pipeThrough(new DecompressionStream("gzip"));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

async function handle(req: DictRequest, progress: (n: number) => void): Promise<unknown> {
  const { pool } = await start();
  switch (req.op) {
    case "status": {
      const path = pool ? installed(pool) : null;
      const d = pool && path ? open(pool) : null;
      const bytes = d
        ? Number(
            (
              d.exec({
                sql: "SELECT page_count * page_size AS n FROM pragma_page_count, pragma_page_size",
                rowMode: "object",
                returnValue: "resultRows",
              }) as { n: number }[]
            )[0]?.n ?? 0,
          )
        : 0;
      return {
        available: !!pool,
        installed: !!path,
        version: path ? path.slice(PREFIX.length).replace(/\.sqlite$/, "") : null,
        bytes,
      };
    }
    case "install": {
      if (!pool) throw new Error("This browser can't keep files for the app.");
      const gz = await download(req.url, req.size, progress);
      const sum = hex(await crypto.subtle.digest("SHA-256", gz as BufferSource));
      if (sum !== req.sha256) throw new Error("The download is damaged (its checksum differs).");
      const file = untarFile(await gunzip(gz), ".sqlite");
      if (!file) throw new Error("The download holds no dictionary.");
      const path = `${PREFIX}${req.version}.sqlite`;
      db?.handle.close();
      db = null;
      await pool.importDb(path, file);
      for (const old of pool.getFileNames())
        if (old.startsWith(PREFIX) && old !== path) pool.unlink(old);
      // A file that is not the dictionary counts as none.
      const d = open(pool);
      d?.exec("SELECT pos, article, glosses FROM entries LIMIT 1");
      return true;
    }
    case "gloss": {
      const d = pool ? open(pool) : null;
      return d ? glossLookup(query(d), req.words) : null;
    }
    case "entry": {
      const d = pool ? open(pool) : null;
      return d ? entryLookup(query(d), req.word, req.pos) : null;
    }
    case "remove": {
      db?.handle.close();
      db = null;
      if (pool) for (const n of pool.getFileNames()) if (n.startsWith(PREFIX)) pool.unlink(n);
      return true;
    }
  }
}

const scope = self as unknown as {
  postMessage(msg: DictReply): void;
  onmessage: ((ev: MessageEvent<DictRequest>) => void) | null;
};
scope.onmessage = (ev) => {
  const req = ev.data;
  handle(req, (n) => scope.postMessage({ id: req.id, progress: n })).then(
    (result) => scope.postMessage({ id: req.id, ok: true, result }),
    (e: unknown) =>
      scope.postMessage({
        id: req.id,
        ok: false,
        error: e instanceof Error ? e.message : String(e),
      }),
  );
};
