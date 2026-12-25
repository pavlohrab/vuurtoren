import { useRef } from "react";
import { useNavigate, useSearch } from "@tanstack/react-router";
import { FileText } from "lucide-react";
import { Button, Input, Tabs, Textarea } from "@app/ui";
import { useOcrAvailable } from "../../desktop/DesktopSetup.js";
import { currentDevice } from "../../platform/index.js";
import { useCanAddCourse } from "../../platform/canAddTexts.js";
import { DOWNLOAD_URL } from "../../platform/demoSite.js";
import { ADD_COURSE_ELSEWHERE } from "../../services/errors.js";
import type { CourseSourceInput, PendingImport } from "../../services/courseTypes.js";
import { useAppInfo } from "../../shell/AppInfo.js";
import { ImportPack } from "./CoursePacks.js";
import { ImportSteps } from "./ImportSteps.js";

/** Where the book ends up, by storage mode (server, this browser, or the demo). */
function privacyCopy(mode: "server" | "browser" | "desktop" | "phone" | undefined): string {
  if (mode === "desktop")
    return "It is read by the language tools on this computer and kept only in your Vuurtoren data file. Nothing is shared.";
  if (mode === "server")
    return "It is read on your own Vuurtoren server and kept only in its storage. Nothing is shared.";
  if (mode === "browser")
    return "Its pages are read by the server that prepares texts, and the course is kept only in this browser. Nothing is shared.";
  if (mode === "phone")
    return "Its pages are read by the server that prepares texts, and the course is kept only in this app. Nothing is shared.";
  return "";
}

const isPdf = (f: File) => f.type === "application/pdf" || /\.pdf$/i.test(f.name);

/** What is chosen and typed on the tabs. The page has it, so a failed reading keeps it. */
export interface Chosen {
  files: File[];
  urls: string;
  title: string;
}

/** Said where a textbook can't be read. */
export function Elsewhere() {
  return (
    <p className="cs-form" role="note">
      {ADD_COURSE_ELSEWHERE}
      {currentDevice().kind === "android" ? null : (
        <>
          {" "}
          <a href={DOWNLOAD_URL} target="_blank" rel="noreferrer">
            Download the desktop app
          </a>
        </>
      )}
    </p>
  );
}

