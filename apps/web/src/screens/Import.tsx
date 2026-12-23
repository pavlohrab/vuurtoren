import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { ArrowLeft, Camera, FileText, UploadCloud } from "lucide-react";
import { Fragment, useEffect, useMemo, useReducer, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { Button, Input, Spinner, Tabs, Textarea, useToast } from "@app/ui";
import { useOcrAvailable } from "../desktop/DesktopSetup.js";
import { sharedFor } from "../platform/share.js";
import { useServices } from "../services/context.js";
import type { ImportInput } from "../services/types.js";
import { type ImportRun, textImports, useTextImports } from "../services/textImports.js";
import { ImportStatus } from "./ImportStatus.js";
import { ErrorNotice } from "../shell/ErrorNotice.js";
import {
  type CheckedText,
  ImportCancelledError,
  type OcrReviewDoc,
  type ReviewImage,
  type ReviewState,
  acceptAll,
  acceptAllSuggestions,
  changedCount,
  checkedText,
  initReview,
  openCount,
  pendingCount,
  readingsToPick,
  ScanKeptError,
  suggestionCount,
} from "../services/ocrReview.js";
import { OcrReview } from "./ocr/OcrReview.js";
import { ScanPick, usePageScanner } from "./import/ScanPick.js";
import { SAVED_SCANS_KEY, SavedScans } from "./import/SavedScans.js";
import { NoTextFound, emptyPagesLine } from "./import/NoTextFound.js";
import { scanUnavailableLine, type ScanUnavailable } from "../platform/pageScan.js";
import { useCanAddTexts } from "../platform/canAddTexts.js";
import {
  ADD_TEXTS_ELSEWHERE,
  CAREFUL_DROPPED,
  CAREFUL_SKIPPED,
  NO_LANGUAGE_SERVER_SAID,
} from "../services/errors.js";
import { DOWNLOAD_URL } from "../platform/demoSite.js";
import { useBrowserAppState } from "../platform/canAddTexts.js";
import { useImportServer } from "../platform/importServer.js";
import { PageHeader } from "../shell/PageHeader.js";
import { refreshTexts } from "../shell/useResumeImports.js";
import { StoryForm, useAIReady, type StoryPreset } from "./StoryForm.js";
import { UpLink } from "../shell/UpLink.js";

type Kind = "paste" | "url" | "pdf" | "image";
type Tab = Kind | "story";

/** Tab names in the URL (?tab=web) and the import kind behind each. */
const TAB_OF: Record<string, Tab> = {
  paste: "paste",
  web: "url",
  pdf: "pdf",
  photo: "image",
  story: "story",
};
const PARAM_OF: Record<Tab, string> = {
  paste: "paste",
  url: "web",
  pdf: "pdf",
  image: "photo",
  story: "story",
};

/** A finger, not a mouse: no drag and drop, and a camera may be at hand. */
function useTouch(): boolean {
  const [touch] = useState(
    () =>
      typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches === true,
  );
  return touch;
}

interface FilePickProps {
  kind: "pdf" | "image";
  file: File | null;
  onFile: (f: File | null) => void;
}

/**
 * Choose a PDF or a photo. With a mouse: a box to click or drop on. With a finger: Choose PDF,
 * or Choose photo and Take photo (the camera). Once chosen, the file stays in view (a photo as
 * a preview) with Replace and Remove, also when the import fails, until it is removed.
 */
function FilePick({ kind, file, onFile }: FilePickProps) {
  const touch = useTouch();
  const pick = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(false);
  const preview = useMemo(
    () =>
      file && kind === "image" && typeof URL.createObjectURL === "function"
        ? URL.createObjectURL(file)
        : null,
    [file, kind],
  );
  useEffect(
    () => () => {
      if (preview) URL.revokeObjectURL(preview);
    },
    [preview],
  );
  const accept = kind === "pdf" ? "application/pdf" : "image/*";
  const noun = kind === "pdf" ? "PDF" : "photo";
  const inputs = (
    <>
      <input
        ref={pick}
        type="file"
        accept={accept}
        hidden
        aria-label={touch ? `Choose ${noun}` : `Choose a ${noun} or drop it here`}
        onChange={(e) => {
          onFile(e.target.files?.[0] ?? null);
          e.target.value = "";
        }}
      />
      {kind === "image" ? (
        <input
          ref={camera}
          type="file"
          accept="image/*"
          capture="environment"
          hidden
          aria-label="Take photo"
          onChange={(e) => {
            onFile(e.target.files?.[0] ?? null);
            e.target.value = "";
          }}
        />
      ) : null}
    </>
  );
  if (file) {
    return (
      <div className="file-chosen">
        {inputs}
        {preview ? (
          <img
            className="file-chosen-preview"
            src={preview}
            alt={`The chosen photo, ${file.name}`}
          />
        ) : null}
        <p className="file-chosen-name">
          <FileText size={16} aria-hidden /> {file.name}
        </p>
        <div className="row">
          <Button size="sm" onClick={() => pick.current?.click()}>
            Replace
          </Button>
          <Button size="sm" variant="ghost" onClick={() => onFile(null)}>
            Remove
          </Button>
        </div>
      </div>
    );
  }
  if (touch) {
    return (
      <div className="file-picks row">
        {inputs}
        <Button variant="primary" onClick={() => pick.current?.click()}>
          <UploadCloud size={16} aria-hidden /> Choose {noun}
        </Button>
        {kind === "image" ? (
          <Button onClick={() => camera.current?.click()}>
            <Camera size={16} aria-hidden /> Take photo
          </Button>
        ) : null}
      </div>
    );
  }
  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setActive(false);
    onFile(e.dataTransfer.files[0] ?? null);
  };
  return (
    <div
      className="dropzone"
      data-active={active}
      role="button"
      tabIndex={0}
      onClick={() => pick.current?.click()}
      onKeyDown={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          pick.current?.click();
        }
      }}
      onDragOver={(e) => {
        e.preventDefault();
        setActive(true);
      }}
      onDragLeave={() => setActive(false)}
      onDrop={onDrop}
    >
      <UploadCloud size={24} aria-hidden />
      <span>{`Choose a ${noun} or drop it here`}</span>
      {inputs}
    </div>
  );
}

