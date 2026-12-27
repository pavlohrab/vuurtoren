import { keepEndings } from "../keepEndings.js";

/** A grammar note has its Dutch between « and ». On the card those words stand in italics. */
export function noteText(note: string) {
  return note.split(/«([^»]*)»/).map((part, i) =>
    i % 2 ? (
      <i key={i} className="note-nl" lang="nl">
        {keepEndings(part)}
      </i>
    ) : (
      keepEndings(part)
    ),
  );
}
