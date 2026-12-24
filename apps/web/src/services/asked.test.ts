/** What was asked just before the page went, while the app was still reading, is asked again. */
import { DatabaseTerminatedError } from "@app/db";
import { expect, it, vi } from "vitest";
import { createAsked } from "./asked.js";

function memory() {
  const items = new Map<string, string>();
  return {
    items,
    getItem: (k: string) => items.get(k) ?? null,
    setItem: (k: string, v: string) => void items.set(k, v),
    removeItem: (k: string) => void items.delete(k),
  };
}
const never = () => new Promise<never>(() => undefined);

it("asks again what no save was asked for, once and in order", async () => {
  const storage = memory();
  const page = createAsked(storage, "a");
  void page.keep("answer", [1, 3], never);
  void page.keep("answer", [2, 1], never);
  void page.keep("answer", [3, 1], (kept) => {
    kept.done();
    return never();
  });
  void page.keep("lesson", [4], (kept) => {
    kept.next("card", [4, "good"]);
    return never();
  });
  const answer = vi.fn(async () => undefined);
  const card = vi.fn(async () => undefined);
  await createAsked(storage, "a").again({ answer, card });
  expect(answer.mock.calls).toEqual([
    [1, 3],
    [2, 1],
  ]);
  expect(card.mock.calls).toEqual([[4, "good"]]);
  expect(storage.items.size).toBe(0);
});

it("leaves nothing after an answer or a failure, but keeps it when the page goes", async () => {
  const storage = memory();
  const asked = createAsked(storage, "a");
  expect(await asked.keep("x", [], async () => 7)).toBe(7);
  await expect(asked.keep("x", [], () => Promise.reject(new Error("full")))).rejects.toThrow();
  expect(storage.items.size).toBe(0);
  const gone = asked.keep("x", [], () => Promise.reject(new DatabaseTerminatedError()));
  await expect(gone).rejects.toThrow(DatabaseTerminatedError);
  expect(storage.items.size).toBe(1);
});

it("never asks another database, and one that fails does not hold up the next", async () => {
  const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
  const storage = memory();
  void createAsked(storage, "old").keep("x", ["old"], never);
  void createAsked(storage, "a").keep("x", ["bad"], never);
  void createAsked(storage, "a").keep("x", ["good"], never);
  const x = vi.fn(async (what: string) => {
    if (what === "bad") throw new Error("no");
  });
  await createAsked(storage, "a").again({ x });
  expect(x.mock.calls).toEqual([["bad"], ["good"]]);
  expect(storage.items.size).toBe(0);
  warn.mockRestore();
});

it("saves when the storage is blocked", async () => {
  const blocked = () => {
    throw new Error("blocked");
  };
  const asked = createAsked({ getItem: blocked, setItem: blocked, removeItem: blocked }, "a");
  expect(await asked.keep("x", [], async () => 1)).toBe(1);
  await asked.again({});
});

it("keeps a question from the press, also while its work waits its turn", async () => {
  const storage = memory();
  const asked = createAsked(storage, "a");
  const work = vi.fn(async () => 7);
  const run = asked.hold("x", [1], work);
  expect(work).not.toHaveBeenCalled();
  expect(storage.items.size).toBe(1);
  expect(await run()).toBe(7);
  expect(storage.items.size).toBe(0);
});

it("keeps what is asked again in its place until it is done, also when that start is left", async () => {
  const storage = memory();
  void createAsked(storage, "a").keep("x", [1], never);
  void createAsked(storage, "a").keep("x", [2], never);
  const left = createAsked(storage, "a");
  void left.again({ x: (n: number) => left.keep("x", [n], never) });
  const closed = createAsked(storage, "a");
  const gone = () => Promise.reject(new DatabaseTerminatedError());
  await closed.again({ x: (n: number) => closed.keep("x", [n], gone) });
  const asked = createAsked(storage, "a");
  const x = vi.fn((n: number) => asked.keep("x", [n], async () => undefined));
  await asked.again({ x });
  expect(x.mock.calls).toEqual([[1], [2]]);
  expect(storage.items.size).toBe(0);
});

it("leaves out what is damaged and asks the rest", async () => {
  const storage = memory();
  void createAsked(storage, "a").keep("x", [1], never);
  const [good] = JSON.parse(storage.getItem("vuurtoren.asked")!) as unknown[];
  const x = vi.fn(async () => undefined);
  const bad = [null, 7, "x", {}, { id: "1", db: "a", name: "x" }, { ...(good as object), id: 3 }];
  storage.setItem("vuurtoren.asked", JSON.stringify([...bad, good]));
  await createAsked(storage, "a").again({ x });
  expect(x.mock.calls).toEqual([[1]]);
  expect(storage.items.size).toBe(0);
  storage.setItem("vuurtoren.asked", "[null]");
  await createAsked(storage, "a").again({ x });
  expect(await createAsked(storage, "a").keep("x", [], async () => 1)).toBe(1);
  expect(storage.items.size).toBe(0);
});
