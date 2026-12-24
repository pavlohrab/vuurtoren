/** Course import: OCR job (resumable), outline, analysis of exercises, words and texts. */
import { plural } from "../../format.js";
import { deviceStorage } from "../../storage/local.js";
import {
  type Block,
  type Course,
  type CoursePack,
  type OcrPage,
  type Unit,
  applyStructure,
  assignKinds,
  detectOutline,
  readingTexts,
  recognizeExercises,
  segmentPages,
  stripRunningText,
  unitWordLists,
  validateOutline,
} from "@app/core";
import type { AppEvent } from "@app/db";
import { type CoursePage, type NlpClient, isOcrLang } from "@app/nlp-client";
import { type DeriveClient, deriveAnswers } from "../courseDerive.js";
import { type CourseReviewHandler, applyEditsToBlocks } from "../ocrReview.js";
import type {
  CourseImportOptions,
  CourseServices,
  CourseSourceInput,
  ImportProgress,
  OutlineRow,
  PagePreview,
  PendingImport,
} from "../courseTypes.js";
import type { CourseContext } from "./context.js";
import { OurError } from "../errors.js";

const PENDING_KEY = "vuurtoren.course.pendingImport";

/** ", about 3 minutes left" from seconds. */
function etaText(eta: number | null | undefined): string {
  if (eta === null || eta === undefined) return "";
  if (eta < 60) return ", less than a minute left";
  return `, about ${plural(Math.round(eta / 60), "minute")} left`;
}

/** Marker in the source reference of a text in Your texts: `course:<courseId>:<unit>`. */
const courseRef = (courseId: string, unitN: number) => `course:${courseId}:${unitN}`;

const POLL_MS = 1500;

const fileTitle = (name: string) =>
  name
    .replace(/\.[a-z0-9]{2,4}$/i, "")
    .replace(/[_-]+/g, " ")
    .trim();

