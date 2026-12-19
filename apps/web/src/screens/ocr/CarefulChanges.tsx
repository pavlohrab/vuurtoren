import { ChevronLeft, ChevronRight } from "lucide-react";
import { useId } from "react";
import type { ReactNode } from "react";
import { Button } from "@app/ui";
import { wordKey } from "../../services/carefulEdits.js";
import type { ReviewChange, ReviewState, TextEdit } from "../../services/ocrReview.js";
import { shortText } from "./LeftOut.js";

/** Counts of the words still to mark, from a change's `broughtIn`. */
export function wordCounts(words: readonly string[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
}

/**
 * `text` with the words in `left` marked (each copy once, left to right; `left` is used up), so a
 * word the AI brought in that we did not read on the page stands out. The mark says so to a
 * screen reader.
 */
export function markWords(text: string, left: Map<string, number>): ReactNode[] {
  const out: ReactNode[] = [];
  let at = 0;
  for (const m of text.matchAll(/\S+/g)) {
    const key = wordKey(m[0]);
    const n = left.get(key) ?? 0;
    if (!key || n === 0) continue;
    left.set(key, n - 1);
    // The word without the punctuation around it.
    const lead = m[0].length - m[0].replace(/^[^\p{L}\p{N}]+/u, "").length;
    const core = m[0].replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
    const start = m.index + lead;
    out.push(text.slice(at, start));
    out.push(
      <mark key={start} className="ocr-brought">
        <span className="k-sr" data-ui>
          added by the AI:{" "}
        </span>
        {core}
      </mark>,
    );
    at = start + core.length;
  }
  out.push(text.slice(at));
  return out;
}

/** `s` as its leading spaces, its words and its trailing spaces. */
export function trimParts(s: string): [string, string, string] {
  const core = s.trim();
  if (!core) return [s, "", ""];
  const lead = s.indexOf(core);
  return [s.slice(0, lead), core, s.slice(lead + core.length)];
}

/** The text a change takes out of the server's text, one piece per edit. */
const oldParts = (state: ReviewState, c: ReviewChange) =>
  c.edits.map((e) => state.text.slice(e.start, e.end).trim()).filter(Boolean);

export interface ChangeCardProps {
  state: ReviewState;
  change: ReviewChange;
  /** Its place among the changes listed, from 1, and how many there are. */
  pos: number;
  total: number;
  onStep: (dir: 1 | -1) => void;
  onUndo: () => void;
  onAccept: () => void;
}

/**
 * The chosen change: what the AI did, what we read there before, the words it brought in that we
 * did not read, and Accept and Undo (Redo once undone). A block left out says Bring back for Undo.
 */
export function ChangeCard({
  state,
  change,
  pos,
  total,
  onStep,
  onUndo,
  onAccept,
}: ChangeCardProps) {
  const now = change.edits.map((e) => e.text.trim()).filter(Boolean);
  const was = oldParts(state, change);
  const shown = change.drop ? was : now;
  const read = shown.length ? shortText(shown.join(" … ")) : (change.label ?? "");
  const undo = change.drop ? "Bring back" : "Undo";
  return (
    <div className="ocr-word ocr-change-card" role="group" aria-label="Chosen AI change">
      <div className="ocr-word__head">
        <span>
          {change.drop ? (
            <s className="ocr-word__read ocr-change-card__read">{read}</s>
          ) : (
            <span className="ocr-word__read ocr-change-card__read" lang="nl">
              {read}
            </span>
          )}
          <span className="ocr-word__why">
            {change.label}
            {change.state === "accepted"
              ? " You accepted it."
              : change.state === "undone"
                ? " You undid it."
                : ""}
          </span>
        </span>
        {total > 1 ? (
          <span className="ocr-word__nav">
            <Button
              size="sm"
              variant="ghost"
              icon
              aria-label="Previous AI change"
              onClick={() => onStep(-1)}
            >
              <ChevronLeft size={16} aria-hidden />
            </Button>
            <span className="ocr-word__pos">
              {pos} / {total}
            </span>
            <Button
              size="sm"
              variant="ghost"
              icon
              aria-label="Next AI change"
              onClick={() => onStep(1)}
            >
              <ChevronRight size={16} aria-hidden />
            </Button>
          </span>
        ) : null}
      </div>
      {was.length && !change.drop ? (
        <p className="ocr-change-card__line">
          We read “
          <s lang="nl" className="ocr-change-card__was">
            {shortText(was.join(" … "))}
          </s>
          ”.
        </p>
      ) : null}
      {change.broughtIn.length ? (
        <p className="ocr-change-card__line">
          The AI added these words:{" "}
          <span lang="nl" className="ocr-change-card__words">
            {[...new Set(change.broughtIn)].join(", ")}
          </span>
          .
        </p>
      ) : null}
      <div className="ocr-word__choices">
        {change.state === "undone" ? (
          <Button size="sm" variant="secondary" className="ocr-hit" onClick={onAccept}>
            {change.drop ? "Leave out" : "Redo"}
          </Button>
        ) : (
          <>
            {change.state === "pending" ? (
              <Button size="sm" variant="secondary" className="ocr-hit" onClick={onAccept}>
                Accept
              </Button>
            ) : null}
            <Button size="sm" variant="ghost" className="ocr-hit" onClick={onUndo}>
              {undo}
            </Button>
          </>
        )}
      </div>
    </div>
  );
}

/** The server's text of `[start, end)` with `edits` applied, each edit's words marked as changed. */
function withEdits(
  text: string,
  start: number,
  end: number,
  changes: readonly ReviewChange[],
): ReactNode[] {
  const list = changes
    .flatMap((c) => c.edits.map((e) => ({ e, c })))
    .filter(({ e }) => e.start >= start && e.end <= end)
    .sort((a, b) => a.e.start - b.e.start);
  const out: ReactNode[] = [];
  let at = start;
  const left = new Map<string, Map<string, number>>();
  for (const { e, c } of list) {
    if (e.start < at) continue;
    out.push(text.slice(at, e.start));
    const words = left.get(c.id) ?? wordCounts(c.broughtIn);
    left.set(c.id, words);
    const [lead, core, trail] = trimParts(e.text);
    out.push(lead);
    if (core)
      out.push(
        <span key={e.start} className="ocr-change" data-state="pending">
          {markWords(core, words)}
        </span>,
      );
    out.push(trail);
    at = e.end;
  }
  out.push(text.slice(at, end));
  return out;
}

export interface ReadingsProps {
  state: ReviewState;
  reading: ReviewChange;
  /** Show the page number in the group's name (more than one page). */
  paged: boolean;
  onPick: (which: "ours" | "theirs") => void;
}

/**
 * A page the AI read again whole: our reading (with the first pass's changes marked) and the AI's
 * next to each other, the words the AI brought in marked, and a button under each to use it.
 */
export function Readings({ state, reading, paged, onPick }: ReadingsProps) {
  const id = useId();
  const edit = reading.edits[0] as TextEdit;
  const ours = state.changes.filter((c) => c.page === reading.page && c.op !== "reread");
  const name = paged ? `Two readings of page ${reading.page}` : "Two readings of the page";
  return (
    <div className="ocr-readings" role="group" aria-label={name} data-ui>
      <section className="ocr-readings__col" aria-labelledby={`${id}-ours`}>
        <h3 className="ocr-readings__title" id={`${id}-ours`} lang="en">
          Our reading
        </h3>
        <p className="ocr-readings__text" lang="nl">
          {withEdits(state.text, edit.start, edit.end, ours)}
        </p>
        <Button size="sm" variant="secondary" className="ocr-hit" onClick={() => onPick("ours")}>
          Use our reading
        </Button>
      </section>
      <section className="ocr-readings__col" aria-labelledby={`${id}-theirs`}>
        <h3 className="ocr-readings__title" id={`${id}-theirs`} lang="en">
          {"The AI's reading"}
        </h3>
        <p className="ocr-readings__text" lang="nl">
          {markWords(edit.text, wordCounts(reading.broughtIn))}
        </p>
        <Button size="sm" variant="secondary" className="ocr-hit" onClick={() => onPick("theirs")}>
          {"Use the AI's reading"}
        </Button>
      </section>
    </div>
  );
}

export interface ReadingRowProps {
  reading: ReviewChange;
  paged: boolean;
  onPick: (which: "ours" | "theirs") => void;
}

/** Above a page read again, once a reading is picked: which one stands, and a switch to the other. */
export function ReadingRow({ reading, paged, onPick }: ReadingRowProps) {
  const theirs = reading.state === "accepted";
  const page = paged ? ` of page ${reading.page}` : "";
  return (
    <span className="ocr-mark" lang="en" data-ui>
      <span className="ocr-mark__label">
        {`${paged ? `Page ${reading.page}` : "The page"} shows ${theirs ? "the AI's" : "our"} reading.`}
      </span>
      <Button
        size="sm"
        variant="ghost"
        className="ocr-mark__toggle ocr-hit"
        aria-label={theirs ? `Use our reading${page}` : `Use the AI's reading${page}`}
        onClick={() => onPick(theirs ? "ours" : "theirs")}
      >
        {theirs ? "Use our reading" : "Use the AI's reading"}
      </Button>
    </span>
  );
}
