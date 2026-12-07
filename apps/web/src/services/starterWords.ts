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

let stamp: Promise<string> | null = null;

/** A short fingerprint of the starter list and its revisions: a new list gives a new one. */
export function starterStamp(): Promise<string> {
  stamp ??= Promise.all([loadStarterWords(), loadStarterRevisions()]).then(([w, r]) => {
    // FNV-1a over the JSON: a few ms for the 1.5 MB, once a session.
    const s = JSON.stringify([w, r]);
    let h = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 0x01000193);
    return `${(h >>> 0).toString(16)}-${s.length}`;
  });
  return stamp;
}