export function createCourseImport(ctx: CourseContext) {
  const { deps, repo, clock, courseOrThrow } = ctx;

  const storage = deps.storage ?? deviceStorage();
  const readPending = (): PendingImport | null => {
    try {
      const raw = storage.getItem(PENDING_KEY);
      return raw ? (JSON.parse(raw) as PendingImport) : null;
    } catch {
      // Unreadable entry: nothing to resume (expected).
      return null;
    }
  };
  const writePending = (p: PendingImport | null) => {
    try {
      if (p) storage.setItem(PENDING_KEY, JSON.stringify(p));
      else storage.removeItem(PENDING_KEY);
    } catch {
      // Without storage an import cannot be resumed; it still works in one go.
    }
  };

  /** Poll an OCR job to the end; resolves with all pages. */
  async function pollPages(
    client: NlpClient,
    jobId: string,
    total: number,
    onProgress?: (p: ImportProgress) => void,
  ): Promise<CoursePage[]> {
    const pages: CoursePage[] = [];
    for (;;) {
      const st = await client.courseOcrStatus(jobId, pages.length);
      pages.push(...st.pages);
      const all = st.total || total;
      onProgress?.({
        stage: "ocr",
        done: st.done,
        total: all,
        message:
          st.done >= all
            ? `Read all ${all} pages`
            : `Reading page ${Math.min(st.done + 1, all)} of ${all}${etaText(st.eta)}`,
      });
      if (st.status === "error")
        throw new Error(st.error ?? "The text on the pages could not be read. Try again.");
      if (st.status === "done" && pages.length >= st.total) return pages;
      await new Promise((r) => setTimeout(r, deps.pollMs ?? POLL_MS));
    }
  }

  /**
   * Let the learner check the words the server flagged; returns the pages with their fixes.
   * Without a handler or flags, the pages come back as they are.
   */
  async function reviewPages(
    client: NlpClient,
    jobId: string,
    pages: CoursePage[],
    review: CourseReviewHandler | undefined,
  ): Promise<OcrPage[]> {
    const flagged = pages.filter((p) => p.review && p.review.flags.length > 0);
    if (!review || flagged.length === 0) return pages;
    const edits = await review(
      flagged.map((p) => ({
        n: p.n,
        text: p.text,
        flags: p.review?.flags ?? [],
        image: p.review?.image
          ? () =>
              client.courseOcrPageImage(jobId, p.n).then(
                (b) => URL.createObjectURL(b),
                () => null,
              )
          : null,
      })),
    );
    if (!edits) return pages;
    return pages.map((p) => {
      const pageEdits = edits.get(p.n);
      if (!pageEdits || pageEdits.length === 0) return p;
      const blocks = applyEditsToBlocks(p.blocks, pageEdits);
      return { ...p, blocks, text: blocks.map((b) => b.text).join("\n\n") };
    });
  }

  /** Start the server OCR job (remembered, so the wizard can be left); resolves with all pages. */
  async function ocrPages(
    files: readonly File[],
    meta: { title: string; kind: "pdf" | "images" },
    onProgress?: (p: ImportProgress) => void,
    review?: CourseReviewHandler,
  ): Promise<OcrPage[]> {
    const client = await deps.nlp();
    const lang = (await deps.settings()).lang;
    const job = await client.courseOcrStart(files, isOcrLang(lang) ? lang : "nl");
    writePending({
      jobId: job.id,
      title: meta.title,
      filename: files[0]?.name ?? "",
      kind: meta.kind,
      lang,
      total: job.total,
      startedAt: clock(),
    });
    const pages = await pollPages(client, job.id, job.total, onProgress);
    return reviewPages(client, job.id, pages, review);
  }

  /**
   * A course from recognised pages, with its draft outline, as the events that store it. Nothing
   * is written yet.
   */
  async function planCourse(
    pages: OcrPage[],
    title: string,
    source: Course["source"],
    onProgress?: (p: ImportProgress) => void,
    units?: (courseId: string) => Unit[],
  ): Promise<{ courseId: string; outline: Unit[]; blocks: Block[]; events: AppEvent[] }> {
    if (pages.every((p) => !p.text.trim())) throw new Error("No text was found in this file.");
    onProgress?.({ stage: "outline", done: 0, total: 1, message: "Finding units and exercises" });
    const courseId = crypto.randomUUID();
    const outline = units ? units(courseId) : detectOutline(pages, courseId);
    const blocks = assignKinds(
      segmentPages(
        stripRunningText(pages),
        outline.map((u) => u.pages[0]),
      ),
      outline,
    );
    const course: Course = {
      id: courseId,
      title: title || "Course",
      lang: (await deps.settings()).lang,
      source,
      pageCount: pages.length,
      created: clock(),
    };
    return {
      courseId,
      outline,
      blocks,
      events: [
        { type: "CourseImported", course },
        { type: "UnitDefined", courseId, units: outline },
        { type: "BlocksExtracted", courseId, blocks },
      ],
    };
  }

  /** Turn recognised pages into a saved course with its draft outline. */
  async function buildCourse(
    pages: OcrPage[],
    title: string,
    source: Course["source"],
    onProgress?: (p: ImportProgress) => void,
    units?: (courseId: string) => Unit[],
  ): Promise<string> {
    const plan = await planCourse(pages, title, source, onProgress, units);
    // One write, so a save that fails halfway leaves no course behind for a retry to double.
    await repo.appendAll(plan.events);
    onProgress?.({ stage: "outline", done: 1, total: 1, message: "Outline ready" });
    return plan.courseId;
  }

  async function resumeImport(
    onProgress?: (p: ImportProgress) => void,
    opts: CourseImportOptions = {},
  ): Promise<string> {
    const p = readPending();
    if (!p) throw new Error("There is no unfinished import.");
    const client = await deps.nlp();
    let pages: OcrPage[];
    try {
      pages = await pollPages(client, p.jobId, p.total, onProgress);
    } catch (e) {
      if (/unknown or expired|404/i.test(String((e as Error).message ?? e))) {
        writePending(null);
        throw new OurError(
          "The server that prepares texts no longer has this reading job (it was restarted, or the job finished more than an hour ago). Choose the file again: pages it already read come from its cache.",
          { cause: e },
        );
      }
      throw e;
    }
    pages = await reviewPages(client, p.jobId, pages as CoursePage[], opts.review);
    const id = await buildCourse(
      pages,
      p.title,
      { kind: p.kind, filename: p.filename },
      onProgress,
    );
    writePending(null);
    return id;
  }

  async function importCourse(
    input: CourseSourceInput,
    onProgress?: (p: ImportProgress) => void,
    opts: CourseImportOptions = {},
  ): Promise<string> {
    if (input.kind === "text") {
      const pages = input.text.split("\f").map((text, i) => ({ n: i + 1, text }));
      return buildCourse(pages, input.title, { kind: "text" }, onProgress);
    }
    if (input.kind === "url") {
      // One page and one unit per web page, titled by the page.
      const client = await deps.nlp();
      const pages: OcrPage[] = [];
      const titles: string[] = [];
      for (const [i, url] of input.urls.entries()) {
        onProgress?.({
          stage: "ocr",
          done: i,
          total: input.urls.length,
          message: `Reading page ${i + 1} of ${input.urls.length}`,
        });
        const r = await client.extractUrl(url);
        pages.push({ n: i + 1, text: `${r.title}\n\n${r.text}` });
        titles.push(r.title.trim() || `Page ${i + 1}`);
      }
      return buildCourse(pages, input.title, { kind: "url" }, onProgress, (courseId) =>
        titles.map((title, i) => ({
          courseId,
          n: i + 1,
          title,
          pages: [i + 1, i + 1] as [number, number],
          ankiDecks: [],
          kind: "theme" as const,
        })),
      );
    }
    const first = input.files[0];
    if (!first) throw new Error("Choose a file first.");
    const title = input.title?.trim() || fileTitle(first.name);
    const pages = await ocrPages(input.files, { title, kind: input.kind }, onProgress, opts.review);
    const id = await buildCourse(
      pages,
      title,
      { kind: input.kind, filename: first.name },
      onProgress,
    );
    writePending(null);
    return id;
  }

  async function editOutline(courseId: string, rows: OutlineRow[]): Promise<void> {
    const course = await courseOrThrow(courseId);
    const problem = validateOutline(rows, course.pageCount);
    if (problem) throw new Error(problem);
    const titles = rows.map((r, i) => r.title.trim() || `Unit ${i + 1}`);
    const renamed = course.units.filter((u) => !titles.includes(u.title));
    const units: Unit[] = rows.map((r, i) => {
      const title = titles[i]!;
      // A unit keeps its decks by its title, and when the title is new, by its pages.
      const before =
        course.units.find((u) => u.title === title) ??
        renamed.find((u) => u.pages[0] === r.pages[0] && u.pages[1] === r.pages[1]);
      return {
        courseId,
        n: i + 1,
        title,
        pages: r.pages,
        kind: r.kind,
        ankiDecks: before?.ankiDecks ?? [],
      };
    });
    const read = await repo.courseBlocks(courseId);
    const blocks = assignKinds(read, units);
    // One write, so a save that fails halfway leaves no exercises with another unit's number.
    await repo.appendAll([
      { type: "UnitDefined", courseId, units },
      { type: "BlocksExtracted", courseId, blocks },
      ...(await carryContent(course.units, units, read, blocks)),
    ]);
  }

  /**
   * The exercises and words the course has, moved to the units of a new outline: exercises by their
   * pages, words with their unit. A pack's or the user's own corrections are in no other place.
   */
  async function carryContent(
    from: readonly Unit[],
    to: readonly Unit[],
    blocksBefore: readonly Block[],
    blocksNow: readonly Block[],
  ): Promise<AppEvent[]> {
    const had = await Promise.all(
      from.map(async (unit) => ({
        unit,
        exercises: await repo.unitExercises(unit.courseId, unit.n),
        words: await repo.unitWords(unit.courseId, unit.n),
      })),
    );
    const listsBefore = unitWordLists(blocksBefore, from);
    const listsNow = unitWordLists(blocksNow, to);
    const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
    const events: AppEvent[] = [];
    for (const { courseId, n: unitN, title, pages } of to) {
      const samePages = had.filter((h) => same(h.unit.pages, pages));
      const before =
        samePages.find((h) => h.unit.title === title) ??
        had.find((h) => h.unit.title === title) ??
        samePages[0];
      const exercises =
        samePages[0]?.exercises ??
        had.flatMap((h) => h.exercises).filter((e) => e.page >= pages[0] && e.page <= pages[1]);
      // Of the words, only what the new outline reads differently from the old one changes.
      let words = before?.words ?? [];
      if (before && words.length > 0) {
        const was = new Set(listsBefore.get(before.unit.n)?.map((w) => w.lemma));
        const now = listsNow.get(unitN) ?? [];
        const kept = words.filter((w) => !was.has(w.lemma) || now.some((x) => x.lemma === w.lemma));
        const added = now.filter(
          (w) => !was.has(w.lemma) && !kept.some((x) => x.lemma === w.lemma),
        );
        words = [...kept, ...added];
      }
      const old = had.find((h) => h.unit.n === unitN);
      if (!same(old?.exercises ?? [], exercises))
        events.push({ type: "BookExerciseExtracted", courseId, unitN, exercises });
      if (!same(old?.words ?? [], words))
        events.push({ type: "UnitWordsSet", courseId, unitN, words });
    }
    return events;
  }

  // ------------------------------------------------------------------ analysis

  /**
   * The exercises and word lists of the theme units, read from the blocks, as events. Nothing is
   * written, so a pack can store its new course together with them.
   */
  async function unitAnalysis(
    courseId: string,
    units: readonly Unit[],
    blocks: readonly Block[],
    onProgress?: (p: ImportProgress) => void,
    overlay?: CoursePack,
  ) {
    const client = await deps.nlp();
    const derive: DeriveClient = {
      // Forms are optional (fewer matches); an outage shows in the degraded indicator.
      forms: (lang, lemmas) => client.forms(lang, lemmas).catch(() => ({})),
      analyzeText: (lang, texts) => client.analyzeText(lang, texts),
    };
    const themes = units.filter((u) => u.kind === "theme" || u.kind === "other");
    const wordLists = unitWordLists(blocks, units);

    let step = 0;
    let matched = 0;
    let missing = 0;
    const total = themes.length * 2 + 1;
    const events: AppEvent[] = [];
    for (const unit of themes) {
      onProgress?.({
        stage: "exercises",
        done: step++,
        total,
        message: `Exercises of ${unit.title}`,
      });
      const inUnit = blocks.filter((b) => b.page >= unit.pages[0] && b.page <= unit.pages[1]);
      const previous = await repo.unitExercises(courseId, unit.n);
      // What the unit has stays as it is, so only an exercise or an answer it lacks is added.
      const fresh = recognizeExercises(inUnit).filter(
        (e) => !previous.some((p) => p.number === e.number),
      );
      let exercises = fresh.length
        ? [...previous, ...fresh].sort((a, b) => a.page - b.page || a.number - b.number)
        : previous;
      const own = exercises;
      exercises = (await deriveAnswers(own, derive)).map((e, i) => ({
        ...e,
        items: e.items.map((it, k) => {
          const mine = own[i]?.items[k];
          return mine && (mine.answer || !it.answer) ? mine : it;
        }),
      }));
      const packUnit = overlay?.units.find((u) => u.n === unit.n);
      if (packUnit) {
        const applied = applyStructure(exercises, packUnit.exercises);
        exercises = applied.exercises;
        matched += applied.matched;
        missing += applied.missing;
      }
      events.push({ type: "BookExerciseExtracted", courseId, unitN: unit.n, exercises });
      const words = packUnit?.words.length ? packUnit.words : wordLists.get(unit.n);
      // Words from Anki only stand in for a word list, so the book's own list replaces them.
      const listed = (await repo.unitWords(courseId, unit.n)).some((w) => w.source !== "anki");
      if (words && words.length > 0 && !listed) {
        events.push({ type: "UnitWordsSet", courseId, unitN: unit.n, words });
      }
    }
    return { events, themes, matched, missing, step, total };
  }

  async function analyzeCourse(
    courseId: string,
    onProgress?: (p: ImportProgress) => void,
  ): Promise<{ matched: number; missing: number; texts: number; textsFailed: number }> {
    const course = await courseOrThrow(courseId);
    const blocks = await repo.courseBlocks(courseId);
    const a = await unitAnalysis(courseId, course.units, blocks, onProgress);
    await repo.appendAll(a.events);
    const texts = await importUnitTexts(courseId, a.themes, blocks, onProgress, a.step, a.total);
    onProgress?.({ stage: "done", done: a.total, total: a.total, message: "Course ready" });
    deps.changed();
    return { matched: a.matched, missing: a.missing, ...texts };
  }

  /** Add the reading texts and transcripts of units to Your texts (skipping ones already there). */
  async function importUnitTexts(
    courseId: string,
    units: readonly Unit[],
    blocks: readonly Block[],
    onProgress: ((p: ImportProgress) => void) | undefined,
    step: number,
    total: number,
  ): Promise<{ texts: number; textsFailed: number }> {
    const library = await repo.listTexts();
    let texts = 0;
    let textsFailed = 0;
    let firstError: unknown = null;
    for (const unit of units) {
      onProgress?.({ stage: "texts", done: step++, total, message: `Texts of ${unit.title}` });
      for (const t of readingTexts(blocks, unit)) {
        if (library.some((x) => x.title === t.title || x.title === t.oldTitle)) {
          texts++;
          continue;
        }
        try {
          await deps.importText({
            kind: "paste",
            title: t.title,
            content: t.text,
            ref: courseRef(courseId, unit.n),
          });
          texts++;
        } catch (e) {
          textsFailed++;
          firstError ??= e;
          // Without the language server no text can be analysed: stop trying.
          if (texts === 0 && textsFailed >= 2) throw e;
        }
      }
    }
    if (texts === 0 && firstError) throw firstError;
    return { texts, textsFailed };
  }

  // ------------------------------------------------------------------ outline editor

  async function pagePreviews(courseId: string): Promise<PagePreview[]> {
    const course = await courseOrThrow(courseId);
    const blocks = await repo.courseBlocks(courseId);
    const byPage = new Map<number, string[]>();
    for (const b of blocks) {
      const lines = byPage.get(b.page) ?? [];
      if (lines.length >= 3) continue;
      const own = [b.label, ...b.text.split("\n")]
        .map((l) => l?.trim() ?? "")
        .filter((l) => /\p{L}{3}/u.test(l));
      byPage.set(b.page, [...lines, ...own].slice(0, 3));
    }
    return Array.from({ length: course.pageCount }, (_, i) => ({
      n: i + 1,
      lines: byPage.get(i + 1) ?? [],
    }));
  }

  return {
    readPending,
    writePending,
    ocrPages,
    planCourse,
    unitAnalysis,
    importUnitTexts,
    services: {
      importCourse,
      async pendingImport() {
        return readPending();
      },
      resumeImport,
      async discardPendingImport() {
        const p = readPending();
        writePending(null);
        if (p) {
          try {
            await (await deps.nlp()).courseOcrCancel(p.jobId);
          } catch {
            // Already finished or gone.
          }
        }
      },
      async analyzeCourse(courseId: string, onProgress?: (p: ImportProgress) => void) {
        await analyzeCourse(courseId, onProgress);
      },
      async outline(courseId: string): Promise<OutlineRow[]> {
        return (await courseOrThrow(courseId)).units.map((u) => ({
          title: u.title,
          pages: u.pages,
          kind: u.kind,
        }));
      },
      editOutline,
      pagePreviews,
    } satisfies Partial<CourseServices>,
  };
}

export type CourseImport = ReturnType<typeof createCourseImport>;
