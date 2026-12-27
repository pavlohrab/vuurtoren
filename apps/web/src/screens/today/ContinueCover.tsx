import type { CSSProperties } from "react";
import { readShare } from "../../textPages.js";
import { LibraryTextCover, StoryCover } from "../library/LibraryTextCover.js";
import type { Continue } from "./useContinue.js";
import "./continueReading.css";

/** The cover of what to read next, for a `.cr-cover` box. Today and Library's band draw it. */
export function ContinueCover({ next }: { next: Extract<Continue, { kind: "book" | "story" }> }) {
  if (next.kind === "story")
    return (
      <StoryCover
        slug={next.story.slug}
        textId={next.story.textId}
        title={next.story.title}
        kind="story"
        showLabel={false}
        size="sm"
      />
    );
  return (
    <>
      {/* The line on this cover says how far you are, not how many words you know. */}
      <LibraryTextCover text={{ ...next.text, coverage: null }} showLabel={false} size="sm" />
      {next.started ? (
        <span
          className="cr-line"
          style={{ "--done": `${Math.round(readShare(next.text) * 100)}%` } as CSSProperties}
        />
      ) : null}
    </>
  );
}