/** The page photos of each check screen, loaded so far (null: it could not be loaded). */
const loadedPhotos = new WeakMap<OcrReviewDoc, Map<number, ReviewImage | null | undefined>>();

/**
 * The check screen's page pictures: a page's own, or its photo, loaded once the screen first
 * shows that page (undefined while it loads; null when there is none or it could not be loaded).
 */
function usePagePictures(doc: OcrReviewDoc | undefined) {
  const [, redraw] = useReducer((x: number) => x + 1, 0);
  return (n: number): ReviewImage | null | undefined => {
    const page = doc?.pages.find((p) => p.n === n);
    if (!doc || !page) return null;
    if (page.image)
      return {
        src: page.image,
        ...(page.width ? { width: page.width } : {}),
        ...(page.height ? { height: page.height } : {}),
      };
    const load = doc.photo;
    if (!load) return null;
    let loaded = loadedPhotos.get(doc);
    if (!loaded) loadedPhotos.set(doc, (loaded = new Map()));
    if (loaded.has(n)) return loaded.get(n);
    const got = loaded;
    got.set(n, undefined);
    load(n).then(
      (img) => {
        got.set(n, img);
        redraw();
      },
      (e: unknown) => {
        console.warn(`Could not load the photo of page ${n}:`, e);
        got.set(n, null);
        redraw();
      },
    );
    return undefined;
  };
}

/**
 * The texts being added that were started with careful mode ticked, and the provider the tick
 * named. Try again keeps careful mode only while that provider still offers it.
 */
const carefulJobs = new Map<string, string>();

/**
 * Add text: paste, a web page, a PDF, a photo, or a story written by the AI provider. Shows
 * progress, then opens the reader.
 */
