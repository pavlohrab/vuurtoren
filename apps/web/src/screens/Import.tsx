import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useRouter, useSearch } from "@tanstack/react-router";
import { ArrowLeft } from "lucide-react";
import { Fragment, useContext, useEffect, useReducer, useRef, useState } from "react";
import type { ReactNode } from "react";
import {
  Button,
  ComputerFrameContext,
  Input,
  PageSheet,
  Spinner,
  Tabs,
  Textarea,
  useToast,
} from "@app/ui";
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
import { OCR_LEFT_ID, OcrReview } from "./ocr/OcrReview.js";
import { FilePick } from "./import/AddTextForm.js";
import { AddSheet } from "./import/AddSheet.js";
import { asLink, type FieldSlot, kindOf, partOf } from "./import/kindOf.js";
import { AloneNotice, NOTICE_ID } from "./import/AloneNotice.js";
import { dropDraft, dropStory, returnDraft, useDraft } from "./import/draft.js";
import "./import/addText.css";
import "./import/addSheet.css";
import { ScanPick, usePageScanner } from "./import/ScanPick.js";
import { SAVED_SCANS_KEY, SavedScans } from "./import/SavedScans.js";
import { NoTextFound, emptyPagesLine } from "./import/NoTextFound.js";
import { scanUnavailableLine, type ScanUnavailable } from "../platform/pageScan.js";
import { useCanAddTexts } from "../platform/canAddTexts.js";
import { CAREFUL_DROPPED, CAREFUL_SKIPPED } from "../services/errors.js";
import { useBrowserAppState } from "../platform/canAddTexts.js";
import { useImportServer } from "../platform/importServer.js";
import { refreshTexts } from "../shell/useResumeImports.js";
import { StoryForm, storyFields, useAIReady, type StoryPreset } from "./StoryForm.js";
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

/**
 * The corrections made on each check screen, and its whole text while that is edited. They wait
 * with the text and go with it, once it is added or dropped.
 */
