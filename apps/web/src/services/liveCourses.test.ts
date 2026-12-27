import { type SqlDriver, type VuurtorenRepository, createRepository } from "@app/db";
import { createNodeDriver } from "@app/db/node";
import { failOnce } from "@app/db/testing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { defaultProfile, parseCoursePack } from "@app/core";
import { starterKeys } from "@app/anki";
import { createLiveServices } from "./live.js";
import { loadStarterWords } from "./starterWords.js";

/** A two-page invented book: one theme with an exercise and a text, then the word list. */
const PROSE =
  "Anne woont in Nijmegen en werkt bij een groot bedrijf in de stad. Ze fietst elke dag naar haar werk, ook als het regent. " +
  "In het weekend gaat ze graag naar de markt om groente en fruit te kopen. Daarna drinkt ze koffie met haar vrienden in het café.";
const PAGES = [
  "Inhoud\n1 Kennismaken ........ 2\nWoordenlijst ........ 3",
  `Oefening 1 Vul in.\nAnne _____ (wonen) in Nijmegen.\n\n${PROSE}\nThema 1 Kennismaken 2`,
  "Thema 1\nde naam\nde straat\nwonen\nde fiets",
];

/** Anki notes: 7 naam (new), 8 straat (new, suspended), 9 wonen (review). Card id = note id × 10. */
const NOTES: Record<number, { type: number; queue: number }> = {
  7: { type: 0, queue: 0 },
  8: { type: 0, queue: -1 },
  9: { type: 2, queue: 2 },
};

/** Fake NLP server (OCR job, analysis) and AnkiConnect behind one fetch; records Anki writes. */
function fakeBackend() {
  const anki: { action: string; params: Record<string, unknown> }[] = [];
  const uploads: string[] = [];
  let polls = 0;
  /** Polls to fail with a network error (the client retries a failed request once). */
  const state = { failPoll: 0, flagged: false, analyzeDown: false, forms: {} };
  const fetchFn = vi.fn(async (url: string | URL | Request, init?: RequestInit) => {
    const u = String(url);
    if (u.includes("/nlp/course/ocr")) {
      if (init?.method === "POST") {
        const form = init.body as FormData;
        uploads.push(...form.getAll("file").map((f) => (f as File).name));
        return Response.json({ id: "j1", total: PAGES.length });
      }
      if (state.failPoll > 0) {
        state.failPoll--;
        throw new TypeError("Failed to fetch");
      }
      // First poll: one page done; second poll: the rest.
      const after = Number(new URL(u, "http://x").searchParams.get("after"));
      const done = polls++ === 0 ? 1 : PAGES.length;
      return Response.json({
        id: "j1",
        status: done === PAGES.length ? "done" : "running",
        error: null,
        done,
        total: PAGES.length,
        pages: PAGES.slice(after, done).map((text, i) => {
          const n = after + i + 1;
          const page = { n, text, confidence: 0.9, blocks: [] as { text: string }[] };
          if (!state.flagged || n !== 3) return page;
          // The word list page, read as "de fiels" with a review flag on it.
          const read = text.replace("fiets", "fiels");
          const start = read.indexOf("fiels");
          return {
            ...page,
            text: read,
            blocks: [{ text: read, x: 0, y: 0, w: 1, h: 1 }],
            review: {
              image: false,
              flags: [
                {
                  start,
                  end: start + 5,
                  word: "fiels",
                  reason: "unknown",
                  conf: 0.8,
                  suggestions: ["fiets"],
                  box: { page: 1, x: 0.1, y: 0.8, w: 0.1, h: 0.04 },
                },
              ],
            },
          };
        }),
      });
    }
    const body = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    if (u.includes("/nlp/analyze/text")) {
      if (state.analyzeDown) return new Response("down", { status: 503 });
      return Response.json((body["texts"] as string[]).map(() => ({ tokens: [] })));
    }
    if (u.includes("/nlp/forms")) return Response.json(state.forms);
    if (u.includes("/nlp/")) return Response.json({});
    if (u.endsWith("/api/v1")) {
      anki.push({
        action: String(body["method"]),
        params: body["params"] as Record<string, unknown>,
      });
      return Response.json({ jsonrpc: "2.0", id: 1, result: {} });
    }
    const action = String(body["action"]);
    const params = (body["params"] ?? {}) as Record<string, unknown>;
    anki.push({ action, params });
    const result = (() => {
      switch (action) {
        case "version":
          return 6;
        case "deckNames":
          return [
            "Vuurtoren::Nederlands",
            "Opmaat::Thema 01 - Kennismaken",
            "Opmaat::Thema 02 - Wonen",
          ];
        case "notesInfo":
          return (params["notes"] as number[]).map((id) => ({
            noteId: id,
            modelName: "x",
            tags: [],
            fields: {},
            cards: [id * 10],
          }));
        case "cardsInfo":
          return (params["cards"] as number[]).map((cardId) => ({
            cardId,
            note: cardId / 10,
            deckName: "Opmaat::Thema 01 - Kennismaken",
            modelName: "x",
            interval: 0,
            type: NOTES[cardId / 10]?.type ?? 0,
            queue: NOTES[cardId / 10]?.queue ?? 0,
            reps: 0,
            lapses: 0,
            due: 1,
          }));
        case "modelNames":
          return ["Vuurtoren Word"];
        case "addNote":
          return 100;
        default:
          return null;
      }
    })();
    return Response.json({ result, error: null });
  });
  vi.stubGlobal("fetch", fetchFn);
  return { anki, uploads, state };
}

