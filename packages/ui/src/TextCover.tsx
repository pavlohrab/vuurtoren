import {
  BookOpen,
  ClipboardPaste,
  FileText,
  Globe,
  GraduationCap,
  Image,
  MessagesSquare,
  Sparkles,
} from "lucide-react";
import { type CSSProperties, type ReactNode, useRef, useState } from "react";
import { cn } from "./cn.js";
import { useFitTitle } from "./fitTitle.js";
import { useMotion } from "./motion.js";
import { knownPercent } from "./numbers.js";

/** Where a text came from, as its cover shows it. */
export type CoverKind = "paste" | "url" | "pdf" | "image" | "ai" | "course" | "talk" | "story";

/** The cover kind of a text: course texts are pasted with a "course:" reference. */
export function coverKind(sourceKind: string, sourceRef?: string | null): CoverKind {
  if (sourceRef?.startsWith("course:")) return "course";
  if (sourceRef?.startsWith("talk:")) return "talk";
  // One of the stories that come with Vuurtoren: not something the learner pasted.
  if (sourceRef?.startsWith("story:")) return "story";
  switch (sourceKind) {
    case "url":
    case "pdf":
    case "image":
    case "ai":
    case "talk":
      return sourceKind;
    default:
      return "paste";
  }
}

export const COVER_LABEL: Record<CoverKind, string> = {
  paste: "Pasted text",
  url: "Web page",
  pdf: "PDF",
  image: "Photo",
  ai: "AI story",
  course: "Course text",
  talk: "Conversation",
  story: "Story",
};

const COVER_ICON: Record<CoverKind, (size: number) => ReactNode> = {
  paste: (s) => <ClipboardPaste size={s} aria-hidden />,
  url: (s) => <Globe size={s} aria-hidden />,
  pdf: (s) => <FileText size={s} aria-hidden />,
  image: (s) => <Image size={s} aria-hidden />,
  ai: (s) => <Sparkles size={s} aria-hidden />,
  course: (s) => <GraduationCap size={s} aria-hidden />,
  talk: (s) => <MessagesSquare size={s} aria-hidden />,
  story: (s) => <BookOpen size={s} aria-hidden />,
};

export interface TextCoverProps {
  title: string;
  kind: CoverKind;
  /** Coverage in [0, 1]: a thin known-colour line along the bottom edge. */
  coverage?: number | null;
  /** Also print the coverage percentage at the top right (when no meter sits next to the cover). */
  showPercent?: boolean;
  size?: "sm" | "md";
  /** Show the kind label next to the icon. */
  showLabel?: boolean;
  className?: string;
  /**
   * A cover image (first page of a PDF, a photo, the learner's own): it fills the cover and the
   * title sits on a quiet band at the bottom. Without one the cover is typographic.
   */
  imageUrl?: string | null;
  /** The cover's colour instead of its kind's (each story has its own). */
  hue?: string;
  /**
   * A book on a shelf: "deep" is a solid cover with a light title (your texts), "soft" a lighter
   * one (stories). Both say their kind at the foot. Left out: the plain tinted cover.
   */
  tone?: "deep" | "soft";
  /**
   * How far you've read, 0–1: a thin bar along the bottom (shelf and mounted covers).
   */
  progress?: number | null;
  /**
   * The cover of 0.5.0 (element 20), for a screen with `data-look="0.5"`: a mounted card without
   * a tint, or the picture over its title. It takes no `coverage`, `tone` or `hue`, its line is
   * `progress`, and `size`, `showPercent` and `showLabel` do not change it. Children are a
   * drawn picture.
   */
  look?: "mounted";
  /** Mounted: a band across the top-left corner, in place of the line. */
  finished?: boolean;
  /** Mounted: `"unroll"` draws the band once as it appears; where nothing may move it is there. */
  band?: "still" | "unroll";
  /** Replaces the printed title (e.g. a button carrying the title, so it is not read twice). */
  titleSlot?: ReactNode;
  children?: ReactNode;
}

/** The smallest letters of a small cover, as a part of their size. A longer word is broken. */
const SMALLEST = 0.85;

