import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { wordsHere } from "@app/core";
import { Button, Chip, PageSheet, Select } from "@app/ui";
import { errorText } from "../../services/errors.js";
import { useServices } from "../../services/context.js";
import type {
  CourseSourceInput,
  DeckMapping,
  ImportProgress,
  OutlineRow,
  PagePreview,
  PendingImport,
} from "../../services/courseTypes.js";
import type { CourseReviewPage, TextEdit } from "../../services/ocrReview.js";
import { useBrowserAppState } from "../../platform/canAddTexts.js";
import { useIsComputer } from "../../shell/isComputer.js";
import { usePageHeader } from "../../shell/ShellContext.js";
import { UpLink } from "../../shell/UpLink.js";
import { useWordsPlace } from "../settings/useWordsPlace.js";
import { AddCourse, type Chosen, Elsewhere } from "./AddCourse.js";
import { CourseReview } from "./CourseReview.js";
import { ImportSteps, ProgressBar, type Step } from "./ImportSteps.js";
import { forgetUnit } from "./lastUnit.js";
import { OutlineEditor } from "./OutlineEditor.js";
import {
  draftOf,
  type EditRow,
  keepDraft,
  outlineProblem,
  withIds,
  withoutIds,
} from "./outlineRows.js";
import "./courses.css";

/**
 * Add a course: the tabs, reading, the check, the outline, the Anki decks and the exercises.
 * With `courseId` it is Edit outline, which starts at the outline of that course.
 */