let repoToClose: VuurtorenRepository | null = null;
afterEach(async () => {
  vi.unstubAllGlobals();
  await repoToClose?.close();
  repoToClose = null;
});

async function setup(driver: (d: SqlDriver) => SqlDriver = (d) => d) {
  const backend = fakeBackend();
  const repo = await createRepository(driver(await createNodeDriver(":memory:")));
  repoToClose = repo;
  await repo.append({
    type: "AnkiSnapshotImported",
    lang: "nl",
    sources: ["Opmaat::Thema 01 - Kennismaken"],
    entries: [
      {
        key: "naam",
        state: "unknown",
        pKnown: 0,
        noteIds: [7],
        decks: ["Opmaat::Thema 01 - Kennismaken"],
      },
      {
        key: "straat",
        state: "unknown",
        pKnown: 0,
        noteIds: [8],
        decks: ["Opmaat::Thema 01 - Kennismaken"],
      },
      {
        key: "wonen",
        state: "known",
        pKnown: 0.95,
        noteIds: [9],
        decks: ["Opmaat::Thema 01 - Kennismaken"],
      },
    ],
  });
  return { backend, repo, services: createLiveServices(repo) };
}

describe("live courses", () => {
  it("imports photos through the OCR job, then builds outline, words, texts and status", async () => {
    const { backend, services } = await setup();
    const progress: string[] = [];
    const files = [new File(["a"], "p1.jpg"), new File(["b"], "p2.jpg")];
    const id = await services.importCourse({ kind: "images", files, title: "Mijn boek" }, (p) =>
      progress.push(`${p.stage} ${p.done}/${p.total}`),
    );
    expect(backend.uploads).toEqual(["p1.jpg", "p2.jpg"]);
    expect(progress.slice(0, 2)).toEqual(["ocr 1/3", "ocr 3/3"]);

    expect(await services.outline(id)).toEqual([
      { title: "Thema 1 Kennismaken", pages: [2, 2], kind: "theme" },
      { title: "Woordenlijst", pages: [3, 3], kind: "wordlist" },
    ]);
    // The editor refuses broken outlines.
    await expect(
      services.editOutline(id, [{ title: "A", pages: [1, 9], kind: "theme" }]),
    ).rejects.toThrow("only 3 pages");

    const mapping = await services.deckMapping(id);
    expect(mapping.suggested[1]).toEqual(["Opmaat::Thema 01 - Kennismaken"]);
    await services.mapDecks(id, { 1: mapping.suggested[1] ?? [] });
    await services.analyzeCourse(id);

    const unit = await services.unit(id, 1);
    expect(unit?.unit.ankiDecks).toEqual(["Opmaat::Thema 01 - Kennismaken"]);
    expect(unit?.words.map((w) => [w.lemma, w.state])).toEqual([
      ["naam", "unknown"],
      ["straat", "unknown"],
      ["wonen", "known"],
      ["fiets", "absent"],
    ]);
    expect(unit?.status).toMatchObject({ total: 4, known: 1, newInAnki: 2, missing: 1 });
    expect(unit?.exercises.map((e) => e.number)).toEqual([1]);
    // The reading text is in Your texts, tagged with the course and unit.
    const text = unit?.texts[0];
    expect(text?.kind).toBe("text");
    expect(text?.textId).toBeDefined();
    const list = await services.listTexts();
    expect(list.map((t) => t.title)).toContain("Thema 1 Kennismaken: Oefening 1");

    const courses = await services.courseList();
    expect(courses).toHaveLength(1);
    expect(courses[0]).toMatchObject({ unitCount: 2, continueUnit: 1 });
    expect(courses[0]?.course.title).toBe("Mijn boek");
  });

  it("a unit keeps its decks by its title, and by its pages when its title is new", async () => {
    const { services } = await setup();
    const id = await services.importCourse({ kind: "text", title: "Boek", text: PAGES.join("\f") });
    const theme = { pages: [2, 2] as [number, number], kind: "theme" as const };
    const list = {
      title: "Woordenlijst",
      pages: [3, 3] as [number, number],
      kind: "theme" as const,
    };
    await services.editOutline(id, [{ ...theme, title: "Thema 1" }, list]);
    await services.mapDecks(id, { 1: ["Thema"], 2: ["Lijst"] });
    const decks = async () => (await services.deckMapping(id)).current;

    await services.editOutline(id, [{ ...theme, title: " Kennismaken " }, list]);
    expect(await decks()).toEqual({ 1: ["Thema"], 2: ["Lijst"] });
    // By its title on other pages; a new unit on its old pages gets nothing of it.
    await services.editOutline(id, [
      { title: "Nieuw", pages: [2, 2], kind: "theme" },
      { title: "Kennismaken", pages: [3, 3], kind: "theme" },
    ]);
    expect(await decks()).toEqual({ 1: [], 2: ["Thema"] });
  });

  it("a unit's words have the article of their own meaning, also those stored before", async () => {
    const { services, repo } = await setup();
    const id = await services.importCourse({ kind: "text", title: "Boek", text: PAGES.join("\f") });
    await services.editOutline(id, [
      { title: "Een", pages: [2, 2], kind: "theme" },
      { title: "Twee", pages: [3, 3], kind: "theme" },
    ]);
    const list = await loadStarterWords();
    const words = ["stuk", "blik", "weer"].map((word) => {
      const w = list.find((x) => x.word === word)!;
      return { key: starterKeys(w)[1]!, ...(w.article ? { article: w.article } : {}) };
    });
    await repo.append({
      type: "AnkiSnapshotImported",
      lang: "nl",
      sources: ["Lijst"],
      entries: words.map((w, i) => ({
        ...w,
        state: "learning",
        pKnown: 0.5,
        noteIds: [900 + i],
        decks: ["Lijst"],
      })),
    });
    for (const n of [1, 2])
      await repo.append({ type: "UnitWordsSet", courseId: id, unitN: n, words: [] });
    await services.mapDecks(id, { 1: ["Lijst"] });
    const articles = (ws: readonly { lemma: string; article?: string }[]) =>
      Object.fromEntries(ws.map((w) => [w.lemma.split("~")[0], w.article]));
    const right = { stuk: undefined, blik: "het", weer: "het" };
    expect(articles(await repo.unitWords(id, 1))).toEqual(right);
    // As an older version stored them: they are shown right, and the stored ones stay.
    const before = words.map((w) => ({
      lemma: w.key,
      source: "anki" as const,
      ...(w.article ? { article: w.article } : {}),
    }));
    await repo.append({ type: "UnitWordsSet", courseId: id, unitN: 2, words: before });
    expect(articles((await services.unit(id, 2))!.words)).toEqual(right);
    expect(articles((await services.addWordsPreview(id, 2)).rows)).toEqual(right);
    expect(articles(await repo.unitWords(id, 2))).toEqual(articles(before));
  });

  it("keeps the title a unit's text was stored with, and adds no second one", async () => {
    const { services } = await setup();
    const id = await services.importCourse({
      kind: "text",
      text: PAGES.join("\f"),
      title: "Mijn boek",
    });
    await services.analyzeCourse(id);
    const mine = (await services.listTexts())[0]!;
    await services.updateTextMeta(mine.id, { title: "Thema 1 Kennismaken · Oefening 1" });
    await services.analyzeCourse(id);
    expect((await services.listTexts()).map((t) => t.title)).toEqual([
      "Thema 1 Kennismaken · Oefening 1",
    ]);
    const unit = await services.unit(id, 1);
    expect(unit?.texts[0]).toMatchObject({ label: "Oefening 1", textId: mine.id });
  });

  it("a course whose save failed halfway is one course when it is imported again", async () => {
    // The disk fails once, on the course's pages, after the course itself was written.
    const { repo, services } = await setup((d) =>
      failOnce(d, (type) => type === "BlocksExtracted"),
    );
    const input = { kind: "text" as const, text: PAGES.join("\f"), title: "Mijn boek" };
    await expect(services.importCourse(input)).rejects.toThrow("Disk is full");
    const id = await services.importCourse(input);
    expect((await repo.courses()).map((c) => c.id)).toEqual([id]);
  });

  it("maps units to Vuurtoren's own decks in native mode without asking Anki", async () => {
    const { backend, repo, services } = await setup();
    await repo.append({ type: "LanguageProfileSet", profile: defaultProfile("nl") });
    const id = await services.importCourse({ kind: "pdf", files: [new File(["%PDF"], "b.pdf")] });
    backend.anki.length = 0;
    const mapping = await services.deckMapping(id);
    expect(mapping.decks).not.toContain("Opmaat::Thema 01 - Kennismaken");
    expect(backend.anki.some((c) => c.action === "deckNames")).toBe(false);
    // Native mode has nothing to read from Anki.
    await expect(services.syncAnki()).rejects.toThrow("Vuurtoren holds your cards");
  });

  it("shows flagged pages to the review and applies its fixes before building the course", async () => {
    const { backend, repo, services } = await setup();
    backend.state.flagged = true;
    const seen: number[] = [];
    const id = await services.importCourse(
      { kind: "pdf", files: [new File(["%PDF"], "b.pdf")] },
      undefined,
      {
        review: async (pages) => {
          seen.push(...pages.map((p) => p.n));
          expect(pages[0]?.image).toBeNull();
          const f = pages[0]?.flags[0];
          return new Map([[3, f ? [{ start: f.start, end: f.end, text: "fiets" }] : []]]);
        },
      },
    );
    expect(seen).toEqual([3]);
    const text = (await repo.courseBlocks(id)).map((b) => b.text).join("\n");
    expect(text).toContain("de fiets");
    expect(text).not.toContain("fiels");
  });

  it("Learn next for a unit moves its new cards in book order and logs each word", async () => {
    const { backend, repo, services } = await setup();
    const id = await services.importCourse({ kind: "pdf", files: [new File(["%PDF"], "b.pdf")] });
    await services.analyzeCourse(id);
    backend.anki.length = 0;

    expect(await services.learnNextForUnit(id, 1)).toEqual({ moved: 2, skipped: 2 });
    const reposition = backend.anki.find((c) => c.action === "scheduling.repositionNewCards");
    expect(reposition?.params["cardIds"]).toEqual(["70", "80"]);
    expect(backend.anki.find((c) => c.action === "unsuspend")?.params["cards"]).toEqual([80]);
    // Nothing else is written: no answers, no due dates.
    expect(backend.anki.map((c) => c.action)).not.toContain("setDueDate");
    const logged = (await repo.events()).filter((e) => e.event.type === "CardsPrioritized");
    expect(logged.map((e) => (e.event.type === "CardsPrioritized" ? e.event.key : ""))).toEqual([
      "naam",
      "straat",
    ]);
    expect(await services.unitStatus(id, 1)).toMatchObject({ learning: 2, newInAnki: 0 });

    const added = await services.addMissingUnitWords(id, 1);
    expect(added).toMatchObject({ added: 1, failed: 0 });
    const note = backend.anki.find((c) => c.action === "addNote")?.params["note"] as {
      fields: { Word: string };
      tags: string[];
    };
    expect(note.fields.Word).toBe("de fiets");
    expect(note.tags).toContain("vuurtoren::course::b::1");
  });

  it("remembers a started import, so leaving the wizard does not lose the reading job", async () => {
    const { backend, services } = await setup();
    backend.state.failPoll = 2;
    await expect(
      services.importCourse({ kind: "pdf", files: [new File(["%PDF"], "boek.pdf")] }),
    ).rejects.toThrow();
    expect(await services.pendingImport()).toMatchObject({ jobId: "j1", title: "boek", total: 3 });
    const id = await services.resumeImport();
    expect((await services.outline(id)).map((r) => r.title)).toEqual([
      "Thema 1 Kennismaken",
      "Woordenlijst",
    ]);
    expect(await services.pendingImport()).toBeNull();
  });

  it("previews and adds unit words to Anki with a sentence from the book, skipping notes that exist", async () => {
    const { backend, services } = await setup();
    const id = await services.importCourse({ kind: "pdf", files: [new File(["%PDF"], "b.pdf")] });
    await services.mapDecks(id, { 1: ["Opmaat::Thema 01 - Kennismaken"] });
    await services.analyzeCourse(id);
    const preview = await services.addWordsPreview(id, 1);
    expect(preview.rows.map((r) => [r.lemma, r.status])).toEqual([
      ["naam", "in-anki"],
      ["straat", "in-anki"],
      ["wonen", "known"],
      ["fiets", "new"],
    ]);
    const fiets = preview.rows.find((r) => r.lemma === "fiets");
    expect(fiets?.article).toBe("de");
    expect(fiets?.example).toBe("Ze fietst elke dag naar haar werk, ook als het regent.");
    expect(preview.options).toContain(preview.decks[1]);

    backend.anki.length = 0;
    const r = await services.addUnitWords(id, "all", { deck: "Vuurtoren::Nederlands" });
    expect(r).toMatchObject({ added: 1, failed: 0, deck: "Vuurtoren::Nederlands" });
    const note = backend.anki.find((c) => c.action === "addNote")?.params["note"] as {
      deckName: string;
      fields: { Word: string; Sentence: string };
    };
    expect(note.deckName).toBe("Vuurtoren::Nederlands");
    expect(note.fields.Word).toBe("de fiets");
    expect(note.fields.Sentence).toContain("fietst elke dag");
  });

  it("checks answers to exercises generated for the unit like book exercises", async () => {
    const { repo, services } = await setup();
    const id = await services.importCourse({ kind: "pdf", files: [new File(["%PDF"], "b.pdf")] });
    await repo.append({
      type: "UnitExercisesGenerated",
      courseId: id,
      unitN: 1,
      rejected: 2,
      provider: "custom",
      model: "m",
      exercises: [
        {
          number: 1001,
          page: 2,
          instruction: "Fill in.",
          type: "gapfill",
          raw: "",
          items: [
            {
              prompt: "Ik ____ (wonen) hier.",
              hint: "wonen",
              answer: "woon",
              answerSource: "ai",
              confidence: 1,
            },
          ],
        },
      ],
    });
    expect((await services.unit(id, 1))?.generated.map((e) => e.number)).toEqual([1001]);
    expect(await services.checkBookItem(id, 1, 1001, 0, "woon")).toMatchObject({ correct: true });
    expect((await services.unit(id, 1))?.generated[0]?.answers[0]).toEqual({
      answer: "woon",
      correct: true,
    });
  });
});