/**
 * The cover of a text, typographic (docs/dev/design-system.md, Covers): a flat tint per source kind with
 * a spine, the source icon and kind at the top, the title in Literata at the bottom and the
 * coverage as a thin known-colour line on the bottom edge. With `imageUrl` the image fills it.
 */
export function TextCover({
  title,
  kind,
  coverage = null,
  showPercent = false,
  size = "md",
  showLabel = true,
  className,
  imageUrl = null,
  hue,
  tone,
  progress = null,
  titleSlot,
  look,
  finished = false,
  band = "still",
  children,
}: TextCoverProps) {
  const moves = useMotion();
  const box = useRef<HTMLDivElement>(null);
  const small = size === "sm" && look !== "mounted";
  useFitTitle(
    box,
    (el) => (small ? el.querySelector<HTMLElement>(".k-cover-title") : null),
    SMALLEST,
    title,
  );
  // The mounted cover's picture that did not load: its title cover stands in.
  const [broken, setBroken] = useState<string | null>(null);
  if (look === "mounted") {
    const src = imageUrl === broken ? null : imageUrl;
    const picture = Boolean(src) || Boolean(children);
    const read = finished ? 0 : Math.max(0, Math.min(1, progress ?? 0));
    const name = titleSlot ?? (
      <span className="k-cover-title" lang="nl" dir="auto">
        {title}
      </span>
    );
    return (
      <div
        className={cn("k-cover k-cover--mounted", className)}
        data-kind={kind}
        data-picture={picture ? "" : undefined}
        data-finished={finished ? "" : undefined}
      >
        {src ? (
          <img
            className="k-cover-img"
            src={src}
            alt=""
            draggable={false}
            onError={() => setBroken(src)}
          />
        ) : null}
        {children}
        {picture ? (
          name
        ) : (
          <>
            {/* The room the title has: large text is cut between two lines, not through one. */}
            <span className="k-cover-room">{name}</span>
            <span className="k-cover-kind" title={COVER_LABEL[kind]}>
              {COVER_ICON[kind](16)}
              <span className="k-sr">{COVER_LABEL[kind]}</span>
            </span>
          </>
        )}
        {read > 0 ? (
          <span className="k-cover-line" aria-hidden>
            <span style={{ transform: `scaleX(${read})` }} />
          </span>
        ) : null}
        {finished ? (
          <span className="k-cover-band" data-band={moves ? band : "still"} aria-hidden />
        ) : null}
      </div>
    );
  }
  const cov = coverage === null ? null : Math.max(0, Math.min(1, coverage));
  return (
    <div
      ref={box}
      className={cn("k-cover", `k-cover--${size}`, className)}
      data-kind={kind}
      {...(hue ? { style: { "--cover-hue": hue } as CSSProperties } : {})}
      {...(tone ? { "data-tone": tone } : {})}
      {...(imageUrl ? { "data-image": "" } : {})}
    >
      {imageUrl ? <img className="k-cover-img" src={imageUrl} alt="" draggable={false} /> : null}
      {tone ? <span className="k-cover-foot">{COVER_LABEL[kind]}</span> : null}
      {tone ? null : (
        <span className="k-cover-top">
          <span className="k-cover-kind" title={COVER_LABEL[kind]}>
            {COVER_ICON[kind](size === "sm" ? 13 : 14)}
            {showLabel ? (
              <span>{COVER_LABEL[kind]}</span>
            ) : (
              <span className="k-sr">{COVER_LABEL[kind]}</span>
            )}
          </span>
          {showPercent && cov !== null ? (
            <span className="k-cover-pct" aria-hidden>
              {knownPercent(cov)}%
            </span>
          ) : null}
        </span>
      )}
      {titleSlot ?? (
        <span className="k-cover-title" lang="nl">
          {title}
        </span>
      )}
      <span className="k-cover-rule" aria-hidden />
      {children}
      {tone && progress !== null && progress > 0 ? (
        <span className="k-cover-progress" aria-hidden>
          <span style={{ transform: `scaleX(${Math.min(1, progress)})` }} />
        </span>
      ) : null}
      {!tone && cov !== null ? (
        <span className="k-cover-meter" aria-hidden>
          <span style={{ transform: `scaleX(${cov})` }} />
        </span>
      ) : null}
    </div>
  );
}
