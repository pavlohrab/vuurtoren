import { afterEach, describe, expect, it, vi } from "vitest";
import {
  type CheckedText,
  ImportCancelledError,
  type OcrReviewDoc,
  ScanKeptError,
} from "./ocrReview.js";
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
    keys: () => [...m.keys()],
  };
}

/** One localStorage seen by several tabs: a write in one tab is a storage event in the others. */
function shared() {
  const m = new Map<string, string>();
  const tabs: (() => void)[] = [];
  return {
    m,
    tab() {
      let mine: (() => void) | undefined;
      return {
        read: (k: string) => m.get(k) ?? null,
        write: (k: string, v: string | null) => {
          if (v === null) m.delete(k);
          else m.set(k, v);
          for (const f of tabs) if (f !== mine) f();
        },
        keys: () => [...m.keys()],
        listen: (f: () => void) => {
          mine = f;
          tabs.push(f);
        },
      };
    },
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

  it("says a text is saved, and Remove then takes it off the list without stopping it", async () => {
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { id, done } = jobs.start({ kind: "url", url: "https://nos.nl/b" }, r.run);
    expect(jobs.list()[0]!.saved).toBe(false);
    r.hooks().onSaved("t5");
    expect(jobs.list()[0]!.saved).toBe(true);
    jobs.remove(id);
    expect(jobs.list()).toEqual([]);
    expect(r.hooks().signal.aborted).toBe(false);
    r.resolve("t5");
    await expect(done).resolves.toBe("t5");
    expect(jobs.list()).toEqual([]);
  });

  it("Remove in another tab takes a saved text off both lists, and its run goes on", async () => {
    const storage = shared();
    const t = tabs();
    const a = createTextImports({ storage: storage.tab(), owners: t.owners });
    const b = createTextImports({ storage: storage.tab(), owners: t.owners });
    const r = manual();
    const { id, done } = a.start({ kind: "url", url: "https://nos.nl/c" }, r.run);
    r.hooks().onSaved("t6");
    expect(b.list()).toMatchObject([{ id, saved: true }]);
    b.remove(id);
    expect(a.list()).toEqual([]);
    expect(b.list()).toEqual([]);
    expect(r.hooks().signal.aborted).toBe(false);
    r.resolve("t6");
    await expect(done).resolves.toBe("t6");
  });

  it("finishes a saved text whose last stage hangs once the time after saving is up", async () => {
    vi.useFakeTimers();
    const jobs = createTextImports({ storage: memory(), savedLimitMs: 1000 });
    const r = manual();
    const { done } = jobs.start({ kind: "url", url: "https://nos.nl/d" }, r.run);
    r.hooks().onSaved("t7");
    vi.advanceTimersByTime(999);
    expect(jobs.list()).toMatchObject([{ saved: true }]);
    vi.advanceTimersByTime(1);
    expect(jobs.list()).toEqual([]);
    await expect(done).resolves.toBe("t7");
  });

  it("drops a cancelled import without an error", async () => {
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { done } = jobs.start(paste, r.run);
    r.reject(new ImportCancelledError());
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
    expect(jobs.list()).toEqual([]);
  });

  it("drops a scan saved on the phone without an error", async () => {
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { done } = jobs.start({ kind: "scan", scan: { id: "s1", pages: 2 } }, r.run);
    r.reject(new ScanKeptError(false));
    await expect(done).rejects.toBeInstanceOf(ScanKeptError);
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

  it("after a reload, says which text was added, so the form can forget it", async () => {
    const storage = memory();
    const t = tabs();
    const first = manual();
    const file = new File(["%PDF"], "krant.pdf", { type: "application/pdf" });
    const before = createTextImports({ storage, owners: t.owners });
    before.start(paste, manual().run);
    before.start({ kind: "pdf", file, title: "Krant" }, first.run);
    first.hooks().onSaved("t4");
    t.closeAll();
    const again = manual();
    const added: unknown[] = [];
    createTextImports({ storage, owners: t.owners }).resume(again.run, (id, what) =>
      added.push([id, what]),
    );
    again.resolve("t5");
    await flush();
    expect(added).toEqual([
      ["t4", { title: "Krant" }],
      ["t5", paste],
    ]);
  });

  it("after a reload, a scan already added leaves the phone and is not listed under Saved scans", async () => {
    const storage = memory();
    const t = tabs();
    const first = manual();
    createTextImports({ storage, owners: t.owners }).start(
      { kind: "scan", scan: { id: "s1", pages: 2 } },
      first.run,
    );
    // Android closed the app after the text was saved, before its photos were deleted.
    first.hooks().onSaved("t5");
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    const discard = vi.fn<(scanId: string) => void>();
    const finished: string[] = [];
    reloaded.resume(manual().run, (id) => finished.push(id), undefined, discard);
    expect(discard).toHaveBeenCalledWith("s1");
    expect(finished).toEqual(["t5"]);
    expect(reloaded.list()).toEqual([]);
  });

  it("after a reload, a scan that was not added yet waits under Saved scans, not as a failed text", () => {
    const storage = memory();
    const t = tabs();
    createTextImports({ storage, owners: t.owners }).start(
      { kind: "scan", scan: { id: "s1", pages: 2 } },
      manual().run,
    );
    t.closeAll();
    const reloaded = createTextImports({ storage, owners: t.owners });
    const discard = vi.fn<(scanId: string) => void>();
    reloaded.resume(manual().run, () => {}, undefined, discard);
    expect(reloaded.list()).toEqual([]);
    expect(discard).not.toHaveBeenCalled();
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
    let checked: CheckedText | null | undefined;
    const r = manual();
    const { id } = jobs.start({ kind: "image", file }, r.run);
    void r
      .hooks()
      .review(doc)
      .then((t) => (checked = t));
    expect(jobs.list()[0]!.review).toBe(doc);
    jobs.answer(id, { text: "De kaas!", outline: [] });
    await flush();
    expect(checked).toEqual({ text: "De kaas!", outline: [] });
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

  it("without Web Locks, does not take over a text another open tab is preparing", () => {
    vi.useFakeTimers();
    const s = shared();
    const a = createTextImports({ storage: s.tab(), owners: null, heartbeatMs: 1000 });
    const aRun = manual();
    a.start(paste, aRun.run);
    const b = createTextImports({ storage: s.tab(), owners: null, heartbeatMs: 1000 });
    const bRun = manual();
    b.resume(bRun.run, () => {});
    aRun.progress("Analyzing the text…");
    vi.advanceTimersByTime(10_000);
    expect(bRun.calls()).toBe(0);
    expect(b.list()).toMatchObject([{ state: "preparing" }]);
  });

  it("without Web Locks, takes over a text once its tab has stopped saying it is there", () => {
    vi.useFakeTimers();
    const s = shared();
    s.m.set(
      "vuurtoren-text-imports",
      JSON.stringify([
        {
          id: "x",
          title: "Kaas",
          kind: "paste",
          state: "preparing",
          steps: [],
          startedAt: Date.now(),
          owner: "closed-tab",
          seenAt: Date.now(),
        },
      ]),
    );
    s.m.set("vuurtoren-text-imports:x", JSON.stringify(paste));
    const b = createTextImports({ storage: s.tab(), owners: null, heartbeatMs: 1000 });
    const bRun = manual();
    b.resume(bRun.run, () => {});
    vi.advanceTimersByTime(2000);
    expect(bRun.calls()).toBe(0);
    vi.advanceTimersByTime(2000);
    expect(bRun.calls()).toBe(1);
  });

  it("does not hand back a text that was cancelled while it was saved", async () => {
    const jobs = createTextImports({ storage: memory() });
    const r = manual();
    const { id, done } = jobs.start(paste, r.run);
    jobs.remove(id);
    r.resolve("t1");
    await expect(done).rejects.toBeInstanceOf(ImportCancelledError);
    expect(jobs.list()).toEqual([]);
  });

  it("keeps a text and its error when storage cannot be written", async () => {
    const storage = {
      read: () => null,
      write: () => {
        throw new DOMException("full", "QuotaExceededError");
      },
    };
    const jobs = createTextImports({ storage });
    const r = manual();
    const { id, done } = jobs.start(paste, r.run);
    expect(jobs.list()).toMatchObject([{ id, state: "preparing", canRetry: true }]);
    r.progress("Analyzing the text…");
    expect(jobs.list()[0]!.steps).toEqual(["Analyzing the text…"]);
    r.reject(new Error("offline"));
    await done.catch(() => {});
    expect(jobs.list()).toMatchObject([{ id, state: "failed" }]);
    expect(jobs.list()[0]!.error).toBeTruthy();
  });

  it("keeps its texts when a write fails after an earlier one got through", async () => {
    const m = memory();
    let full = false;
    const storage = {
      ...m,
      write: (k: string, v: string | null) => {
        if (full) throw new DOMException("full", "QuotaExceededError");
        m.write(k, v);
      },
    };
    const jobs = createTextImports({ storage });
    const first = manual();
    jobs.start(paste, first.run);
    full = true;
    const second = manual();
    const { id, done } = jobs.start({ kind: "url", url: "https://nos.nl/a" }, second.run);
    second.reject(new Error("offline"));
    await done.catch(() => {});
    expect(jobs.list()).toMatchObject([{ state: "preparing" }, { id, state: "failed" }]);
  });

  it("removes the stored text of an entry it cannot read", () => {
    const storage = memory();
    storage.write(
      "vuurtoren-text-imports",
      JSON.stringify([
        { id: "a", title: "Kaas", kind: "paste", state: "failed", startedAt: 1 },
        { id: "b", title: "Brood", kind: "nope", state: "failed", steps: [], startedAt: 1 },
      ]),
    );
    storage.write("vuurtoren-text-imports:a", JSON.stringify(paste));
    storage.write("vuurtoren-text-imports:b", JSON.stringify(paste));
    createTextImports({ storage });
    expect(storage.read("vuurtoren-text-imports:a")).not.toBeNull();
    expect(storage.read("vuurtoren-text-imports:b")).toBeNull();
  });
});