describe("course packs", () => {
  /** A course read from PAGES, mapped to a deck, analysed, with an exercise fixed by the user. */
  async function preparedCourse() {
    const env = await setup();
    const id = await env.services.importCourse({
      kind: "images",
      files: [new File(["a"], "p1.jpg")],
      title: "Mijn boek",
    });
    await env.services.mapDecks(id, { 1: ["Opmaat::Thema 01 - Kennismaken"] });
    await env.services.analyzeCourse(id);
    // The user corrects the exercise the importer could not read.
    await env.services.editBookExercise(id, 1, 1, {
      type: "gapfill",
      items: [
        {
          prompt: "Anne ____ (wonen) in Nijmegen.",
          hint: "wonen",
          answerSource: "user",
          confidence: 0,
        },
      ],
    });
    await env.services.setBookAnswer(id, 1, 1, 0, "woont");
    return { ...env, id };
  }

  /** Everything a course is made of, without ids and times. */
  async function snapshot(
    repo: VuurtorenRepository,
    services: Awaited<ReturnType<typeof setup>>["services"],
    id: string,
  ) {
    const course = (await repo.courses()).find((c) => c.id === id);
    const units = course?.units.map((u) => ({ ...u, courseId: "" }));
    const per = await Promise.all(
      (course?.units ?? []).map(async (u) => ({
        words: await repo.unitWords(id, u.n),
        exercises: await repo.unitExercises(id, u.n),
        texts: (await services.unit(id, u.n))?.texts.map((t) => [t.label, !!t.textId]),
      })),
    );
    return {
      title: course?.title,
      pageCount: course?.pageCount,
      units,
      per,
      blocks: await repo.courseBlocks(id),
    };
  }

  it("exports a full pack that imports into another database as the same course, texts included", async () => {
    const a = await preparedCourse();
    const before = await snapshot(a.repo, a.services, a.id);
    const out = await a.services.exportCoursePack(a.id, "full");
    expect(out.fileName).toBe("mijn-boek.vuurtoren-course.json");
    await a.repo.close();
    repoToClose = null;

    const b = await setup();
    const pack = parseCoursePack(JSON.parse(out.json));
    const r = await b.services.importCoursePack(pack);
    expect(r).toMatchObject({ units: 2, words: 4, exercises: 1, texts: 1, textsFailed: 0 });
    expect(await snapshot(b.repo, b.services, r.courseId)).toEqual(before);
    expect((await b.services.listTexts()).map((t) => t.title)).toContain(
      "Thema 1 Kennismaken: Oefening 1",
    );
    // The user's fixed answer travelled with the pack.
    expect((await b.services.unit(r.courseId, 1))?.exercises[0]?.items[0]).toMatchObject({
      answer: "woont",
      answerSource: "user",
    });
  });

  /**
   * A full pack of the prepared course with what its maker corrected by hand, imported while no
   * text could be analysed. The server is back when this returns.
   */
  async function correctedPack() {
    const a = await preparedCourse();
    const pack = parseCoursePack(
      JSON.parse((await a.services.exportCoursePack(a.id, "full")).json),
    );
    await a.repo.close();
    repoToClose = null;
    const u = pack.units[0]!;
    u.exercises[0] = {
      number: 1,
      page: 2,
      type: "gapfill",
      instruction: "Vul de goede vorm in.",
      example: "Ik woon hier.",
      grammar: "present",
      raw: "corrected",
      items: [
        { key: "a", prompt: "Anne ____ hier.", answer: "woont", answerSource: "ai", confidence: 1 },
        {
          key: "b",
          prompt: "Wij ____ (wonen) hier.",
          hint: "wonen",
          answer: "wonen",
          accept: ["wonen wij"],
          answerSource: "derived",
          confidence: 0.4,
        },
      ],
    };
    // An exercise the text has no heading of, and a word list without "naam", with a meaning.
    u.exercises.push({ ...u.exercises[0], number: 7 });
    u.words = [
      { lemma: "straat", article: "de", gloss: "street", source: "wordlist" },
      { lemma: "huis", article: "het", source: "wordlist" },
    ];
    const b = await setup();
    b.backend.state.analyzeDown = true;
    const r = await b.services.importCoursePack(pack);
    expect(r).toMatchObject({ texts: 0, textsFailed: 1 });
    b.backend.state.analyzeDown = false;
    return { ...b, id: r.courseId };
  }

  /** What Edit outline does when Save the outline is pressed. */
  async function saveOutline(
    services: Awaited<ReturnType<typeof setup>>["services"],
    id: string,
    rows?: Parameters<typeof services.editOutline>[1],
  ) {
    await services.editOutline(id, rows ?? (await services.outline(id)));
    await services.mapDecks(id, (await services.deckMapping(id)).current);
    await services.analyzeCourse(id);
  }

  it("saving the outline adds the texts that failed and leaves the pack's exercises and words", async () => {
    const { repo, services, id } = await correctedPack();
    const exercises = await repo.unitExercises(id, 1);
    const words = await repo.unitWords(id, 1);
    expect(exercises.map((e) => e.number)).toEqual([1, 7]);

    await saveOutline(services, id);
    expect((await services.unit(id, 1))?.texts[0]?.textId).toBeDefined();
    expect(await repo.unitExercises(id, 1)).toEqual(exercises);
    expect(await repo.unitWords(id, 1)).toEqual(words);
  });

  it("saving the outline reads an exercise and a word list the course does not have", async () => {
    const { repo, services, id } = await correctedPack();
    const pack7 = (await repo.unitExercises(id, 1))[1]!;
    await repo.appendAll([
      { type: "BookExerciseExtracted", courseId: id, unitN: 1, exercises: [pack7] },
      { type: "UnitWordsSet", courseId: id, unitN: 1, words: [] },
    ]);
    await saveOutline(services, id);
    const after = await repo.unitExercises(id, 1);
    expect(after.map((e) => e.number)).toEqual([1, 7]);
    expect(after[0]?.raw).toContain("Nijmegen");
    expect(after[1]).toEqual(pack7);
    expect((await repo.unitWords(id, 1)).map((w) => w.lemma)).toContain("fiets");
  });

  it("saving the outline fills in an answer that is not there and keeps the others", async () => {
    const { backend, repo, services, id } = await correctedPack();
    const [one] = await repo.unitExercises(id, 1);
    const { answer: _none, accept: _nor, ...open } = one!.items[1]!;
    void [_none, _nor];
    const items = [one!.items[0]!, open, { ...one!.items[1]!, answer: "wonen wij" }];
    await repo.append({
      type: "BookExerciseExtracted",
      courseId: id,
      unitN: 1,
      exercises: [{ ...one!, items }],
    });
    const present = { ik: "woon", jij: "woont", hij: "woont", wij: "wonen", jullie: "wonen" };
    backend.state.forms = { wonen: { present: { ...present, zij: "wonen" } } };
    await saveOutline(services, id);
    const after = (await repo.unitExercises(id, 1))[0]!.items;
    expect(after.map((it) => it.answer)).toEqual(["woont", "wonen", "wonen wij"]);
  });

  it("exercises and words go with their unit when a new unit before it gives it another number", async () => {
    const { repo, services, id } = await correctedPack();
    const exercises = await repo.unitExercises(id, 1);
    const words = await repo.unitWords(id, 1);
    const [theme, list] = await services.outline(id);
    await saveOutline(services, id, [
      { title: "Inhoud", pages: [1, 1], kind: "theme" },
      theme!,
      list!,
    ]);
    expect(await repo.unitExercises(id, 1)).toEqual([]);
    expect(await repo.unitWords(id, 1)).toEqual([]);
    expect(await repo.unitExercises(id, 2)).toEqual(exercises);
    expect(await repo.unitWords(id, 2)).toEqual(words);
  });

  it("exercises stay with their pages when a unit gets other pages and another title", async () => {
    const { repo, services, id } = await correctedPack();
    const exercises = await repo.unitExercises(id, 1);
    const [, list] = await services.outline(id);
    await saveOutline(services, id, [{ title: "Begin", pages: [1, 2], kind: "theme" }, list!]);
    expect(await repo.unitExercises(id, 1)).toEqual(exercises);
  });

  it("a pack of a course that is here already makes a second course and leaves the first as it is", async () => {
    const a = await preparedCourse();
    const pack = parseCoursePack(
      JSON.parse((await a.services.exportCoursePack(a.id, "full")).json),
    );
    const before = await snapshot(a.repo, a.services, a.id);
    const texts = (await a.services.listTexts()).length;
    const r = await a.services.importCoursePack(pack);
    expect(r.courseId).not.toBe(a.id);
    expect((await a.repo.courses()).map((c) => c.id).sort()).toEqual([a.id, r.courseId].sort());
    expect(await snapshot(a.repo, a.services, a.id)).toEqual(before);
    // Its texts are in Your texts already: they are counted and not added again.
    expect(r).toMatchObject({ texts: 1, textsFailed: 0 });
    expect(await a.services.listTexts()).toHaveLength(texts);
  });

  it("a pack whose save failed halfway makes one course when it is imported again", async () => {
    const a = await preparedCourse();
    const pack = parseCoursePack(
      JSON.parse((await a.services.exportCoursePack(a.id, "full")).json),
    );
    await a.repo.close();
    repoToClose = null;

    // The disk fails once, on the unit's word list, after the course itself was written.
    const b = await setup((d) => failOnce(d, (type) => type === "UnitWordsSet"));
    await expect(b.services.importCoursePack(pack)).rejects.toThrow("Disk is full");
    const r = await b.services.importCoursePack(pack);
    expect((await b.repo.courses()).map((c) => c.id)).toEqual([r.courseId]);
  });

  it("applies a structure pack, which holds none of the book's text, to your own copy of the book", async () => {
    const a = await preparedCourse();
    const out = await a.services.exportCoursePack(a.id, "structure");
    expect(out.fileName).toBe("mijn-boek.structure.vuurtoren-course.json");
    expect(out.json).not.toContain("Nijmegen");
    expect(out.json).not.toContain("fietst");
    await a.repo.close();
    repoToClose = null;

    const b = await setup();
    const pack = parseCoursePack(JSON.parse(out.json));
    await expect(b.services.importCoursePack(pack)).rejects.toThrow("Choose your own copy");
    const r = await b.services.importCoursePack(pack, { files: [new File(["a"], "mijn.pdf")] });
    expect(r).toMatchObject({ units: 2, matched: 1, missing: 0, fingerprint: 1 });
    const unit = await b.services.unit(r.courseId, 1);
    expect(unit?.unit.ankiDecks).toEqual(["Opmaat::Thema 01 - Kennismaken"]);
    expect(unit?.words.map((w) => w.lemma)).toEqual(["naam", "straat", "wonen", "fiets"]);
    // The pack's type; the items are read from your own pages (answers land on items it finds there).
    expect(unit?.exercises[0]).toMatchObject({ number: 1, type: "gapfill" });
    expect(unit?.exercises[0]?.raw).toContain("Nijmegen");
    expect(unit?.texts[0]?.textId).toBeDefined();
  });

  /** A structure pack of the prepared course, and a fresh database to import it into. */
  async function structurePack(driver?: (d: SqlDriver) => SqlDriver) {
    const a = await preparedCourse();
    const pack = parseCoursePack(
      JSON.parse((await a.services.exportCoursePack(a.id, "structure")).json),
    );
    await a.repo.close();
    repoToClose = null;
    return { ...(await setup(driver)), pack, files: [new File(["a"], "mijn.pdf")] };
  }

  it("a structure pack whose save failed halfway makes one course when it is imported again", async () => {
    // The disk fails once, on the exercises, after the course was made from your pages.
    const { repo, services, pack, files } = await structurePack((d) =>
      failOnce(d, (type) => type === "BookExerciseExtracted"),
    );
    await expect(services.importCoursePack(pack, { files })).rejects.toThrow("Disk is full");
    const r = await services.importCoursePack(pack, { files });
    expect((await repo.courses()).map((c) => c.id)).toEqual([r.courseId]);
  });

  it("a structure pack whose texts cannot be analysed makes one course and counts the texts", async () => {
    const { backend, repo, services, pack, files } = await structurePack();
    backend.state.analyzeDown = true;
    const r = await services.importCoursePack(pack, { files });
    expect(r).toMatchObject({ texts: 0, textsFailed: 1 });
    expect((await repo.courses()).map((c) => c.id)).toEqual([r.courseId]);
  });

  it("refuses a structure pack made for another book", async () => {
    const b = await setup();
    const pack = parseCoursePack({
      format: "vuurtoren-course-pack",
      version: 1,
      mode: "structure",
      exported: "2026-01-01T00:00:00.000Z",
      course: { title: "Ander boek", lang: "nl", source: { kind: "pdf" }, pageCount: 40 },
      fingerprint: {},
      units: [
        {
          n: 1,
          title: "Unit 1",
          pages: [1, 40],
          kind: "theme",
          ankiDecks: [],
          words: [],
          exercises: [],
        },
      ],
    });
    await expect(
      b.services.importCoursePack(pack, { files: [new File(["a"], "mijn.pdf")] }),
    ).rejects.toThrow("book of 40 pages; your file has 3");
    expect(await b.services.courseList()).toEqual([]);
  });
});
