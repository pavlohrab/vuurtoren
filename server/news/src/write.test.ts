import { describe, expect, it } from "vitest";
import type { AIProvider, ChatRequest } from "@app/ai";
import { splitSystem } from "@app/ai";
import type { FeedItem } from "./feeds.js";
import { THEME_PROMPT } from "./prompts.js";
import { pickEvents, writeDay, writeEvent, writeStory, type WriteDeps } from "./write.js";

type Kind = "pick" | "theme" | "writer" | "editor" | "fact";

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
        : sys.startsWith("You choose the theme")
          ? "theme"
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
  bands: { A2: { model: new Map(), lite: [] }, B1: { model: new Map(), lite: [] } },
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
    expect(r).toEqual({
      dropped: "unsupported claim: drie doden",
      details: "unsupported: drie doden (not in facts)",
    });
    const rewrite = seen.filter((s) => s.kind === "writer")[1];
    expect(splitSystem(rewrite!.req.system).cached).toContain("drie doden");
  });

  it("puts the instruction first in the fact-check note, then each claim with its why", async () => {
    const hedge = JSON.stringify({
      unsupported: [
        {
          text: "Het kabinet geeft meer geld",
          why: "lost hedge: the facts say the cabinet wants to",
        },
        ...Array.from({ length: 12 }, (_, i) => ({
          text: `een heel lange zin met een extra bewering nummer ${i}`,
          why: "not in the facts at all",
        })),
      ],
    });
    const { provider, seen } = fake({
      writer: [story(reworded), story(reworded)],
      editor: [pass, pass],
      fact: [hedge, clean],
    });
    await writeEvent(deps(provider), "Trein", rich);
    const rewrite = seen.filter((s) => s.kind === "writer")[1]!;
    const notes = splitSystem(rewrite.req.system).cached.match(/Learner's notes: (.*)/)?.[1] ?? "";
    expect(notes.length).toBeLessThanOrEqual(500);
    expect(notes).toMatch(/^Fix /);
    expect(notes).toMatch(/keep the sentence and restore who says it/);
    expect(notes).toContain(
      "Het kabinet geeft meer geld (lost hedge: the facts say the cabinet wants to)",
    );
    expect(notes.indexOf("restore who says it")).toBeLessThan(notes.indexOf("Het kabinet"));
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
      kind: "news",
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
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect(r).toMatchObject({
      dropped: expect.stringMatching(/^copied wording 0\.\d\d: "door een storing/),
    });
    expect("details" in r && r.details).toMatch(
      /^copied 0\.\d\d > 0\.\d+; runs: "door een storing.*de pers"$/,
    );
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
    expect(await writeEvent(deps(provider), "Trein", rich)).toMatchObject({
      dropped: "unsupported claim: drie doden",
    });
  });

  it("rewrites once naming the numbers not in the facts, before the fact check", async () => {
    const { provider, seen } = fake({
      writer: [
        story(`${reworded} Er wachten 300 mensen.`, "Geen trein op dinsdag"),
        story(reworded),
      ],
      editor: [pass, pass],
      fact: [clean],
    });
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect(r).toMatchObject({ content: reworded });
    // The first text never reached the fact check.
    expect(seen.map((s) => s.kind)).toEqual(["writer", "editor", "writer", "editor", "fact"]);
    const rewrite = seen.filter((s) => s.kind === "writer")[1]!;
    const notes = splitSystem(rewrite.req.system).cached.match(/Learner's notes: (.*)/)?.[1];
    expect(notes).toMatch(/not in the facts: dinsdag, 300\b/);
  });

  it("drops the event when the rewrite still has a number not in the facts", async () => {
    const extra = `${reworded} Er wachten 300 mensen.`;
    const { provider, seen } = fake({
      writer: [story(extra), story(extra)],
      editor: [pass, pass],
    });
    expect(await writeEvent(deps(provider), "Trein", rich)).toEqual({
      dropped: "number not in facts: 300",
      details: "numbers not in facts: 300",
    });
    expect(seen.some((s) => s.kind === "fact")).toBe(false);
  });

  it("drops a fact-check rewrite that brings in a number not in the facts", async () => {
    const { provider } = fake({
      writer: [story(reworded), story(`${reworded} Er wachten 300 mensen.`)],
      editor: [pass, pass],
      fact: [unsupported],
    });
    expect(await writeEvent(deps(provider), "Trein", rich)).toMatchObject({
      dropped: "number not in facts: 300",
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

  it("gives the picker yesterday's events, and nothing when there are none", async () => {
    const pool = [item(0, longSummary)];
    const answer = JSON.stringify({ events: [{ label: "a", items: [0] }] });
    const { provider, seen } = fake({ pick: [answer, answer] });
    await pickEvents(provider, pool, ["Storing bij NS", "Kabinet en ov"]);
    await pickEvents(provider, pool);
    const [withYesterday, without] = seen.map((s) => s.req.messages[0]!.content);
    expect(withYesterday).toMatch(/Yesterday's events:\n- Storing bij NS\n- Kabinet en ov/);
    expect(without).not.toMatch(/Yesterday/);
  });
});

const noTheme = "sorry";
const newsDropped = (f: { dropped: { label: string; why: string }[] }) =>
  f.dropped.filter((d) => !d.label.startsWith("story"));

describe("writeDay", () => {
  const eight = [..."abcdefgh"].map((l, i) => item(i, longSummary, `Titel ${l}`));
  const eightEvents = eight.map((it, i) => ({ label: `event ${i}`, items: [it.id] }));

  it("writes on down the list until 5 pass when the first events fail", async () => {
    const { provider } = fake({
      pick: [JSON.stringify({ events: eightEvents })],
      theme: [noTheme],
      writer: [
        "geen json",
        "geen json",
        "geen json",
        ...[1, 2, 3, 4, 5].map((n) => story(reworded, `Nieuws ${"abcdefgh"[n - 1]}`)),
      ],
      editor: Array(5).fill(pass),
      fact: Array(5).fill(clean),
    });
    const file = await writeDay(deps(provider), eight, { date: "2026-12-03", model: "fake" });
    expect(file.items.map((i) => i.slug)).toEqual([
      "nieuws-a",
      "nieuws-b",
      "nieuws-c",
      "nieuws-d",
      "nieuws-e",
    ]);
    expect(newsDropped(file).map((d) => d.label)).toEqual(["event 0", "event 1", "event 2"]);
    // The labels of the news that passed, for tomorrow's picker.
    expect(file.labels).toEqual(["event 3", "event 4", "event 5", "event 6", "event 7"]);
  });

  it("passes yesterday's labels to the picker", async () => {
    const { provider, seen } = fake({ pick: ["geen json"], theme: [noTheme] });
    await writeDay(deps(provider), eight, {
      date: "2026-12-03",
      model: "fake",
      previous: ["Storing bij NS"],
    });
    const pick = seen.find((s) => s.kind === "pick")!;
    expect(pick.req.messages[0]!.content).toContain("- Storing bij NS");
  });

  it("keeps the details of a dropped event", async () => {
    const { provider } = fake({
      pick: [JSON.stringify({ events: [{ label: "een", items: [0] }] })],
      theme: [noTheme],
      writer: [story(reworded), story(reworded)],
      editor: [pass, pass],
      fact: [unsupported, unsupported],
    });
    const file = await writeDay(deps(provider), [item(0, longSummary)], {
      date: "2026-12-03",
      model: "fake",
    });
    expect(newsDropped(file)).toEqual([
      {
        label: "een",
        why: "unsupported claim: drie doden",
        details: "unsupported: drie doden (not in facts)",
      },
    ]);
  });

  it("keeps the why short", async () => {
    const many = JSON.stringify({
      unsupported: Array.from({ length: 30 }, (_, i) => ({ text: `bewering ${i}`, why: "nieuw" })),
    });
    const { provider } = fake({
      writer: [story(reworded), story(reworded)],
      editor: [pass, pass],
      fact: [many, many],
    });
    const r = await writeEvent(deps(provider), "Trein", rich);
    expect("dropped" in r && r.dropped.length).toBeLessThanOrEqual(200);
    expect("details" in r && r.details).toContain("bewering 29 (nieuw)");
  });

  it("stops writing once 5 items pass", async () => {
    const { provider, seen } = fake({
      pick: [JSON.stringify({ events: eightEvents })],
      theme: [noTheme],
      writer: [1, 2, 3, 4, 5, 6, 7, 8].map((n) => story(reworded, `Nieuws ${"abcdefgh"[n - 1]}`)),
      editor: Array(8).fill(pass),
      fact: Array(8).fill(clean),
    });
    const file = await writeDay(deps(provider), eight, { date: "2026-12-03", model: "fake" });
    expect(file.items).toHaveLength(5);
    expect(newsDropped(file)).toEqual([]);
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
      theme: [noTheme],
      writer: ["Sorry, dat kan ik niet.", story(reworded, "Twee")],
      editor: [pass],
      fact: [clean],
    });
    const file = await writeDay(deps(provider), pool, { date: "2026-12-03", model: "fake" });
    expect(file.items.map((i) => i.slug)).toEqual(["twee"]);
    expect(newsDropped(file)).toEqual([{ label: "een", why: "invalid JSON from the writer" }]);
    expect(file).toMatchObject({ date: "2026-12-03", lang: "nl", model: "fake" });
  });

  it("records a picker answer that is not JSON", async () => {
    const { provider } = fake({ pick: ["sorry"], theme: [noTheme] });
    const file = await writeDay(deps(provider), [item(0, longSummary)], {
      date: "2026-12-03",
      model: "fake",
    });
    expect(newsDropped(file)).toEqual([{ label: "pick", why: "invalid JSON from the picker" }]);
  });

  it("drops an event when the provider throws", async () => {
    const pool = [item(0, longSummary)];
    const { provider } = fake({
      pick: [JSON.stringify({ events: [{ label: "een", items: [0] }] })],
      theme: [noTheme],
    });
    const file = await writeDay(deps(provider), pool, { date: "2026-12-03", model: "fake" });
    expect(file.items).toHaveLength(0);
    expect(file.dropped[0]?.why).toMatch(/^error: no writer answer/);
  });
});

describe("the story of the day", () => {
  const theme = JSON.stringify({ topic: "Een fiets repareren", plot: "Noor maakt haar fiets." });
  const a2Text = "Noor heeft een kapotte fiets. Ze belt haar buurman Jan. Samen maken ze de band.";
  const b1Text = "Op zaterdagochtend loopt Sanne naar de markt. Ze koopt appels en brood.";
  const storyWriters = (seen: { kind: Kind; req: ChatRequest }[]) =>
    seen.filter(
      (s) => s.kind === "writer" && splitSystem(s.req.system).extra?.includes("This is fiction"),
    );
  const one = [item(0, longSummary, "Trein rijdt niet")];
  const oneEvent = JSON.stringify({ events: [{ label: "trein", items: [0] }] });
  const day = (date = "2026-12-03") => ({ date, model: "fake" });

  it("writes an A2 and a B1 story after the news", async () => {
    const { provider, seen } = fake({
      pick: [oneEvent],
      theme: [theme],
      writer: [story(reworded, "Nieuws"), story(a2Text, "De fiets"), story(b1Text, "De markt")],
      editor: [pass, pass, pass],
      fact: [clean],
    });
    const file = await writeDay(deps(provider), one, day());
    const stories = file.items.filter((i) => i.kind === "story");
    expect(stories.map((s) => [s.slug, s.level, s.sources])).toEqual([
      ["verhaal-2026-12-03-a2", "A2", []],
      ["verhaal-2026-12-03-b1", "B1", []],
    ]);
    expect(file.items[0]).toMatchObject({ kind: "news", slug: "nieuws" });
    const b1 = storyWriters(seen)[1]!;
    const notes = splitSystem(b1.req.system).cached.match(/Learner's notes: (.*)/)?.[1] ?? "";
    expect(notes).toContain("Noor maakt haar fiets.");
    expect(notes).toContain("Ze belt haar buurman Jan.");
    expect(notes).not.toContain("Samen maken");
    expect(notes.length).toBeLessThanOrEqual(500);
    expect(file.dropped).toEqual([]);
  });

  it("the story setup uses the levels' bands and lengths", async () => {
    const { provider, seen } = fake({
      theme: [theme],
      writer: [story(a2Text), story(b1Text)],
      editor: [pass, pass],
    });
    await writeStory(deps(provider), ["trein"], "x", "2026-12-03");
    const [a2, b1] = storyWriters(seen);
    const rules =
      "This is fiction. Use no real people and no real brands or organisations as characters. Make no claims about today's news. Use ordinary Dutch first names.";
    const sys = (s: typeof a2) => splitSystem(s!.req.system);
    expect(sys(a2).cached).toContain("Approximate length: 400 words");
    expect(sys(a2).cached).toContain("Estimated vocabulary size: 2000");
    expect(sys(a2).cached).toContain("Format: story");
    expect(sys(b1).cached).toContain("Approximate length: 900 words");
    expect(sys(b1).cached).toContain("Estimated vocabulary size: 3500");
    expect(sys(a2).extra).toContain(rules);
    expect(sys(b1).extra).toContain(rules);
  });

  it("a failed theme drops the stories but keeps the news", async () => {
    const { provider } = fake({
      pick: [oneEvent],
      theme: ["sorry"],
      writer: [story(reworded, "Nieuws")],
      editor: [pass],
      fact: [clean],
    });
    const file = await writeDay(deps(provider), one, day());
    expect(file.items.map((i) => i.kind)).toEqual(["news"]);
    expect(file.dropped).toEqual([
      { label: "story A2", why: "invalid JSON from the theme" },
      { label: "story B1", why: "invalid JSON from the theme" },
    ]);
  });

  it("a dropped A2 story still writes B1 from the theme", async () => {
    const { provider, seen } = fake({
      theme: [theme],
      writer: ["geen json", story(b1Text, "De markt")],
      editor: [pass],
    });
    const r = await writeStory(deps(provider), [], "x", "2026-12-03");
    expect(r.dropped).toEqual([{ label: "story A2", why: "invalid JSON from the writer" }]);
    expect(r.items.map((i) => i.slug)).toEqual(["verhaal-2026-12-03-b1"]);
    const b1 = storyWriters(seen)[1]!;
    expect(splitSystem(b1.req.system).cached).toContain("Learner's notes: Noor maakt haar fiets.");
  });

  it("a story that copies the feed wording gets one rewrite, then is dropped", async () => {
    const { provider, seen } = fake({
      theme: [theme],
      writer: [story(longSummary), story(longSummary), story(b1Text), story(longSummary)],
      editor: [pass, pass, pass],
    });
    const r = await writeStory(deps(provider), [], longSummary, "2026-12-03");
    expect(r.dropped).toEqual([
      expect.objectContaining({
        label: "story A2",
        why: expect.stringMatching(/^copied wording 0\.\d\d: "door een storing/),
        details: expect.stringMatching(/^copied 0\.\d\d > /),
      }),
    ]);
    expect(r.items.map((i) => i.level)).toEqual(["B1"]);
    const writers = storyWriters(seen);
    expect(writers).toHaveLength(3);
    expect(splitSystem(writers[1]!.req.system).cached).toMatch(/Learner's notes:.*own words/);
  });

  it("asks the theme to differ from the stories already written, newest first", async () => {
    const { provider, seen } = fake({
      theme: [theme],
      writer: [story(a2Text), story(b1Text)],
      editor: [pass, pass],
    });
    const history = [
      { date: "2026-12-01", topic: "Een verloren sleutel", plot: "Lotte zoekt haar sleutel." },
      { date: "2026-12-02", topic: "Soep voor de buren", plot: "Daan kookt voor de straat." },
    ];
    const r = await writeStory(deps(provider), ["trein"], "x", "2026-12-03", history);
    const ask = seen.find((s) => s.kind === "theme")!.req.messages[0]!.content;
    expect(ask).toContain("Today's labels: trein");
    expect(ask).toContain(
      "Already written, choose something different:\n" +
        "- Soep voor de buren: Daan kookt voor de straat.\n" +
        "- Een verloren sleutel: Lotte zoekt haar sleutel.",
    );
    expect(r.theme).toEqual({ topic: "Een fiets repareren", plot: "Noor maakt haar fiets." });
  });

  it("asks without a history list when there is none", async () => {
    const { provider, seen } = fake({
      theme: [theme],
      writer: [story(a2Text), story(b1Text)],
      editor: [pass, pass],
    });
    await writeStory(deps(provider), ["trein"], "x", "2026-12-03");
    const ask = seen.find((s) => s.kind === "theme")!.req.messages[0]!.content;
    expect(ask).not.toContain("Already written");
  });

  it("gives the day's theme only when a story was written", async () => {
    const { provider } = fake({ theme: [theme], writer: ["geen json", "geen json"] });
    const r = await writeStory(deps(provider), [], "x", "2026-12-03");
    expect(r.items).toEqual([]);
    expect(r.theme).toBeUndefined();
    const ok = fake({
      pick: [oneEvent],
      theme: [theme],
      writer: [story(reworded, "Nieuws"), "geen json", story(b1Text)],
      editor: [pass, pass],
      fact: [clean],
    });
    const file = await writeDay(deps(ok.provider), one, { ...day(), history: [] });
    expect(file.theme).toEqual({ topic: "Een fiets repareren", plot: "Noor maakt haar fiets." });
  });

  it("the B1 rewrite keeps the whole A2 summary in its notes", async () => {
    const plot = `${"Noor wil haar fiets maken voor de rit naar school en vraagt hulp. ".repeat(5)}Dan komt er regen.`;
    const { provider, seen } = fake({
      theme: [JSON.stringify({ topic: "Een fiets repareren", plot })],
      writer: [story(a2Text), story(longSummary), story(b1Text)],
      editor: [pass, pass],
    });
    await writeStory(deps(provider), [], longSummary, "2026-12-03");
    const writers = storyWriters(seen);
    const notes =
      splitSystem(writers[2]!.req.system).cached.match(/Learner's notes: (.*)/)?.[1] ?? "";
    expect(notes.startsWith(plot)).toBe(true);
    expect(notes).toMatch(/Ze belt haar buurman Jan\. .*own words/);
    expect(notes.length).toBeLessThanOrEqual(500);
  });
  it("a long A2 summary never cuts off the B1 rewrite instruction", async () => {
    // The plot alone fills the 500 characters of the notes.
    const plot = "Noor wil haar fiets maken en vraagt hulp aan de buren. ".repeat(10).trim();
    const { provider, seen } = fake({
      theme: [JSON.stringify({ topic: "Een fiets repareren", plot })],
      writer: [story(a2Text), story(longSummary), story(b1Text)],
      editor: [pass, pass],
    });
    await writeStory(deps(provider), [], longSummary, "2026-12-03");
    const writers = storyWriters(seen);
    const notes =
      splitSystem(writers[2]!.req.system).cached.match(/Learner's notes: (.*)/)?.[1] ?? "";
    expect(notes).toMatch(/ Your text copied news wording\. Use your own words\.$/);
    expect(notes.length).toBeLessThanOrEqual(500);
  });
});

describe("the theme prompt", () => {
  it("takes a news label as a loose inspiration and never retells the news", () => {
    expect(THEME_PROMPT).toContain("loosely inspired by one of the day's event labels");
    expect(THEME_PROMPT).toContain("everyday situation in the Netherlands");
    expect(THEME_PROMPT).toContain("Never state, retell or hint at the news as fact");
    expect(THEME_PROMPT).toContain("Name no real people");
    expect(THEME_PROMPT).not.toContain("stay away from");
  });
});