const checks = new WeakMap<OcrReviewDoc, { state: ReviewState; whole: string | null }>();
function checkOf(doc: OcrReviewDoc) {
  let check = checks.get(doc);
  if (!check)
    checks.set(doc, (check = { state: initReview(doc.text, doc.flags, doc), whole: null }));
  return check;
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
  // The browser app adds no texts, also with a server of its own.
  const elsewhere = appState === "elsewhere";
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
    importServer === "none" || serverAway
      ? "You can finish this scan when your phone is connected to your server or your computer."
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
  const setTab = (t: Tab) => {
    // The address loses what the story was opened from; the draft keeps it.
    if (tab === "story") set("story", story);
    void navigate({
      to: "/import",
      search: t === "paste" ? {} : { tab: PARAM_OF[t] },
      replace: true,
    });
  };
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
  const { draft, set, fill } = useDraft();
  const { title, content, url, pdfFile, imageFile } = draft;
  // A computer has one sheet in the place of the tabs. It shows what the draft holds, and the
  // address says which part, so both layouts have the same text open.
  const desk = useContext(ComputerFrameContext);
  const [edited, setEdited] = useState<{ tab: Tab; slot: FieldSlot } | null>(null);
  /** What the field held when a file or the story took its place: it comes back to that. */
  const [behind, setBehind] = useState<FieldSlot>("content");
  const part = partOf(
    draft,
    asked === "story" ? tab : asked,
    edited?.tab === tab ? edited.slot : null,
    behind,
  );
  const leaveField = () => {
    if (part.part === "field") setBehind(part.slot);
  };
  const kind: Kind = !desk
    ? tab === "story"
      ? "paste"
      : tab
    : part.part === "file"
      ? part.slot === "pdfFile"
        ? "pdf"
        : "image"
      : part.part === "field"
        ? kindOf(draft[part.slot])
        : "paste";
  /** What stands in the place of a text and of a link: on a computer both are in the one field. */
  const pasted = desk && part.part === "field" ? draft[part.slot] : content;
  const address = desk && part.part === "field" ? asLink(draft[part.slot]) : url.trim();
  /**
   * The field of a computer: a link goes where the Link tab has it and a text where Paste has it,
   * so a narrow window finds it there. Not over something that is there already.
   */
  const typeIn = (value: string, slot: FieldSlot) => {
    const other = slot === "url" ? "content" : "url";
    const own = kindOf(value) === "url" ? "url" : "content";
    const to = value.trim() && own !== slot && !draft[other] ? other : slot;
    if (to !== slot) set(slot, "");
    set(to, value);
    const at = to === "url" ? "url" : "paste";
    setEdited({ tab: at, slot: to });
    if (tab !== at) setTab(at);
  };
  // A link with another topic or unit starts a new story.
  const samePreset =
    Object.keys(storyPreset).length === 0 ||
    JSON.stringify(draft.story?.preset) === JSON.stringify(storyPreset);
  const story =
    draft.story && samePreset
      ? draft.story
      : { preset: storyPreset, fields: storyFields(storyPreset) };
  const setImageFile = (f: File | null) => set("imageFile", f);
  // Shared from another app (Android): fill the link or the text in, for the learner to add.
  // Each share has its own id; it fills the fields once (state set while rendering, as React
  // recommends for state that follows a prop).
  if (search.shared && search.shared !== draft.sharedSeen) {
    const shared = sharedFor(search.shared);
    fill({
      sharedSeen: search.shared,
      ...(shared?.kind === "url" ? { url: shared.url } : {}),
      ...(shared?.kind === "paste" ? { content: shared.text } : {}),
    });
  }
  // A link given in ?url (the full article of a news text) fills the field once, the same way.
  if (search.url && search.url !== draft.urlSeen) {
    fill({ urlSeen: search.url, url: search.url });
  }
  // The field has it: out of the address, so a reload keeps what the person made of it.
  useEffect(() => {
    if (search.url || search.shared)
      void navigate({
        to: "/import",
        search: (now) => {
          const rest = { ...now };
          delete rest.url;
          delete rest.shared;
          return rest;
        },
        replace: true,
      });
  }, [search.url, search.shared, navigate]);
  // The texts being added (also those started before this visit to the page), and their errors.
  const imports = useTextImports();
  // A text that waits for its check runs nothing: another one can be added meanwhile.
  const busy = imports.some((j) => j.state === "preparing" && !j.review);
  // The scans being added now: Saved scans leaves them out.
  const addingScans = new Set(
    imports.flatMap((j) => {
      const input = j.state === "preparing" ? textImports.input(j.id) : undefined;
      return input?.kind === "scan" ? [input.scan.id] : [];
    }),
  );
  // The OCR review step: the recognized text waits on its import (textImports) until the
  // learner checks it, also when they leave this page and come back.
  // The way back to Add text leaves the check open to come back to (Check this text).
  const [steppedOut, setSteppedOut] = useState<ReadonlySet<string>>(new Set());
  const waiting = imports.find((j) => j.review && !steppedOut.has(j.id));
  const openCheck = (id: string) =>
    setSteppedOut(new Set(imports.flatMap((j) => (j.review && j.id !== id ? [j.id] : []))));
  const [, redrawCheck] = useReducer((x: number) => x + 1, 0);
  const review = waiting?.review ? { doc: waiting.review, ...checkOf(waiting.review) } : null;
  const picture = usePagePictures(review?.doc);
  // A text that is ready meanwhile does not take the person out of the check.
  const checking = useRef(false);
  useEffect(() => {
    checking.current = review !== null;
  });
  const setReview = (next: { state?: ReviewState; whole?: string | null }) => {
    if (!waiting?.review) return;
    checks.set(waiting.review, { ...checkOf(waiting.review), ...next });
    redrawCheck();
  };
  const finishReview = (checked: CheckedText | null) => {
    if (waiting) textImports.answer(waiting.id, checked);
  };

  const input = (): ImportInput | null => {
    if (desk && part.part === "story") return null;
    if (kind === "paste")
      return pasted.trim()
        ? { kind, content: pasted, ...(title.trim() ? { title: title.trim() } : {}) }
        : null;
    if (kind === "url")
      return address
        ? { kind, url: address, ...(title.trim() ? { title: title.trim() } : {}) }
        : null;
    if (kind === "image" && !readsPhotos) return null;
    const file = kind === "pdf" ? pdfFile : imageFile;
    return file ? { kind, file, ...(title.trim() ? { title: title.trim() } : {}) } : null;
  };
  // Scan pages works away from the server (offered, or maybe once the scanner answers): the line
  // that the tab needs the server stays off the Photo tab then.
  const scansHere = scanState === "checking" || scanState?.ok === true;
  const needsServer = serverAway && tab !== "story" && (desk || !(kind === "image" && scansHere));
  const ready = input() !== null && !serverAway && !noServer;

  // The import runs in textImports, so leaving the page does not stop it or hide it.
  const runWith =
    (carefulRun: boolean): ImportRun =>
    (payload, { onProgress, ...opts }) =>
      services.importText(payload, onProgress, {
        ...opts,
        review: async (doc) => {
          // It waits for the person: the form is free for another text.
          dropDraft(payload);
          const checked = await opts.review(doc);
          if (!checked) returnDraft(payload);
          return checked;
        },
        ...(carefulRun ? { careful: true } : {}),
      });
  /** Careful mode for `payload`: ticked, available, and a photo or a scan. */
  const carefulFor = (payload: ImportInput) =>
    careful &&
    carefulStatus?.available === true &&
    (payload.kind === "image" || payload.kind === "scan");

  /** Open the new text once it is ready, if the learner is still here. */
  const follow = async (done: Promise<string>, sent: ImportInput) => {
    const { kind } = sent;
    try {
      const id = await done;
      dropDraft(sent);
      if (kind === "scan") void qc.invalidateQueries({ queryKey: SAVED_SCANS_KEY });
      await refreshTexts(qc);
      // Still on Add text (a lazily loaded screen keeps this one mounted while it loads).
      const here = mounted.current && router.latestLocation.pathname === "/import";
      if (here && !checking.current)
        await navigate({ to: "/read/$textId", params: { textId: id } });
      else toast("Text added", "It is in Library.");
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
      // Here the error stands under the form; elsewhere Your texts in Library shows it.
      if (!mounted.current)
        toast("This text could not be added.", "Open it in Library to see why.");
    }
  };

  /** `given`: a scan, kept on the phone when no server answers. Else the form, once it is ready. */
  const submit = async (given?: ImportInput) => {
    const payload = given ?? (ready ? input() : null);
    // Enter in the field comes here too, also while the button is off.
    if (!payload || (!given && busy)) return;
    // The form has the address as it is sent, so it goes from the form once it is added.
    if (!given && payload.kind === "url" && part.part === "field" && desk)
      set(part.slot, payload.url);
    setScanError(null);
    setScanKept(null);
    const carefulRun = carefulFor(payload);
    const job = textImports.start(payload, runWith(carefulRun));
    if (carefulRun && carefulStatus) carefulJobs.set(job.id, carefulStatus.provider);
    await follow(job.done, payload);
  };

  /**
   * Retry a text. One started with careful mode stays careful only while careful mode is still
   * available with the provider the tick named; else the photos go nowhere.
   */
  const retryJob = async (id: string) => {
    // The learner checked its text already: nothing is read again, and no photo goes anywhere.
    const input = textImports.input(id);
    if (!input) return;
    const read = "checked" in input && input.checked !== undefined;
    const named = read ? undefined : carefulJobs.get(id);
    const now = named === undefined ? null : await services.carefulStatus().catch(() => null);
    const carefulRun = now?.available === true && now.provider === named;
    if (!carefulRun && named !== undefined) {
      carefulJobs.delete(id);
      setNotCareful((ids) => new Set(ids).add(id));
    }
    await follow(textImports.retry(id, runWith(carefulRun)), input);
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
    <Input label="Title (optional)" value={title} onChange={(e) => set("title", e.target.value)} />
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
        {/* A cautious figure under the measured gain, WER 15.9% to 3.8% on nine scanned pages. */}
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
      <div className="page page--list" data-look="0.5">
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
      <div className="page check-page" data-look="0.5">
        <PageSheet
          back={
            <button
              type="button"
              className="k-back"
              onClick={() => waiting && setSteppedOut((ids) => new Set(ids).add(waiting.id))}
            >
              <ArrowLeft size={16} aria-hidden /> Add text
            </button>
          }
          title="Check the text"
          line={lede}
        >
          {doc.carefulSkipped ? (
            <p className="k-hint" role="note" style={{ margin: 0 }}>
              {CAREFUL_SKIPPED}
            </p>
          ) : null}
          <OcrReview
            value={state}
            onChange={(next) => setReview({ state: next })}
            whole={review.whole}
            onWhole={(whole) => setReview({ whole })}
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
                      onSelect: () => setReview({ state: acceptAllSuggestions(state) }),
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
                  className="check-cancel"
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
                    className="check-main"
                    onClick={() => setReview({ state: acceptAll(state) })}
                  >
                    Accept all AI changes
                  </Button>
                ) : null}
                <Button
                  size="sm"
                  variant="primary"
                  className="check-main"
                  disabled={pending > 0}
                  aria-describedby={pending > 0 ? OCR_LEFT_ID : undefined}
                  onClick={() => finishReview(checkedText(state))}
                >
                  Add text
                </Button>
              </>
            }
          />
        </PageSheet>
      </div>
    );
  }

  // Photo on a device with the scanner: Scan pages and Choose photo with what they have to say.
  const scanChoice =
    scanState === "checking" ? null : scanState?.ok ? (
      <>
        <div className="row">
          <ScanPick
            onScan={() => void startScan()}
            onChoosePhoto={readsPhotos ? () => void choosePhoto() : null}
            disabled={busy || scanning}
          />
        </div>
        {noServer || serverAway ? (
          <p className="k-hint import-scanline">Each page is saved on this phone as you scan it.</p>
        ) : null}
        {!desk && readsPhotos && imageFile ? (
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
        {!desk && readsPhotos ? (
          <FilePick kind="image" file={imageFile} onFile={setImageFile} />
        ) : null}
      </>
    );
  // Scan pages reads every page as a page; a chosen file needs the server to.
  const scanCareful =
    scanState === "checking"
      ? null
      : scanState?.ok || (readsPhotos && photoPages)
        ? carefulTick
        : null;
  const scanRest = pageScan ? (
    <>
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
    </>
  ) : null;

  const fields: Record<Kind, ReactNode> = {
    paste: (
      <div className="stack">
        <Textarea
          label="Dutch text"
          rows={10}
          value={content}
          placeholder="Paste or type Dutch text here"
          onChange={(e) => set("content", e.target.value)}
        />
        {titleField}
      </div>
    ),
    url: (
      <div className="stack">
        <Input
          label="Web address"
          type="url"
          value={url}
          onChange={(e) => set("url", e.target.value)}
          placeholder="https://"
        />
        {titleField}
      </div>
    ),
    pdf: (
      <div className="stack">
        <p className="import-label">PDF</p>
        <FilePick kind="pdf" file={pdfFile} onFile={(f) => set("pdfFile", f)} />
        {titleField}
      </div>
    ),
    image: !pageScan ? (
      <div className="stack">
        <p className="import-label">Photo of a page</p>
        {readsPhotos ? <FilePick kind="image" file={imageFile} onFile={setImageFile} /> : null}
        {readsPhotos && photoPages ? carefulTick : null}
        {titleField}
      </div>
    ) : (
      <div className="stack">
        <p className="import-label">Photo of a page</p>
        {scanChoice}
        {scanCareful}
        {titleField}
        {scanRest}
      </div>
    ),
  };

  // Why Add text is off: the notice above says it, or the line under the button. A text being
  // prepared says so itself.
  const missing: Record<Kind, string | null> = {
    paste: desk ? "Paste a text or a link first." : "Paste or type a text first.",
    url: "Paste a link first.",
    pdf: "Choose a PDF first.",
    image: scansHere ? "Choose a photo or scan pages first." : "Choose a photo first.",
  };
  const noticed = noServer || needsServer;
  // The server can't read the photo that is on the sheet: a line by the photo says so.
  const unread = desk && kind === "image" && !ocr && !serverAway;
  const why = busy || noticed || unread || input() !== null ? null : missing[kind];

  const pdfLine =
    !ocr && !serverAway && kind === "pdf" ? (
      <p className="k-hint" role="note" style={{ margin: 0 }}>
        The server that prepares texts can't read scanned pages. A PDF with text in it works.
      </p>
    ) : null;
  const scanFailed = scanError ? (
    <ErrorNotice
      error={scanError}
      title="This text could not be added."
      onRetry={() => void startScan()}
    />
  ) : null;
  const added = imports.map((job) => (
    <Fragment key={job.id}>
      <ImportStatus
        job={job}
        // Not while the server can't be reached: the text waits, as Add text does.
        busy={busy || serverAway}
        onCheck={() => openCheck(job.id)}
        onRetry={() => {
          if (!serverAway) void retryJob(job.id);
        }}
      />
      {notCareful.has(job.id) ? (
        <p className="k-hint" role="note" style={{ margin: 0 }}>
          {CAREFUL_DROPPED}
        </p>
      ) : null}
    </Fragment>
  ));
  const addButton = (
    <Button
      type="submit"
      variant="primary"
      size="lg"
      className="import-submit"
      busy={busy}
      disabled={!ready}
      aria-describedby={noticed ? NOTICE_ID : unread ? "add-unread" : why ? "add-why" : undefined}
    >
      {busy ? <Spinner label="Adding" /> : null}
      {busy ? "Adding…" : "Add text"}
    </Button>
  );

  const head = (
    <PageSheet
      title="Add text"
      back={
        <UpLink to="/library">
          <ArrowLeft size={16} aria-hidden /> Library
        </UpLink>
      }
      notice={
        <AloneNotice
          browser={appState}
          noServer={noServer}
          needsServer={needsServer}
          trouble={typeof importServer === "object" ? importServer.trouble : null}
        />
      }
    />
  );
  const storyForm = (
    <StoryForm
      preset={story.preset}
      fields={story.fields}
      onFields={(next) =>
        set("story", { preset: story.preset, fields: { ...story.fields, ...next } })
      }
      onWritten={dropStory}
    />
  );

  if (desk)
    return (
      <div className="page import-desk" data-look="0.5">
        {head}
        {!elsewhere ? null : (
          <AddSheet
            draft={draft}
            part={part}
            onText={typeIn}
            onTitle={(t) => set("title", t)}
            onFile={(f, is) => {
              leaveField();
              // It takes the place of the file on the sheet, and of nothing that is not shown.
              if (part.part === "file") set(part.slot, null);
              set(is === "pdf" ? "pdfFile" : "imageFile", f);
              setTab(is);
            }}
            onClear={(slot) => {
              set(slot, slot === "content" || slot === "url" ? "" : null);
              // What waits behind it shows, if anything.
              setEdited(null);
            }}
            onStory={
              aiReady
                ? (open) => {
                    leaveField();
                    setTab(open ? "story" : behind === "url" ? "url" : "paste");
                  }
                : null
            }
            story={storyForm}
            readsPhotos={readsPhotos}
            scans={
              pageScan ? (
                <div className="ax-scans">
                  {scanChoice}
                  {scanState !== "checking" && scanState?.ok ? carefulTick : null}
                  {scanRest}
                </div>
              ) : null
            }
            aboutFile={
              kind === "pdf" ? (
                pdfLine
              ) : unread ? (
                <p id="add-unread" className="k-hint" role="note">
                  The server that prepares texts can't read photos. A PDF with text in it works.
                </p>
              ) : readsPhotos && photoPages ? (
                carefulTick
              ) : null
            }
            adding={
              scanFailed || imports.length > 0 ? (
                <>
                  {scanFailed}
                  {added}
                </>
              ) : null
            }
            why={why}
            submit={addButton}
            onSubmit={() => void submit()}
          />
        )}
      </div>
    );

  return (
    <div className="page page--list import-page" data-look="0.5">
      {head}
      {!elsewhere ? null : (
        <>
          <Tabs
            ruled
            aria-label="Add text from"
            value={tab}
            onValueChange={(v) => {
              setEdited(null);
              setTab(v as Tab);
            }}
            items={[
              { value: "paste", label: "Paste" },
              { value: "url", label: "Link" },
              { value: "pdf", label: "PDF" },
              ...(photoTab ? [{ value: "image", label: "Photo" }] : []),
              ...(aiReady ? [{ value: "story", label: "AI" }] : []),
            ]}
          />
          {tab === "story" ? (
            <div className="import-story">{storyForm}</div>
          ) : (
            <form
              className="stack"
              onSubmit={(e) => {
                e.preventDefault();
                void submit();
              }}
            >
              {fields[kind]}
              {pdfLine}

              {scanFailed}
              {added}

              {addButton}
              {why ? (
                <p id="add-why" className="import-why">
                  {why}
                </p>
              ) : null}
            </form>
          )}
        </>
      )}
    </div>
  );
}
