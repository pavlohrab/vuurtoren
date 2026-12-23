/** What was typed in a note and is not saved: it waits for its words until the reader is left. */
import type { Annotation } from "@app/db";

/** The words a note is about, and their highlight (null for a fresh selection). */
export interface NotePlace {
  first: number;
  last: number;
  a: Annotation | null;
}

interface NoteDraft {
  first: number;
  last: number;
  /** The highlight it was typed on. */
  annId: string | null;
  text: string;
}

export class NoteDrafts {
  private list: readonly NoteDraft[] = [];

  /**
   * The text waiting for this note, the last typed first. What was typed on a highlight is that
   * highlight's alone while it is there (`live`: the highlights the text has); any other text
   * belongs to its words, and never takes the place of a saved note.
   */
  find(at: NotePlace, live: readonly string[]): NoteDraft | undefined {
    const its = this.list.filter((d) =>
      d.annId !== null && live.includes(d.annId)
        ? d.annId === at.a?.annId
        : !at.a?.note && d.first <= at.last && at.first <= d.last,
    );
    return its.find((d) => d.first === at.first && d.last === at.last) ?? its[0];
  }

  /** Keeps `text` for this note, in the place of the text that waited for it. */
  keep(at: NotePlace, text: string, live: readonly string[]): void {
    this.drop(this.find(at, live));
    this.list = [
      { first: at.first, last: at.last, annId: at.a?.annId ?? null, text },
      ...this.list,
    ];
  }

  /** Saved, or given up with Cancel. */
  drop(draft: NoteDraft | undefined): void {
    this.list = this.list.filter((d) => d !== draft);
  }
}
