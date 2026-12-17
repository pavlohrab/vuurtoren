import { afterEach, describe, expect, it, vi } from "vitest";
import { ImportCancelledError, type OcrReviewDoc } from "./ocrReview.js";
import {
  IMPORT_STOPPED,
  IMPORT_TOO_LONG,
  type ImportHooks,
  type ImportRun,
  type Owners,
  createTextImports,
} from "./textImports.js";

/** A storage that outlives one store, as localStorage outlives a reload. */
function memory() {
  const m = new Map<string, string>();
  return {
    m,
    read: (k: string) => m.get(k) ?? null,
    write: (k: string, v: string | null) => void (v === null ? m.delete(k) : m.set(k, v)),
  };
}

/**
 * Open tabs, as Web Locks see them: a store holds its name while it lives; `close` ends one and
 * lets those waiting for it go on.
 */
function tabs() {
  const held = new Set<string>();
  const waiting = new Map<string, (() => void)[]>();
  const owners: Owners = {
    hold: (name) => void held.add(name),
    whenGone: (name, then) => {
      if (!held.has(name)) return then();
      waiting.set(name, [...(waiting.get(name) ?? []), then]);
    },
  };
  return {
    owners,
    held,
    /** Close every tab holding a name (a reload or a closed tab). */
    closeAll() {
      const names = [...held];
      held.clear();
      for (const n of names) for (const f of waiting.get(n) ?? []) f();
    },
    close(name: string) {
      held.delete(name);
      for (const f of waiting.get(name) ?? []) f();
      waiting.delete(name);
    },
  };
}

/** A run the test finishes by hand, with the hooks it was given. */
function manual() {
  let resolve!: (id: string) => void;
  let reject!: (e: unknown) => void;
  let hooks!: ImportHooks;
  let calls = 0;
  const run: ImportRun = (_input, h) => {
    calls++;
    hooks = h;
    return new Promise<string>((res, rej) => {
      resolve = res;
      reject = rej;
    });
  };
  return {
    run,
    calls: () => calls,
    hooks: () => hooks,
    resolve: (id: string) => resolve(id),
    reject: (e: unknown) => reject(e),
    progress: (m: string) => hooks.onProgress(m),
  };
}

const flush = () => new Promise((r) => setTimeout(r, 0));

const paste = { kind: "paste" as const, content: "De buurvrouw koopt verse kaas op de markt." };

afterEach(() => {
  vi.useRealTimers();
});

