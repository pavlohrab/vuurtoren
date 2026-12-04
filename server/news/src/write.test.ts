import { describe, expect, it } from "vitest";
import type { AIProvider, ChatRequest } from "@app/ai";
import { splitSystem } from "@app/ai";
import type { FeedItem } from "./feeds.js";
import { pickEvents, writeDay, writeEvent, type WriteDeps } from "./write.js";

type Kind = "pick" | "writer" | "editor" | "fact";

// Answers are queued per kind of call; every request is kept for the asserts.
function fake(answers: Partial<Record<Kind, string[]>>) {
  const queues = Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, [...(v ?? [])]]));
  const seen: { kind: Kind; req: ChatRequest }[] = [];
  const provider: AIProvider = {
    config: { provider: "openai", baseUrl: "", model: "fake" },
    async chat(req) {
      const sys = splitSystem(req.system).cached;
      const first = req.messages[0]?.content ?? "";
      const kind: Kind = sys.startsWith("You choose the day's news")
        ? "pick"
        : sys.startsWith("You check a short Dutch news text")
          ? "fact"
          : first === "Review the draft now."
            ? "editor"
            : "writer";
      seen.push({ kind, req });
      const text = queues[kind]?.shift();
      if (text === undefined) throw new Error(`no ${kind} answer queued`);
      return { text };
    },
  };
  return { provider, seen };
}

const deps = (provider: AIProvider): WriteDeps => ({
  provider,
  // Analysis down: the story keeps its text and skips the local checks.
  analyze: () => Promise.reject(new Error("no nlp")),
  band: { model: new Map(), lite: [] },
});

const item = (id: number, summary: string, title = `Titel ${id}`): FeedItem => ({
  id,
  source: "NU.nl",
  title,
  summary,
  url: `https://x.test/${id}`,
  published: new Date("2026-12-03T10:00:00Z"),
});

const longSummary =
  "Door een storing aan een wissel rijdt er vandaag geen trein tussen Utrecht en Arnhem en reizigers kunnen gebruikmaken van een bus maar de reistijd is ruim een uur langer dan normaal zegt de spoorbeheerder in een korte verklaring aan de pers";
const rich = [item(0, longSummary, "Trein rijdt niet")];

const story = (text: string, title = "Geen trein") => JSON.stringify({ title, text });
const pass = JSON.stringify({ status: "pass", edits: [] });
const clean = JSON.stringify({ unsupported: [] });
const unsupported = JSON.stringify({ unsupported: [{ text: "drie doden", why: "not in facts" }] });
const reworded =
  "Reizigers tussen Utrecht en Arnhem nemen vandaag een bus. De reis duurt langer dan anders.";