export function CourseImportScreen({ courseId: existing }: { courseId?: string }) {
  const services = useServices();
  const computer = useIsComputer(false);
  // The browser app without a server can't read the units' texts again, so it has no editor.
  const appState = useBrowserAppState();
  const closed = existing !== undefined && (appState === "alone" || appState === "unknown");
  const place = useWordsPlace();
  const anki = place === null ? null : place === "anki";
  usePageHeader("Courses");
  const qc = useQueryClient();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  const [step, setStep] = useState<Step>(existing ? "outline" : "upload");
  const [courseId, setCourseId] = useState<string | null>(existing ?? null);
  const [chosenBook, setChosenBook] = useState<Chosen>({ files: [], urls: "", title: "" });
  const page = useRef<HTMLDivElement>(null);
  const [progress, setProgress] = useState<ImportProgress | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rows, setRows] = useState<EditRow[]>([]);
  // The outline as it is stored, which a draft is kept beside.
  const base = useRef<OutlineRow[]>([]);
  const [saving, setSaving] = useState(false);
  // The rows are unsaved changes from an earlier visit.
  const [restored, setRestored] = useState(false);
  const [mapping, setMapping] = useState<DeckMapping | null>(null);
  const [chosen, setChosen] = useState<Record<number, string[]>>({});
  const [pages, setPages] = useState<PagePreview[] | undefined>(undefined);
  const [pending, setPending] = useState<PendingImport | null>(null);
  // The Check step: flagged pages wait here until the learner continues or skips.
  const [check, setCheck] = useState<CourseReviewPage[] | null>(null);
  const resolveCheck = useRef<((edits: Map<number, TextEdit[]> | null) => void) | null>(null);
  // Leaving the wizard during the check keeps the text as recognised.
  useEffect(() => () => resolveCheck.current?.(null), []);
  const review = {
    review: (pages: CourseReviewPage[]) =>
      new Promise<Map<number, TextEdit[]> | null>((resolve) => {
        if (!mounted.current) return resolve(null);
        resolveCheck.current = resolve;
        setCheck(pages);
        setStep("check");
      }),
  };
  const endCheck = (edits: Map<number, TextEdit[]> | null) => {
    resolveCheck.current?.(edits);
    resolveCheck.current = null;
    setCheck(null);
    setStep("ocr");
  };

  const fail = (e: unknown) => {
    if (mounted.current) setError(errorText(e));
  };

  // What was pressed is gone with its step: the focus goes to the new one.
  const shown = useRef(step);
  useEffect(() => {
    if (shown.current === step) return;
    shown.current = step;
    const at = page.current;
    (
      at?.querySelector<HTMLElement>("[data-step-focus]") ??
      at?.querySelector<HTMLElement>(".k-pagehead-title")
    )?.focus();
  }, [step]);

  const openOutline = (id: string, stored: OutlineRow[]) => {
    base.current = stored;
    const draft = draftOf(id, stored);
    setRestored(draft !== null);
    setRows(withIds(draft ?? stored));
  };
  const toStored = () => {
    if (!courseId) return;
    keepDraft(courseId, base.current, null);
    flushSync(() => {
      setRestored(false);
      setRows(withIds(base.current));
    });
    page.current?.querySelector<HTMLElement>(".cs-ol-title input")?.focus();
  };
  const editRows = (next: EditRow[]) => {
    setRows(next);
    if (courseId) keepDraft(courseId, base.current, next);
  };

  useEffect(() => {
    if (!existing) return;
    void services.outline(existing).then((r) => openOutline(existing, r), fail);
    void services.pagePreviews(existing).then(setPages, () => setPages(undefined));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing]);

  // A book whose reading was started earlier (the wizard was left): offer to continue it.
  useEffect(() => {
    if (existing) return;
    void services.pendingImport().then((p) => mounted.current && setPending(p));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [existing]);

  const toOutline = async (id: string) => {
    setCourseId(id);
    openOutline(id, await services.outline(id));
    setPages(await services.pagePreviews(id).catch(() => undefined));
    setStep("outline");
  };

  const resume = async () => {
    setError(null);
    setProgress(null);
    setStep("ocr");
    try {
      const id = await services.resumeImport((p) => mounted.current && setProgress(p), review);
      if (mounted.current) await toOutline(id);
    } catch (e) {
      fail(e);
      setPending(await services.pendingImport());
      setStep("upload");
    }
  };

  const start = async (input: CourseSourceInput) => {
    setError(null);
    setProgress(null);
    setStep("ocr");
    const onProgress = (p: ImportProgress) => mounted.current && setProgress(p);
    try {
      // A web page has no words to check.
      const id = await (input.kind === "url"
        ? services.importCourse(input, onProgress)
        : services.importCourse(input, onProgress, review));
      if (mounted.current) await toOutline(id);
    } catch (e) {
      fail(e);
      setStep("upload");
    }
  };

  const saveOutline = async () => {
    if (!courseId || saving) return;
    setError(null);
    setSaving(true);
    try {
      const outline = withoutIds(rows);
      await services.editOutline(courseId, outline);
      // Merge, Remove and Add renumber the units.
      const units = (of: OutlineRow[]) => JSON.stringify(of.map((r) => r.pages));
      if (units(outline) !== units(base.current)) forgetUnit(courseId);
      base.current = outline;
      keepDraft(courseId, outline, null);
      setRestored(false);
      const m = await services.deckMapping(courseId);
      // Words in Vuurtoren: nothing is asked, and only what was mapped before is stored.
      const here = wordsHere(await services.languageProfile());
      const decks = here
        ? m.current
        : {
            ...m.current,
            ...Object.fromEntries(
              Object.entries(m.suggested).filter(
                ([n]) => (m.current[Number(n)] ?? []).length === 0,
              ),
            ),
          };
      setMapping(m);
      setChosen(decks);
      if (!mounted.current) return;
      if (here) await finish(decks, "outline");
      else setStep("decks");
    } catch (e) {
      fail(e);
    } finally {
      setSaving(false);
    }
  };

  const finish = async (decks: Record<number, string[]>, from: Step) => {
    if (!courseId) return;
    setError(null);
    setProgress(null);
    setStep("analyze");
    try {
      await services.mapDecks(courseId, decks);
      await services.analyzeCourse(courseId, (p) => mounted.current && setProgress(p));
      await qc.invalidateQueries({ queryKey: ["courses"] });
      // Courses reads its unit ahead, so another outline must not find the old one.
      for (const key of ["course", "unit", "unit-sentences"])
        await qc.invalidateQueries({ queryKey: [key] });
      await qc.invalidateQueries({ queryKey: ["texts"] });
      if (mounted.current) setStep("done");
    } catch (e) {
      fail(e);
      setStep(from);
    }
  };

  const lede = `Check the units. ${computer ? "Click" : "Tap"} the page where a unit starts to move it.`;
  const problem = outlineProblem(rows, pages?.length ?? 0);
  // The outline of a course that is there has no steps before it, so it shows none.
  const bar = step !== "upload" && !(existing && step === "outline");

  return (
    <div
      ref={page}
      className={
        step === "outline" || step === "check"
          ? "page courses"
          : "page page--list courses cs-import"
      }
      data-look="0.5"
    >
      <PageSheet
        title={existing ? "Edit outline" : "Add a course"}
        back={
          existing ? (
            <UpLink to="/courses/$courseId" params={{ courseId: existing }}>
              <ArrowLeft size={16} aria-hidden /> <CourseTitle courseId={existing} />
            </UpLink>
          ) : (
            <UpLink to="/courses">
              <ArrowLeft size={16} aria-hidden /> Courses
            </UpLink>
          )
        }
        {...(existing && step === "outline" && !closed ? { line: lede } : {})}
      >
        {bar && anki !== null ? <ImportSteps step={step} anki={anki} /> : null}
        {error ? (
          <p className="error-text" role="alert">
            {error}
          </p>
        ) : null}

        {step === "upload" ? (
          <AddCourse
            chosen={chosenBook}
            onChosen={setChosenBook}
            onStart={(input) => void start(input)}
            onError={setError}
            pending={pending}
            onResume={() => void resume()}
            onStartOver={() => {
              void services.discardPendingImport();
              setPending(null);
            }}
            anki={anki}
          />
        ) : null}

        {step === "ocr" ? (
          <>
            <p className="page-lede">Reading the pages. You can leave and come back.</p>
            <ProgressBar p={progress} />
          </>
        ) : null}

        {step === "check" && check ? <CourseReview pages={check} onDone={endCheck} /> : null}

        {closed && appState === "alone" ? <Elsewhere /> : null}

        {step === "outline" && !closed ? (
          <>
            {existing ? null : <p className="page-lede">{lede}</p>}
            <div className="cs-restored" inert={saving}>
              {/* There before its line, so that the line is read when it comes. */}
              <p className="cs-note" role="status">
                {restored ? "You have not saved these changes yet." : null}
              </p>
              {restored ? (
                <Button variant="ghost" size="sm" onClick={toStored}>
                  Go back to the saved outline
                </Button>
              ) : null}
            </div>
            <OutlineEditor
              rows={rows}
              onChange={editRows}
              pages={pages}
              problem={problem}
              locked={saving}
              actions={
                <Button
                  variant="primary"
                  disabled={problem !== null}
                  aria-disabled={saving || undefined}
                  onClick={() => void saveOutline()}
                >
                  {existing ? "Save the outline" : "Continue"}
                </Button>
              }
            />
          </>
        ) : null}

        {step === "decks" && mapping ? (
          <>
            <p className="page-lede">
              Match each unit to the Anki decks that hold its words, or skip this step.
            </p>
            {mapping.decks.length === 0 ? (
              <p className="cs-note" role="note">
                Anki is not reachable, so no decks can be suggested. You can map them later.
              </p>
            ) : null}
            {rows
              .map((r, i) => ({ r, n: i + 1 }))
              .filter(({ r }) => r.kind === "theme")
              .map(({ r, n }) => {
                const picked = chosen[n] ?? [];
                return (
                  <div className="cs-deck-row" key={n}>
                    <strong dir="auto">{r.title}</strong>
                    <div>
                      <div className="row" style={{ flexWrap: "wrap", gap: 6 }}>
                        {picked.map((d) => (
                          <Chip key={d} tone="accent">
                            {d}{" "}
                            <button
                              type="button"
                              className="link-button"
                              aria-label={`Remove ${d} from ${r.title}`}
                              onClick={() =>
                                setChosen((c) => ({
                                  ...c,
                                  [n]: (c[n] ?? []).filter((x) => x !== d),
                                }))
                              }
                            >
                              ×
                            </button>
                          </Chip>
                        ))}
                      </div>
                      {mapping.decks.length > 0 ? (
                        <Select
                          value=""
                          placeholder="Add a deck"
                          onValueChange={(d) =>
                            setChosen((c) => ({ ...c, [n]: [...new Set([...(c[n] ?? []), d])] }))
                          }
                          options={mapping.decks
                            .filter((d) => !picked.includes(d))
                            .map((d) => ({ value: d, label: d }))}
                        />
                      ) : null}
                    </div>
                  </div>
                );
              })}
            <div className="cs-actions">
              <Button onClick={() => setStep("outline")}>Back</Button>
              <Button variant="primary" onClick={() => void finish(chosen, "decks")}>
                Find the exercises
              </Button>
            </div>
          </>
        ) : null}

        {step === "analyze" ? (
          <>
            <p className="page-lede">
              Recognizing exercises, working out answers and adding the reading texts to Your texts.
            </p>
            <ProgressBar p={progress} />
          </>
        ) : null}

        {step === "done" && courseId ? (
          <>
            <p className="page-lede" role="status" tabIndex={-1} data-step-focus="">
              The course is ready.
            </p>
            <div className="row">
              <Link to="/courses/$courseId" params={{ courseId }} className="k-btn k-btn--primary">
                Open the course
              </Link>
            </div>
          </>
        ) : null}
      </PageSheet>
    </div>
  );
}

/** The course's name, for the way back to it. */
function CourseTitle({ courseId }: { courseId: string }) {
  const services = useServices();
  const course = useQuery({
    queryKey: ["course", courseId],
    queryFn: () => services.course(courseId),
  });
  return <span dir="auto">{course.data?.course.title ?? "Back"}</span>;
}
