/** What the parts of Cards and new words share when cards come in: what to read again, and the line. */
import { plural } from "../../../format.js";
import { dueEachDay, importLines } from "../../../importText.js";
import type { ImportSummary } from "../../../services/nativeTypes.js";

/** Queries that change when cards come in or the mode changes. */
export const AFFECTED = ["languageProfile", "learner", "review", "words", "texts", "home"];

export function summaryText(s: ImportSummary): string {
  const already = s.alreadyHad ?? 0;
  const added = s.cards - already;
  const lines = importLines({
    total: s.cards,
    added,
    already,
    // The summary does not say what Anki added to cards that were here.
    reviews: 0,
    suspended: 0,
    resumed: 0,
    merged: s.merged ?? 0,
    dueEachDay: dueEachDay(s.dueADay),
    backup: s.backup ?? null,
  });
  if (already >= s.cards && s.cards > 0) return lines.join(" ");
  const parts = [
    `${plural(added, "card")} from ${plural(s.notes, "note")}`,
    `${plural(s.reviews, "past review")}`,
  ];
  if (s.media) parts.push(`${plural(s.media, "media file")}`);
  lines.unshift(
    `Imported ${parts.join(", ")}. ${plural(s.vocabNotes, "note")} ${s.vocabNotes === 1 ? "was" : "were"} added to your word list.`,
  );
  if (s.skippedMedia) lines.push(`${plural(s.skippedMedia, "media file")} could not be kept.`);
  return lines.join(" ");
}