describe("writeEvent", () => {
  it("drops thin facts without an AI call", async () => {
    const { provider, seen } = fake({});
    const r = await writeEvent(deps(provider), "Weer", [item(1, "Het wordt koud.", "Kou")]);
    expect(r).toEqual({ dropped: "thin facts" });
    expect(seen).toHaveLength(0);
  });

  it("drops the event when a claim stays unsupported after the rewrite", async () => {
    const { provider, seen } = fake({
      writer: [story(reworded), story(reworded)],
      editor: [pass, pass],
      fact: [unsupported, unsupported],
    });
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect(r).toEqual({ dropped: "unsupported claim" });
    const rewrite = seen.filter((s) => s.kind === "writer")[1];
    expect(splitSystem(rewrite!.req.system).cached).toContain("drie doden");
  });

  it("rewrites once when the text copies the facts, and keeps the reworded one", async () => {
    const copied = longSummary;
    const { provider, seen } = fake({
      writer: [story(copied), story(reworded)],
      editor: [pass, pass],
      fact: [clean, clean],
    });
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect(r).toMatchObject({
      slug: "geen-trein",
      title: "Geen trein",
      level: "A2",
      content: reworded,
      summary: "Reizigers tussen Utrecht en Arnhem nemen vandaag een bus.",
      published: "2026-12-03T10:00:00.000Z",
      sources: [{ name: "NU.nl", title: "Trein rijdt niet", url: "https://x.test/0" }],
    });
    const writers = seen.filter((s) => s.kind === "writer");
    expect(writers).toHaveLength(2);
    expect(splitSystem(writers[1]!.req.system).cached).toMatch(/Learner's notes:.*own words/);
  });

  it("counts a copied title in the copy check", async () => {
    const copiedTitle = "Door een storing aan een wissel rijdt er vandaag geen trein";
    const { provider, seen } = fake({
      writer: [story(reworded, copiedTitle), story(reworded)],
      editor: [pass, pass],
      fact: [clean, clean],
    });
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect(r).toMatchObject({ title: "Geen trein", content: reworded });
    expect(seen.filter((s) => s.kind === "writer")).toHaveLength(2);
  });

  it("drops when the rewrite still copies", async () => {
    const { provider } = fake({
      writer: [story(longSummary), story(longSummary)],
      editor: [pass, pass],
      fact: [clean],
    });
    expect(await writeEvent(deps(provider), "Trein", rich)).toEqual({ dropped: "copied wording" });
  });

  it("drops the event when the fact check answer is not JSON", async () => {
    const { provider } = fake({ writer: [story(reworded)], editor: [pass], fact: ["geen json"] });
    expect(await writeEvent(deps(provider), "Trein", rich)).toEqual({
      dropped: "invalid JSON from the fact check",
    });
  });

  it("reads plain strings in the fact check list as claims", async () => {
    const { provider } = fake({
      writer: [story(reworded), story(reworded)],
      editor: [pass, pass],
      fact: [
        JSON.stringify({ unsupported: ["drie doden"] }),
        JSON.stringify({ unsupported: ["drie doden"] }),
      ],
    });
    expect(await writeEvent(deps(provider), "Trein", rich)).toEqual({
      dropped: "unsupported claim",
    });
  });

  it("never returns an empty slug", async () => {
    const { provider } = fake({ writer: [story(reworded, "!!!")], editor: [pass], fact: [clean] });
    const r = await writeEvent(deps(provider), "Trein", [item(7, longSummary, "Trein")]);
    expect(r).toMatchObject({ slug: "item-7" });
  });
});

describe("pickEvents", () => {
  it("ignores ids not in the pool and keeps at most 8", async () => {
    const pool = [0, 1, 2].map((i) => item(i, longSummary));
    const events = [
      { label: "a", items: [0, 99] },
      { label: "b", items: [98] },
      ...["c", "d", "e", "f", "g", "h", "i", "j", "k"].map((label) => ({ label, items: [1] })),
    ];
    const { provider } = fake({ pick: [JSON.stringify({ events })] });
    const out = await pickEvents(provider, pool);
    expect(out).toHaveLength(8);
    expect(out?.[0]).toEqual({ label: "a", items: [0] });
    expect(out?.map((e) => e.label)).toEqual(["a", "c", "d", "e", "f", "g", "h", "i"]);
  });
});

describe("writeDay", () => {
  const eight = [..."abcdefgh"].map((l, i) => item(i, longSummary, `Titel ${l}`));
  const eightEvents = eight.map((it, i) => ({ label: `event ${i}`, items: [it.id] }));

  it("writes on down the list until 5 pass when the first events fail", async () => {
    const { provider } = fake({
      pick: [JSON.stringify({ events: eightEvents })],
      writer: [
        "geen json",
        "geen json",
        "geen json",
        ...[1, 2, 3, 4, 5].map((n) => story(reworded, `Nieuws ${n}`)),
      ],
      editor: Array(5).fill(pass),
      fact: Array(5).fill(clean),
    });
    const file = await writeDay(deps(provider), eight, { date: "2026-12-03", model: "fake" });
    expect(file.items.map((i) => i.slug)).toEqual([
      "nieuws-1",
      "nieuws-2",
      "nieuws-3",
      "nieuws-4",
      "nieuws-5",
    ]);
    expect(file.dropped.map((d) => d.label)).toEqual(["event 0", "event 1", "event 2"]);
  });

  it("stops writing once 5 items pass", async () => {
    const { provider, seen } = fake({
      pick: [JSON.stringify({ events: eightEvents })],
      writer: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => story(reworded, `Nieuws ${n}`)),
      editor: Array(8).fill(pass),
      fact: Array(8).fill(clean),
    });
    const file = await writeDay(deps(provider), eight, { date: "2026-12-03", model: "fake" });
    expect(file.items).toHaveLength(5);
    expect(file.dropped).toEqual([]);
    expect(seen.filter((s) => s.kind === "writer")).toHaveLength(5);
  });

  it("drops an event whose writer answers with invalid JSON and goes on", async () => {
    const pool = [item(0, longSummary, "Een"), item(1, longSummary, "Twee")];
    const events = [
      { label: "een", items: [0] },
      { label: "twee", items: [1] },
    ];
    const { provider } = fake({
      pick: [JSON.stringify({ events })],
      writer: ["Sorry, dat kan ik niet.", story(reworded, "Twee")],
      editor: [pass],
      fact: [clean],
    });
    const file = await writeDay(deps(provider), pool, { date: "2026-12-03", model: "fake" });
    expect(file.items.map((i) => i.slug)).toEqual(["twee"]);
    expect(file.dropped).toEqual([{ label: "een", why: "invalid JSON from the writer" }]);
    expect(file).toMatchObject({ date: "2026-12-03", lang: "nl", model: "fake" });
  });

  it("records a picker answer that is not JSON", async () => {
    const { provider } = fake({ pick: ["sorry"] });
    const file = await writeDay(deps(provider), [item(0, longSummary)], {
      date: "2026-12-03",
      model: "fake",
    });
    expect(file.dropped).toEqual([{ label: "pick", why: "invalid JSON from the picker" }]);
  });

  it("drops an event when the provider throws", async () => {
    const pool = [item(0, longSummary)];
    const { provider } = fake({
      pick: [JSON.stringify({ events: [{ label: "een", items: [0] }] })],
    });
    const file = await writeDay(deps(provider), pool, { date: "2026-12-03", model: "fake" });
    expect(file.items).toHaveLength(0);
    expect(file.dropped[0]?.why).toMatch(/^error: no writer answer/);
  });
});
