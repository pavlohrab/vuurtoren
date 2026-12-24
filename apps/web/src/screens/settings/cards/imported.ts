/** What the parts of Cards and new words share when cards come in: what to read again, and the line. */
import { plural, savedBefore } from "../../../format.js";
import type { ImportSummary } from "../../../services/nativeTypes.js";

/** Queries that change when cards come in or the mode changes. */
export const AFFECTED = ["languageProfile", "learner", "review", "words", "texts", "home"];

export function summaryText(s: ImportSummary): string {
  const had = s.alreadyHad ?? 0;
  const file = s.backup ? ` ${savedBefore(s.backup)}` : "";
  const merged = s.merged
    ? ` ${plural(s.merged, "word")} you had twice ${s.merged === 1 ? "is" : "are"} one card now.${file}`
    : "";
  if (had >= s.cards && s.cards > 0) {
    const all = `You already have all ${plural(s.cards, "card")} of this file`;
    return s.changed ? `${all}.${merged}` : `${all}: nothing changed.`;
  }
  const parts = [
    `${plural(s.cards - had, "card")} from ${plural(s.notes, "note")}`,
    `${plural(s.reviews, "past review")}`,
  ];
  if (s.media) parts.push(`${plural(s.media, "media file")}`);
  let text = `Imported ${parts.join(", ")}. ${plural(s.vocabNotes, "note")} ${s.vocabNotes === 1 ? "was" : "were"} added to your word list.`;
  if (had) text += ` ${plural(had, "card")} you already had stayed as they were.`;
  text += merged;
  if (s.skippedMedia) text += ` ${plural(s.skippedMedia, "media file")} could not be kept.`;
  return text;
}
