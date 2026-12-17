import { describe, expect, it } from "vitest";
import { ImportCancelledError } from "./ocrReview.js";
import { IMPORT_STOPPED, createTextImports, type ImportRun } from "./textImports.js";

/** A storage that outlives one store, as localStorage outlives a reload. */
function memory() {
  const m = new Map<string, string>();
  return {
    read: (k: string) => m.get(k) ?? null,
    write: (k: string, v: string | null) => (v === null ? m.delete(k) : m.set(k, v)),
  };
}

/** A run the test finishes by hand, with the progress callback it was given. */
function manual() {
  let resolve!: (id: string) => void;
  let reject!: (e: unknown) => void;
  let progress!: (m: string) => void;
  const run: ImportRun = (_input, onProgress) => {
    progress = onProgress;
    return new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  };
  return {
    run,
    resolve: (id: string) => resolve(id),
    reject: (e: unknown) => reject(e),
    progress: (m: string) => progress(m),
  };
}

const paste = { kind: "paste" as const, content: "De buurvrouw koopt verse kaas op de markt." };

describe("text imports", () => {
  it("lists a text being prepared with its steps until it is ready", async () => {
    const jobs = createTextImports(memory());
    const r = manual();
    const { done } = jobs.start(paste, r.run);
    expect(jobs.list()).toMatchObject([
      { state: "preparing", title: "De buurvrouw koopt verse kaas op de markt.", steps: [] },
    ]);
    r.progress("Analyzing the text…");
    expect(jobs.list()[0]!.steps).toEqual(["Analyzing the text…"]);
    r.resolve("t1");
    await expect(done).resolves.toBe("t1");
    expect(jobs.list()).toEqual([]);
  });

  it("keeps a failed text with its error until it is removed", async () => {
    const jobs = createTextImports(memory());
    const r = manual();
    const { id, done } = jobs.start(paste, r.run);
    r.reject(new Error("The server that prepares texts returned an incomplete text analysis."));
    await expect(done).rejects.toThrow();
    expect(jobs.list()).toMatchObject([{ id, state: "failed" }]);
    expect(jobs.list()[0]!.error).toMatch(/incomplete text analysis/);
    jobs.remove(id);
    expect(jobs.list()).toEqual([]);
  });

  it("tries a failed text again", async () => {
    const jobs = createTextImports(memory());
    const first = manual();
    const { id, done } = jobs.start(paste, first.run);
    first.reject(new Error("offline"));
    await done.catch(() => {});
    const second = manual();
    const again = jobs.retry(id, second.run);
    expect(jobs.list()).toMatchObject([{ id, state: "preparing", steps: [] }]);
    second.resolve("t2");
    await expect(again).resolves.toBe("t2");
    expect(jobs.list()).toEqual([]);
  });

  it("drops a cancelled import without an error", async () => {
    const jobs = createTextImports(memory());
    const r = manual();
    const { done } = jobs.start(paste, r.run);
    r.reject(new ImportCancelledError());
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
    expect(jobs.list()).toEqual([]);
  });

  it("after a reload, goes on preparing a pasted text", async () => {
    const storage = memory();
    createTextImports(storage).start(paste, manual().run);
    const reloaded = createTextImports(storage);
    expect(reloaded.list()).toMatchObject([{ state: "preparing" }]);
    const r = manual();
    const finished: string[] = [];
    reloaded.resume(r.run, (id) => finished.push(id));
    r.resolve("t3");
    await Promise.resolve();
    await Promise.resolve();
    expect(finished).toEqual(["t3"]);
    expect(reloaded.list()).toEqual([]);
  });

  it("after a reload, says a PDF stopped, since its file is gone", () => {
    const storage = memory();
    const file = new File(["%PDF"], "krant.pdf", { type: "application/pdf" });
    createTextImports(storage).start({ kind: "pdf", file }, manual().run);
    const reloaded = createTextImports(storage);
    reloaded.resume(manual().run, () => {});
    expect(reloaded.list()).toMatchObject([
      { state: "failed", title: "krant.pdf", error: IMPORT_STOPPED, canRetry: false },
    ]);
  });
});
