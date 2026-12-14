import { expect, it, vi } from "vitest";
import type { DictReply, DictRequest } from "./dictionary.worker.js";

/** The downloaded dictionary in the browser's storage, held by the page before. */
const storage = vi.hoisted(() => ({ files: ["/dictionary-nl-1.sqlite"] }));

// The library deletes the pool's files after a failed start, unless told to keep them.
vi.mock("@sqlite.org/sqlite-wasm", () => ({
  default: () =>
    Promise.resolve({
      installOpfsSAHPoolVfs: (opts: { preserveOnInitFailure?: boolean }) => {
        if (!opts.preserveOnInitFailure) storage.files = [];
        return Promise.reject(new DOMException("held", "NoModificationAllowedError"));
      },
    }),
}));

it("keeps the downloaded dictionary when the page before still holds it", async () => {
  const reply = new Promise<DictReply>((done) => vi.stubGlobal("postMessage", done));
  await import("./dictionary.worker.js");
  const ask = { data: { id: 1, op: "status" } } as MessageEvent<DictRequest>;
  (self as unknown as { onmessage(ev: MessageEvent<DictRequest>): void }).onmessage(ask);
  expect(await reply).toMatchObject({ id: 1, ok: true, result: { available: false } });
  expect(storage.files).toHaveLength(1);
});