describe("text imports", () => {
  it("lists a text being prepared with its steps until it is ready", async () => {
    const jobs = createTextImports({ storage: memory() });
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
    const jobs = createTextImports({ storage: memory() });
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
    const jobs = createTextImports({ storage: memory() });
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
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { done } = jobs.start(paste, r.run);
    r.reject(new ImportCancelledError());
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
    expect(jobs.list()).toEqual([]);
  });

  it("after a reload, goes on preparing a pasted text", async () => {
    const storage = memory();
    const t = tabs();
    createTextImports({ storage, owners: t.owners }).start(paste, manual().run);
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    expect(reloaded.list()).toMatchObject([{ state: "preparing" }]);
    const r = manual();
    const finished: string[] = [];
    reloaded.resume(r.run, (id) => finished.push(id));
    r.resolve("t3");
    await flush();
    expect(finished).toEqual(["t3"]);
    expect(reloaded.list()).toEqual([]);
  });

  it("after a reload, says a PDF stopped, since its file is gone", () => {
    const storage = memory();
    const t = tabs();
    const file = new File(["%PDF"], "krant.pdf", { type: "application/pdf" });
    createTextImports({ storage, owners: t.owners }).start({ kind: "pdf", file }, manual().run);
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    reloaded.resume(manual().run, () => {});
    expect(reloaded.list()).toMatchObject([
      { state: "failed", title: "krant.pdf", error: IMPORT_STOPPED, canRetry: false },
    ]);
  });

  it("after a reload, does not add a text again that was already saved", async () => {
    const storage = memory();
    const t = tabs();
    const first = manual();
    createTextImports({ storage, owners: t.owners }).start(paste, first.run);
    first.hooks().onSaved("t4");
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    const again = manual();
    const finished: string[] = [];
    reloaded.resume(again.run, (id) => finished.push(id));
    await flush();
    expect(again.calls()).toBe(0);
    expect(finished).toEqual(["t4"]);
    expect(reloaded.list()).toEqual([]);
  });

  it("does not run a text that another open tab is preparing, and runs it once that tab is closed", async () => {
    const storage = memory();
    const t = tabs();
    const a = createTextImports({ storage, owners: t.owners });
    const aRun = manual();
    a.start(paste, aRun.run);
    const [aName] = [...t.held];
    const b = createTextImports({ storage, owners: t.owners });
    const bRun = manual();
    b.resume(bRun.run, () => {});
    expect(bRun.calls()).toBe(0);
    t.close(aName!);
    expect(bRun.calls()).toBe(1);
  });

  it("two tabs keep each other's texts when they write the list", () => {
    const storage = memory();
    const t = tabs();
    const a = createTextImports({ storage, owners: t.owners });
    const b = createTextImports({ storage, owners: t.owners });
    const aRun = manual();
    a.start(paste, aRun.run);
    b.start({ kind: "url", url: "https://nos.nl/a" }, manual().run);
    aRun.progress("Analyzing the text…");
    const c = createTextImports({ storage, owners: t.owners });
    expect(c.list().map((j) => j.title)).toEqual([
      "De buurvrouw koopt verse kaas op de markt.",
      "https://nos.nl/a",
    ]);
  });

  it("adding the same text again drops its earlier failure", async () => {
    const jobs = createTextImports({ storage: memory() });
    const first = manual();
    const { done } = jobs.start(paste, first.run);
    first.reject(new Error("offline"));
    await done.catch(() => {});
    jobs.start({ ...paste }, manual().run);
    expect(jobs.list()).toMatchObject([{ state: "preparing" }]);
  });

  it("keeps a photo's check of the words on the text until it is answered", async () => {
    const jobs = createTextImports({ storage: memory() });
    const doc: OcrReviewDoc = { text: "De kaas", flags: [], pages: [] };
    const file = new File(["x"], "page.jpg", { type: "image/jpeg" });
    let checked: string | null | undefined;
    const r = manual();
    const { id } = jobs.start({ kind: "image", file }, r.run);
    void r
      .hooks()
      .review(doc)
      .then((t) => (checked = t));
    expect(jobs.list()[0]!.review).toBe(doc);
    jobs.answer(id, "De kaas!");
    await flush();
    expect(checked).toBe("De kaas!");
    expect(jobs.list()[0]!.review).toBeUndefined();
  });

  it("Cancel stops a text being prepared", async () => {
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { id, done } = jobs.start(paste, r.run);
    jobs.remove(id);
    expect(r.hooks().signal.aborted).toBe(true);
    expect(jobs.list()).toEqual([]);
    r.reject(new DOMException("stopped", "AbortError"));
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
  });

  it("says a text failed when preparing it takes too long", async () => {
    vi.useFakeTimers();
    const jobs = createTextImports({ storage: memory(), limitMs: 1000 });
    const r = manual();
    const { done } = jobs.start(paste, r.run);
    const settled = done.catch((e: unknown) => e);
    vi.advanceTimersByTime(1000);
    expect(r.hooks().signal.aborted).toBe(true);
    expect(jobs.list()).toMatchObject([{ state: "failed", error: IMPORT_TOO_LONG }]);
    r.reject(new DOMException("stopped", "AbortError"));
    expect(await settled).toBeInstanceOf(Error);
    expect(jobs.list()).toMatchObject([{ state: "failed", error: IMPORT_TOO_LONG }]);
  });

  it("drops stored entries it cannot read and repairs the rest", () => {
    const storage = memory();
    storage.write(
      "vuurtoren-text-imports",
      JSON.stringify([
        null,
        { id: 3 },
        { id: "a", title: "Kaas", kind: "paste", state: "failed", startedAt: 1 },
        { id: "b", title: "Brood", kind: "nope", state: "failed", steps: [], startedAt: 1 },
      ]),
    );
    expect(createTextImports({ storage }).list()).toMatchObject([
      { id: "a", title: "Kaas", steps: [], state: "failed" },
    ]);
  });

  it("says when a text resumed after a reload fails", async () => {
    const storage = memory();
    const t = tabs();
    createTextImports({ storage, owners: t.owners }).start(paste, manual().run);
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    const r = manual();
    const failed = vi.fn();
    reloaded.resume(r.run, () => {}, failed);
    r.reject(new Error("offline"));
    await flush();
    expect(failed).toHaveBeenCalledOnce();
  });

  it("keeps a pasted text out of the list it rewrites on every step", () => {
    const storage = memory();
    const jobs = createTextImports({ storage });
    jobs.start(
      { kind: "paste", content: "Op de markt\n\nDe buurvrouw koopt verse kaas." },
      manual().run,
    );
    expect(storage.read("vuurtoren-text-imports")).not.toContain("verse kaas");
  });
});
