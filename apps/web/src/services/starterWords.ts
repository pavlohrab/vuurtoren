/**
 * The starter word list (`content/starter/nl-5000.json`, built by
 * `server/nlp/scripts/build_starter.py`), shipped with the app as a chunk of its own: loaded on
 * first use, then cached, so it works offline in the browser and the desktop app.
 */
import type { StarterRevision, StarterWord } from "@app/anki";

let words: Promise<StarterWord[]> | null = null;
let revisions: Promise<StarterRevision[]> | null = null;

/** The starter words corrected since they shipped, with the text they had before. */
export function loadStarterRevisions(): Promise<StarterRevision[]> {
  revisions ??= import("../../../../content/starter/nl-5000-revisions.json").then(
    (m) => (m.default as unknown as { words: StarterRevision[] }).words,
  );
  return revisions;
}

/** About 5000 of the most common Dutch words (4,930), most common first. */
export function loadStarterWords(): Promise<StarterWord[]> {
  words ??= import("../../../../content/starter/nl-5000.json").then(
    (m) => (m.default as unknown as { words: StarterWord[] }).words,
  );
  return words;
}