export function ImportScreen() {
  const services = useServices();
  const navigate = useNavigate();
  const router = useRouter();
  const search: {
    tab?: string;
    topic?: string;
    grammar?: string;
    course?: string;
    unit?: string;
    shared?: string;
    url?: string;
  } = useSearch({ from: "/import" });
  const aiReady = useAIReady();
  const appState = useBrowserAppState();
  const alone = appState === "alone";
  const qc = useQueryClient();
  const toast = useToast();
  // False once the learner has left this page; a finished import then must not pull them back.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);

  // Photo import needs text recognition on the language server.
  const ocr = useOcrAvailable();
  // Asked again on each open, not after the 5 minutes its answer is kept: a server that can't be
  // reached is then known before anything is sent.
  useEffect(() => {
    void qc.invalidateQueries({ queryKey: ["ocr-available"] });
  }, [qc]);
  // A phone has no language server of its own: without its server, or its computer on the same
  // Wi-Fi, a new text cannot be prepared here, so say so before anything is typed.
  const importServer = useImportServer();
  const noServer = importServer === "none";
  // Scan pages (Android): Google's scanner, the pages read on the phone.
  const pageScan = usePageScanner();
  const [scanUnavailable, setScanUnavailable] = useState<ScanUnavailable | null>(null);
  const scanState = scanUnavailable
    ? { ok: false as const, reason: scanUnavailable }
    : (pageScan?.state ?? null);
  // A scan is read by the language server (the server's, or the paired computer's). Scan pages
  // works without one: the scan then waits on the phone, and Finish reads it once one answers.
  const canAddTexts = useCanAddTexts();
  const canFinish = canAddTexts && importServer === "ready";
  // Why Finish waits, under Saved scans. A paired computer's trouble already stands at the top.
  // A phone synced with its server that can't reach it now: Scan pages keeps the scan on the
  // phone, and Paste, Web link and PDF say that they need the server.
  const serverAway = importServer === "ready" && !canAddTexts;
  const finishWaits =
    importServer === "none"
      ? "You can finish a saved scan once your phone is connected to your server or your computer."
      : serverAway
        ? "You can finish a saved scan when your server can be reached."
        : null;
  // Choose photo sends the photo to the server: not while it can't be reached, whatever its
  // last `/health` said. Scan pages stays, and keeps the scan on the phone.
  const readsPhotos = ocr && !serverAway;
  /** The last scan was saved on the phone because no language server answered: where it waits. */
  const [scanKept, setScanKept] = useState<string | null>(null);
  // A server or computer that can't read the photos of scanned pages reads them from the words
  // found on the phone (`/ocr/text`): a line under Scan pages says so.
  const scanNote = useQuery({
    queryKey: ["scan-note"],
    queryFn: () => services.scanNote(),
    enabled: pageScan !== null && importServer === "ready",
    staleTime: 5 * 60_000,
    retry: false,
  }).data;
  const [scanning, setScanning] = useState(false);
  /** The scan the page waits for; a late answer to an earlier one is ignored. */
  const scanToken = useRef(0);
  /** The scanner itself failed: Try again opens it again. */
  const [scanError, setScanError] = useState<unknown>(null);
  /** Google's scanner could not be downloaded; often passing, so Scan pages stays. */
  const [scanModule, setScanModule] = useState(false);
  const photoTab = ocr || pageScan !== null;
  const asked = TAB_OF[search.tab ?? "paste"] ?? "paste";
  const tab: Tab =
    (asked === "image" && !photoTab) || (asked === "story" && !aiReady) ? "paste" : asked;
  const kind: Kind = tab === "story" ? "paste" : tab;
  const setTab = (t: Tab) =>
    void navigate({
      to: "/import",
      search: t === "paste" ? {} : { tab: PARAM_OF[t] },
      replace: true,
    });
  const storyPreset: StoryPreset = {
    ...(search.topic ? { topic: search.topic } : {}),
    ...(search.grammar ? { grammarTopic: search.grammar } : {}),
    ...(search.course && search.unit && Number.isFinite(Number(search.unit))
      ? { unit: { courseId: search.course, unitN: Number(search.unit) } }
      : {}),
  };
  // Careful mode: the page photos go to the AI provider only with this tick, off on every visit.
  const carefulStatus = useQuery({
    queryKey: ["careful-status"],
    queryFn: () => services.carefulStatus(),
    refetchOnMount: "always",
  }).data;
  // A chosen photo goes to careful mode only when the server reads it as a page.
  const photoPages =
    useQuery({
      queryKey: ["reads-photo-pages"],
      queryFn: () => services.readsPhotoPages(),
      refetchOnMount: "always",
      retry: false,
    }).data === true;
  const [careful, setCareful] = useState(false);
  // The texts whose Try again went without careful mode: each says so under its status.
  const [notCareful, setNotCareful] = useState<ReadonlySet<string>>(new Set());
  const [title, setTitle] = useState("");
  const [content, setContent] = useState("");
  const [url, setUrl] = useState("");
  // Shared from another app (Android): fill the link or the text in, for the learner to add.
  // Each share has its own id; it fills the fields once (state set while rendering, as React
  // recommends for state that follows a prop).
  const [sharedSeen, setSharedSeen] = useState<string | undefined>(undefined);
  if (search.shared && search.shared !== sharedSeen) {
    setSharedSeen(search.shared);
    const shared = sharedFor(search.shared);
    if (shared?.kind === "url") setUrl(shared.url);
    else if (shared?.kind === "paste") setContent(shared.text);
  }
  // A link given in ?url (the full article of a news text) fills the field once, the same way.
  const [urlSeen, setUrlSeen] = useState<string | undefined>(undefined);
  if (search.url && search.url !== urlSeen) {
    setUrlSeen(search.url);
    setUrl(search.url);
  }
  // One file per tab, so a PDF can never be submitted as a photo (or the other way round).
  const [pdfFile, setPdfFile] = useState<File | null>(null);
  const [imageFile, setImageFile] = useState<File | null>(null);
  // The texts being added (also those started before this visit to the page), and their errors.
  const imports = useTextImports();
  const busy = imports.some((j) => j.state === "preparing");
  // The scans being added now: Saved scans leaves them out.
  const addingScans = new Set(
    imports.flatMap((j) => {
      const input = j.state === "preparing" ? textImports.input(j.id) : undefined;
      return input?.kind === "scan" ? [input.scan.id] : [];
    }),
  );
  // The OCR review step: the recognized text waits on its import (textImports) until the
  // learner checks it, also when they leave this page and come back.
  const waiting = imports.find((j) => j.review);
  const [checking, setChecking] = useState<{ id: string; state: ReviewState } | null>(null);
  if (waiting?.review && checking?.id !== waiting.id)
    setChecking({
      id: waiting.id,
      state: initReview(waiting.review.text, waiting.review.flags, waiting.review),
    });
  const review: { doc: OcrReviewDoc; state: ReviewState } | null =
    waiting?.review && checking?.id === waiting.id
      ? { doc: waiting.review, state: checking.state }
      : null;
  const picture = usePagePictures(review?.doc);
  const setReview = (next: { state: ReviewState }) =>
    waiting && setChecking({ id: waiting.id, state: next.state });
  const finishReview = (checked: CheckedText | null) => {
    if (waiting) textImports.answer(waiting.id, checked);
    setChecking(null);
  };

  const input = (): ImportInput | null => {
    if (kind === "paste")
      return content.trim()
        ? { kind, content, ...(title.trim() ? { title: title.trim() } : {}) }
        : null;
    if (kind === "url") return url.trim() ? { kind, url: url.trim() } : null;
    if (kind === "image" && !readsPhotos) return null;
    const file = kind === "pdf" ? pdfFile : imageFile;
    return file ? { kind, file, ...(title.trim() ? { title: title.trim() } : {}) } : null;
  };
  // Scan pages works away from the server (offered, or maybe once the scanner answers): the line
  // that the tab needs the server stays off the Photo tab then.
  const scansHere = scanState === "checking" || scanState?.ok === true;
  const needsServer = serverAway && tab !== "story" && !(kind === "image" && scansHere);
  const ready = input() !== null && !serverAway;

  // The import runs in textImports, so leaving the page does not stop it or hide it.
  const runWith =
    (carefulRun: boolean): ImportRun =>
    (payload, { onProgress, ...opts }) =>
      services.importText(payload, onProgress, {
        ...opts,
        ...(carefulRun ? { careful: true } : {}),
      });
  /** Careful mode for `payload`: ticked, available, and a photo or a scan. */
  const carefulFor = (payload: ImportInput) =>
    careful &&
    carefulStatus?.available === true &&
    (payload.kind === "image" || payload.kind === "scan");

  /** Open the new text once it is ready, if the learner is still here. */
  const follow = async (done: Promise<string>, kind: ImportInput["kind"]) => {
    try {
      const id = await done;
      if (kind === "scan") void qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY });
      await refreshTexts(qc);
      // Still on Add text (a lazily loaded screen keeps this one mounted while it loads).
      if (mounted.current && router.latestLocation.pathname === "/import")
        await navigate({ to: "/read/$textId", params: { textId: id } });
      else toast("Text added", "It is in Your texts on Read.");
    } catch (e) {
      if (kind === "scan") void qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY });
      if (e instanceof ImportCancelledError) return;
      if (e instanceof ScanKeptError) {
        if (mounted.current) setScanKept(e.message);
        else toast(e.message);
        return;
      }
      // A failed live import may still have changed the library (e.g. saved before analysis).
      void qc.invalidateQueries({ queryKey: ["texts"] });
      // Here the error stands under the form; elsewhere Your texts on Read shows it.
      if (!mounted.current)
        toast("This text could not be added.", "Open it in Your texts on Read to see why.");
    }
  };

  /** `given`: a scan, kept on the phone when no server answers. Else the form, once it is ready. */
  const submit = async (given?: ImportInput) => {
    const payload = given ?? (ready ? input() : null);
    if (!payload) return;
    setScanError(null);
    setScanKept(null);
    const carefulRun = carefulFor(payload);
    const job = textImports.start(payload, runWith(carefulRun));
    if (carefulRun && carefulStatus) carefulJobs.set(job.id, carefulStatus.provider);
    await follow(job.done, payload.kind);
  };

  /**
   * Retry a text. One started with careful mode stays careful only while careful mode is still
   * available with the provider the tick named; else the photos go nowhere.
   */
  const retryJob = async (id: string, kind: ImportInput["kind"]) => {
    const named = carefulJobs.get(id);
    const now = named === undefined ? null : await services.carefulStatus().catch(() => null);
    const carefulRun = now?.available === true && now.provider === named;
    if (!carefulRun && named !== undefined) {
      carefulJobs.delete(id);
      setNotCareful((ids) => new Set(ids).add(id));
    }
    await follow(textImports.retry(id, runWith(carefulRun)), kind);
  };

  /** Whether a text other than `except` (No text found's scan, being canceled) is prepared. */
  const busyBut = (except?: string) =>
    imports.some((j) => j.state === "preparing" && j.id !== except);

  /**
   * Open Google's scanner; after its Done the pages are read and the text prepared at once.
   * No text found's Try again passes its import (`except`, being canceled but not yet gone) and
   * its scan (`replaces`), deleted from the phone only once the new scan is there.
   */
  const startScan = async ({
    except,
    replaces,
  }: { except?: string; replaces?: string } = {}): Promise<ScanUnavailable | undefined> => {
    if (!pageScan || scanning || busyBut(except)) return;
    const token = ++scanToken.current;
    setScanning(true);
    setScanModule(false);
    setScanError(null);
    setScanKept(null);
    try {
      const r = await pageScan.scanner.scan();
      if (token !== scanToken.current) return;
      if ("unavailable" in r) {
        if (r.unavailable === "module") setScanModule(true);
        else setScanUnavailable(r.unavailable);
        return r.unavailable;
      } else if ("id" in r) {
        if (replaces) discardScan(replaces);
        void submit({ kind: "scan", scan: r, ...(title.trim() ? { title: title.trim() } : {}) });
      }
    } catch (e) {
      if (token === scanToken.current && mounted.current) setScanError(e);
    } finally {
      if (token === scanToken.current && mounted.current) setScanning(false);
    }
  };
  /** The file picker Choose photo falls back on when the scanner does not open. */
  const gallery = useRef<HTMLInputElement>(null);
  /**
   * Choose photo: Google's scanner (its gallery button). When the scanner does not open, the file
   * picker in the same tap; once it could not be downloaded, the file picker straight away.
   */
  const choosePhoto = async () => {
    if (scanModule || (await startScan())) gallery.current?.click();
  };
  // Android may close the app while Google's scanner is open; the answer is then lost here (the
  // scan is kept on the phone and listed under Saved scans). Back on the page with no answer
  // within 10 s: stop waiting.
  useEffect(() => {
    if (!scanning) return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const onVisible = () => {
      if (document.visibilityState !== "visible") return;
      clearTimeout(timer);
      const token = scanToken.current;
      timer = setTimeout(() => {
        if (token !== scanToken.current) return;
        scanToken.current++;
        setScanning(false);
        void qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY });
      }, 10_000);
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      clearTimeout(timer);
    };
  }, [scanning, qc]);

  const titleField = (
    <Input label="Title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} />
  );
  // Scan pages and Choose photo only; like Check the Dutch on Write with AI.
  const carefulTick = carefulStatus?.available ? (
    <label className="import-check">
      <input
        type="checkbox"
        checked={careful}
        disabled={busy}
        onChange={(e) => setCareful(e.target.checked)}
      />
      <span>
        {/* Pavlo's wording (spec "Decided by Pavlo", .plan/notes/imports/spec.md): a cautious
            figure under the measured gain, WER 15.9% to 3.8% on nine scanned pages. */}
        Make the sentences better with AI (about 50% fewer mistakes).{" "}
        <span className="k-hint import-check__hint">
          The page photos and the text we read go to {carefulStatus.provider}.
        </span>
      </span>
    </label>
  ) : null;

  /** The scan on the phone that the check screen is for, if it is one. */
  const waitingScan = () => {
    const input = waiting ? textImports.input(waiting.id) : undefined;
    return input?.kind === "scan" ? input.scan.id : undefined;
  };
  /** Leaving the check screen for good: the scan is removed from the phone. */
  function discardScan(id = waitingScan()) {
    if (id && pageScan)
      void pageScan.scanner
        .discard(id)
        .catch((e: unknown) => console.warn("Could not delete the scan:", e));
  }

  if (review && review.doc.text.trim() === "") {
    return (
      <div className="page import-page">
        <NoTextFound
          canTryAgain={!scanning && !busyBut(waiting?.id)}
          onTryAgain={() => {
            const replaces = waitingScan();
            const except = waiting?.id;
            finishReview(null);
            void startScan({ ...(except ? { except } : {}), ...(replaces ? { replaces } : {}) });
          }}
          onChoosePhoto={
            // With the scanner, Try again opens it, gallery button and all.
            readsPhotos && scanState !== "checking" && !scanState?.ok
              ? (f) => {
                  discardScan();
                  finishReview(null);
                  setImageFile(f);
                  setTab("image");
                }
              : null
          }
          onBack={() => finishReview(null)}
          onCancel={() => {
            // Cancel removes the scan from the phone; leaving the page keeps it.
            discardScan();
            finishReview(null);
          }}
        />
      </div>
    );
  }

  if (review) {
    const { state, doc } = review;
    const canAccept = suggestionCount(state);
    const blank = emptyPagesLine(doc.emptyPages ?? []);
    // Careful mode's changes are in the text already; Add text waits until each is kept or undone.
    // The lede says what is left: changes to accept or undo, a reading to pick, words to check.
    const pending = pendingCount(state);
    const toPick = readingsToPick(state).length;
    const openLeft = openCount(state) > 0;
    const lede =
      state.changes.length === 0
        ? state.flags.length > 0
          ? "Underlined words may be misread. Fix them, then press Add text."
          : undefined
        : pending > toPick
          ? openLeft
            ? "A solid line marks a word the AI changed, and a dotted line marks a word we may have misread. Check them, then press Add text."
            : "A solid line marks a word the AI changed. Accept or undo each change, then press Add text."
          : toPick > 0
            ? toPick === 1
              ? "Pick our reading or the AI's, then press Add text."
              : "Pick our reading or the AI's for each page, then press Add text."
            : openLeft
              ? "Underlined words may be misread. Fix them, then press Add text."
              : "Nothing is left to check. Press Add text.";
    return (
      <div className="page import-page">
        <PageHeader
          back={
            <button type="button" className="link-button" onClick={() => finishReview(null)}>
              <ArrowLeft size={14} aria-hidden /> Add text
            </button>
          }
          title="Check the text"
          lede={lede}
        />
        {doc.carefulSkipped ? (
          <p className="k-hint" role="note" style={{ margin: 0 }}>
            {CAREFUL_SKIPPED}
          </p>
        ) : null}
        <OcrReview
          value={state}
          onChange={(next) => setReview({ ...review, state: next })}
          image={picture}
          pages={doc.pages.map((p) => p.n)}
          label={blank ? <span>{blank} </span> : undefined}
          allowTextEdit
          headings
          more={[
            ...(canAccept > 0
              ? [
                  {
                    label: "Accept all suggestions",
                    onSelect: () => setReview({ ...review, state: acceptAllSuggestions(state) }),
                  },
                ]
              : []),
            ...(changedCount(state) === 0 && pending === 0
              ? [{ label: "Skip review", onSelect: () => finishReview(checkedText(state)) }]
              : []),
          ]}
          actions={
            <>
              <Button
                size="sm"
                variant="ghost"
                onClick={() => {
                  // Cancel removes the scan from the phone; leaving the page keeps it.
                  discardScan();
                  finishReview(null);
                }}
              >
                Cancel
              </Button>
              {pending > toPick ? (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => setReview({ ...review, state: acceptAll(state) })}
                >
                  Accept all AI changes
                </Button>
              ) : null}
              <Button
                size="sm"
                variant="primary"
                disabled={pending > 0}
                onClick={() => finishReview(checkedText(state))}
              >
                Add text
              </Button>
            </>
          }
        />
      </div>
    );
  }

  const fields: Record<Kind, ReactNode> = {
    paste: (
      <div className="stack">
        <Textarea
          label="Dutch text"
          rows={10}
          value={content}
          onChange={(e) => setContent(e.target.value)}
        />
        {titleField}
      </div>
    ),
    url: (
      <Input
        label="Web address"
        type="url"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
        placeholder="https://"
      />
    ),
    pdf: (
      <div className="stack">
        {titleField}
        <FilePick kind="pdf" file={pdfFile} onFile={setPdfFile} />
      </div>
    ),
    image: !pageScan ? (
      <div className="stack">
        {titleField}
        {readsPhotos && photoPages ? carefulTick : null}
        {readsPhotos ? <FilePick kind="image" file={imageFile} onFile={setImageFile} /> : null}
      </div>
    ) : (
      <div className="stack">
        {titleField}
        {/* Scan pages reads every page as a page; a chosen file needs the server to. */}
        {scanState === "checking"
          ? null
          : scanState?.ok || (readsPhotos && photoPages)
            ? carefulTick
            : null}
        {scanState === "checking" ? null : scanState?.ok ? (
          <>
            <div className="row">
              <ScanPick
                onScan={() => void startScan()}
                onChoosePhoto={readsPhotos ? () => void choosePhoto() : null}
                disabled={busy || scanning}
              />
            </div>
            {readsPhotos && imageFile ? (
              <FilePick kind="image" file={imageFile} onFile={setImageFile} />
            ) : null}
            {scanKept ? (
              <p className="k-hint" role="status" style={{ margin: 0 }}>
                {scanKept}
              </p>
            ) : null}
            {scanModule ? (
              <p className="k-hint" role="note" style={{ margin: 0 }}>
                {scanUnavailableLine("module", false)} Try again in a moment.
              </p>
            ) : null}
            {scanNote ? (
              <p className="k-hint" role="note" style={{ margin: 0 }}>
                {scanNote}
              </p>
            ) : null}
          </>
        ) : (
          <>
            {scanState ? (
              <p className="k-hint" role="note" style={{ margin: 0 }}>
                {scanUnavailableLine(scanState.reason, readsPhotos)}
              </p>
            ) : null}
            {readsPhotos ? <FilePick kind="image" file={imageFile} onFile={setImageFile} /> : null}
          </>
        )}
        {readsPhotos ? (
          <input
            ref={gallery}
            type="file"
            accept="image/*"
            hidden
            onChange={(e) => {
              setImageFile(e.target.files?.[0] ?? null);
              e.target.value = "";
            }}
          />
        ) : null}
        <SavedScans
          scanner={pageScan.scanner}
          canFinish={canFinish && !busy && !scanning}
          waits={finishWaits}
          adding={addingScans}
          onFinish={(s) =>
            void submit({
              kind: "scan",
              scan: { id: s.id, pages: s.pages },
              ...(title.trim() ? { title: title.trim() } : {}),
              ...(s.text ? { text: s.text } : {}),
              ...(s.text && s.title ? { textTitle: s.title } : {}),
            })
          }
        />
      </div>
    ),
  };

  return (
    <div className="page page--list import-page">
      <PageHeader
        back={
          <UpLink to="/library">
            <ArrowLeft size={14} aria-hidden /> Library
          </UpLink>
        }
        title="Add text"
      />
      {alone ? (
        <div className="k-hint import-needs-server" role="note">
          {ADD_TEXTS_ELSEWHERE}{" "}
          <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
            Download the desktop app
          </a>
        </div>
      ) : noServer ? (
        <div className="k-hint import-needs-server" role="note">
          Your phone needs a computer or a server to read new texts.{" "}
          <Link to="/settings" search={{ section: "devices" }}>
            Connect your server
          </Link>
          , or add the text on your computer: it comes here when you sync.
        </div>
      ) : needsServer ? (
        <div className="k-hint import-needs-server" role="note">
          {NO_LANGUAGE_SERVER_SAID}
        </div>
      ) : typeof importServer === "object" ? (
        <div className="k-hint import-needs-server" role="note">
          {importServer.trouble}
        </div>
      ) : null}
      {alone || appState === "unknown" ? null : (
        <>
          <Tabs
            aria-label="Add text from"
            value={tab}
            onValueChange={(v) => setTab(v as Tab)}
            items={[
              { value: "paste", label: "Paste" },
              { value: "url", label: "Web link" },
              { value: "pdf", label: "PDF" },
              ...(photoTab ? [{ value: "image", label: "Photo" }] : []),
              ...(aiReady ? [{ value: "story", label: "Write with AI" }] : []),
            ]}
          />
          {tab === "story" ? (
            <div className="import-story">
              <StoryForm key={JSON.stringify(storyPreset)} preset={storyPreset} />
            </div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {fields[kind]}
              {!ocr && !serverAway && kind === "pdf" ? (
                <p className="k-hint" role="note" style={{ margin: 0 }}>
                  The server that prepares texts can't read scanned pages. A PDF with text in it
                  works.
                </p>
              ) : null}

              {scanError ? (
                <ErrorNotice
                  error={scanError}
                  title="This text could not be added."
                  onRetry={() => void startScan()}
                />
              ) : null}
              {imports.map((job) => (
                <Fragment key={job.id}>
                  <ImportStatus
                    job={job}
                    // Not while the server can't be reached: the text waits, as Add text does.
                    busy={busy || serverAway}
                    onRetry={() => {
                      if (!serverAway) void retryJob(job.id, job.kind);
                    }}
                  />
                  {notCareful.has(job.id) ? (
                    <p className="k-hint" role="note" style={{ margin: 0 }}>
                      {CAREFUL_DROPPED}
                    </p>
                  ) : null}
                </Fragment>
              ))}

              <div className="row">
                <Button type="submit" variant="primary" disabled={!ready || busy}>
                  {busy ? <Spinner label="Adding" /> : null}
                  {busy ? "Adding…" : "Add text"}
                </Button>
              </div>
            </form>
          )}
        </>
      )}
    </div>
  );
}
