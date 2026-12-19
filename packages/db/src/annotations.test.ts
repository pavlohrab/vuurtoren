/** Highlights, notes and bookmarks: the annotations projection. */
import { afterEach, describe, expect, it } from "vitest";
import { createNodeDriver } from "./node.js";
import { createRepository, type VuurtorenRepository } from "./repository.js";
import type { AppEvent } from "./types.js";

const open: VuurtorenRepository[] = [];
afterEach(async () => {
  for (const r of open.splice(0)) await r.close().catch(() => undefined);
});

const T0 = Date.UTC(2026, 11, 1, 12);

async function device(id: string, start = T0) {
  let t = start;
  const driver = await createNodeDriver();
  const repo = await createRepository(driver, { deviceId: id, now: () => t++ });
  open.push(repo);
  return { repo, driver };
}

const imported: AppEvent = {
  type: "TextImported",
  textId: "t1",
  title: "Trein",
  lang: "nl",
  source: { kind: "paste" },
  content: "De trein is laat.\n\nWe wachten op het perron.",
};

const added: AppEvent = {
  type: "AnnotationAdded",
  annId: "a1",
  textId: "t1",
  kind: "highlight",
  start: 3,
  end: 8,
  segment: 0,
  quote: "trein",
  color: "yellow",
};

describe("annotations", () => {
  it("adds, recolors, notes and removes a highlight", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    const [row] = await driver.exec(
      "SELECT created_at FROM events WHERE type = 'AnnotationAdded'",
    );
    expect(await repo.annotations("t1")).toEqual([
      {
        annId: "a1",
        textId: "t1",
        kind: "highlight",
        start: 3,
        end: 8,
        segment: 0,
        quote: "trein",
        color: "yellow",
        createdAt: Number(row?.["created_at"]),
      },
    ]);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "green" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "te laat" });
    expect(await repo.annotations("t1")).toMatchObject([{ color: "green", note: "te laat" }]);
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "" });
    expect((await repo.annotations("t1"))[0]?.note).toBeUndefined();
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    expect(await repo.annotations("t1")).toEqual([]);
  });

  it("undo adds the same annotation back with its color and note", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, color: "pink", note: "kijk" });
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    await repo.append({ ...added, color: "pink", note: "kijk" });
    expect(await repo.annotations("t1")).toMatchObject([
      { annId: "a1", color: "pink", note: "kijk" },
    ]);
  });

  it("orders by start, then created_at, and skips a text that does not exist", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, annId: "late", start: 19, end: 21, quote: "We" });
    await repo.append({ ...added, annId: "b", kind: "bookmark", start: 0, end: 0, quote: "De" });
    await repo.append({ ...added, annId: "c", start: 0, end: 2, quote: "De" });
    await repo.append({ ...added, annId: "x", textId: "nope" });
    expect((await repo.annotations("t1")).map((a) => a.annId)).toEqual(["b", "c", "late"]);
    expect(await repo.annotations("nope")).toEqual([]);
  });

  it("a note set on another device before the add arrives applies after replay", async () => {
    const a = await device("A", T0);
    const b = await device("B", T0 + 5000);
    const c = await device("C", T0 + 10000);
    await a.repo.append(imported);
    await a.repo.append(added);
    await b.repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "van B" });
    await c.repo.importEvents(await b.repo.exportEvents());
    expect(await c.repo.annotations("t1")).toEqual([]);
    const result = await c.repo.importEvents(await a.repo.exportEvents());
    expect(result.rebuilt).toBe(true);
    expect(await c.repo.annotations("t1")).toMatchObject([{ annId: "a1", note: "van B" }]);
  });

  it("deleting a text removes its annotations", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "TextDeleted", textId: "t1" });
    expect(await repo.annotations("t1")).toEqual([]);
    expect(await driver.exec("SELECT count(*) AS c FROM annotations")).toEqual([{ c: 0 }]);
  });

  it("mark as not read keeps highlights, notes and bookmarks", async () => {
    const { repo } = await device("d");
    await repo.append(imported);
    await repo.append({ ...added, note: "kijk" });
    await repo.append({ ...added, annId: "b", kind: "bookmark", start: 19, end: 19, quote: "We" });
    await repo.append({ type: "ReadingReset", textId: "t1" });
    await repo.rebuild();
    expect(await repo.annotations("t1")).toMatchObject([
      { annId: "a1", note: "kijk" },
      { annId: "b", kind: "bookmark" },
    ]);
  });

  it("writes no learning evidence", async () => {
    const { repo, driver } = await device("d");
    await repo.append(imported);
    await repo.append(added);
    await repo.append({ type: "AnnotationColorSet", annId: "a1", color: "blue" });
    await repo.append({ type: "AnnotationNoteSet", annId: "a1", note: "n" });
    await repo.append({ type: "AnnotationRemoved", annId: "a1" });
    expect(await driver.exec("SELECT count(*) AS c FROM word_lookups")).toEqual([{ c: 0 }]);
    expect(await driver.exec("SELECT count(*) AS c FROM word_evidence")).toEqual([{ c: 0 }]);
  });
});