/** The first page of Add a course: the tabs Book, Web pages and Course pack (`?tab=`). */
export function AddCourse({
  chosen,
  onChosen,
  onStart,
  onError,
  pending,
  onResume,
  onStartOver,
  anki,
}: {
  chosen: Chosen;
  onChosen: (c: Chosen) => void;
  onStart: (input: CourseSourceInput) => void;
  onError: (message: string) => void;
  /** A book whose reading was started and left. */
  pending: PendingImport | null;
  onResume: () => void;
  onStartOver: () => void;
  /** Whether the import has the step for Anki decks; null while that is not known. */
  anki: boolean | null;
}) {
  const navigate = useNavigate();
  const asked = (useSearch({ strict: false }) as { tab?: string }).tab;
  const tab = asked === "web" || asked === "pack" ? asked : "book";
  const can = useCanAddCourse();
  // Photos and scanned pages need text recognition on the language server.
  const ocr = useOcrAvailable();
  const storageMode = useAppInfo().data?.mode;
  const fileInput = useRef<HTMLInputElement>(null);
  const { files, urls, title } = chosen;
  const patch = (p: Partial<Chosen>) => onChosen({ ...chosen, ...p });

  const startBook = () => {
    if (files.length > 1 && files.some(isPdf)) {
      onError("Choose one PDF, or several photos of pages, not both.");
      return;
    }
    onStart({
      kind: files.some(isPdf) ? "pdf" : "images",
      files,
      ...(title.trim() ? { title: title.trim() } : {}),
    });
  };
  const startWeb = () => {
    const list = urls
      .split(/\s+/)
      .map((u) => u.trim())
      .filter((u) => /^https?:\/\//i.test(u));
    if (list.length === 0) {
      onError("Paste the addresses of the web pages, one per line.");
      return;
    }
    onStart({ kind: "url", urls: list, title: title.trim() || "Web course" });
  };

  const elsewhere = can === "no" ? <Elsewhere /> : null;
  const reads = can === "yes";

  const book = reads ? (
    <>
      {pending ? (
        <div className="cs-resume" role="note">
          <p>
            You started reading <strong dir="auto">{pending.title}</strong> ({pending.total} pages).
            Vuurtoren can pick it up where it is.
          </p>
          <span className="cs-actions">
            <Button variant="primary" onClick={onResume}>
              Continue
            </Button>
            <Button onClick={onStartOver}>Start over</Button>
          </span>
        </div>
      ) : null}
      {anki === null ? null : <ImportSteps step="upload" anki={anki} />}
      <div className="cs-form">
        <p>
          {ocr
            ? "Upload your own copy of a textbook: a PDF (scanned or not), an EPUB, or photos of the pages."
            : "Upload your own copy of a textbook: a PDF that is not scanned, or an EPUB."}
        </p>
        {ocr ? null : (
          <p className="cs-meta" role="note">
            Photos and scanned PDFs need text recognition, which the server that prepares texts does
            not have.
          </p>
        )}
        <div className="k-field">
          <span className="k-label" id="book-file">
            Book file
          </span>
          <Button
            className="cs-choose"
            aria-describedby="book-file"
            onClick={() => fileInput.current?.click()}
          >
            <FileText size={16} aria-hidden />
            <span dir="auto">
              {files.length === 0
                ? ocr
                  ? "Choose a PDF or EPUB, or photos of the pages"
                  : "Choose a PDF or EPUB"
                : files.length === 1
                  ? files[0]?.name
                  : `${files.length} photos, read in name order`}
            </span>
          </Button>
          <input
            ref={fileInput}
            type="file"
            accept={
              ocr
                ? "application/pdf,application/epub+zip,.epub,image/*"
                : "application/pdf,application/epub+zip,.epub"
            }
            multiple
            hidden
            aria-label="Book file"
            onChange={(e) =>
              patch({
                files: [...(e.target.files ?? [])].sort((a, b) =>
                  a.name.localeCompare(b.name, undefined, { numeric: true }),
                ),
              })
            }
          />
        </div>
        <Input
          label="Title (optional)"
          dir="auto"
          value={title}
          onChange={(e) => patch({ title: e.target.value })}
          hint="If you leave this empty, the course gets the name of the file."
        />
        <p className="cs-meta">
          {ocr ? "A book of about 300 pages takes a few minutes. " : ""}
          {privacyCopy(storageMode)}
        </p>
        <Button
          size="lg"
          className="k-btn--block"
          variant={pending ? "secondary" : "primary"}
          disabled={files.length === 0}
          onClick={startBook}
        >
          Start reading the book
        </Button>
      </div>
    </>
  ) : (
    elsewhere
  );

  const web = reads ? (
    <div className="cs-form">
      <Textarea
        label="Web pages, one address per line"
        value={urls}
        onChange={(e) => patch({ urls: e.target.value })}
        hint="Each page becomes one unit, in this order."
        rows={5}
      />
      <Input
        label="Title"
        dir="auto"
        value={title}
        onChange={(e) => patch({ title: e.target.value })}
      />
      <p className="cs-meta">{privacyCopy(storageMode)}</p>
      <Button
        size="lg"
        className="k-btn--block"
        variant="primary"
        disabled={!urls.trim()}
        onClick={startWeb}
      >
        Read the pages
      </Button>
    </div>
  ) : (
    elsewhere
  );

  return (
    <Tabs
      ruled
      aria-label="What to import"
      value={tab}
      onValueChange={(t) =>
        void navigate({
          to: "/courses/import",
          search: t === "book" ? {} : { tab: t },
          replace: true,
        })
      }
      items={[
        { value: "book", label: "Book", content: book },
        { value: "web", label: "Web pages", content: web },
        { value: "pack", label: "Course pack", content: <ImportPack />, keep: true },
      ]}
    />
  );
}
