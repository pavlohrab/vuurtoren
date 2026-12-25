/** What the parts of Cards and new words share when cards come in: what to read again, and the line. */
import { plural } from "../../../format.js";
import { dueEachDay, importLines } from "../../../importText.js";
import type { ImportSummary } from "../../../services/nativeTypes.js";

/** Queries that change when cards come in or the mode changes. */
export const AFFECTED = [
  "languageProfile",
  "learner",
  "review",
  "words",
  "texts",
  "stories",
  "home",
  "practice",
];

export function summaryText(s: ImportSummary, fromAnki = false): string {
  const already = s.alreadyHad ?? 0;
  const added = s.cards - already;
  const lines = importLines({
    total: s.cards,
    added,
    already,
    reviews: s.newReviews ?? 0,
    suspended: s.onHold ?? 0,
    resumed: s.back ?? 0,
    merged: s.merged ?? 0,
    dueEachDay: dueEachDay(s.dueADay),
    backup: s.backup ?? null,
    noFile: fromAnki,
  });
  if (already >= s.cards && s.cards > 0) return lines.join(" ");
  const skipped = s.skippedMedia
    ? [`${plural(s.skippedMedia, "media file")} could not be kept.`]
    : [];
  // With cards that were here, the other numbers would be of the whole file.
  if (already) return [`Imported ${plural(added, "card")}.`, ...lines, ...skipped].join(" ");
  const parts = [
    `${plural(added, "card")} from ${plural(s.notes, "note")}`,
    `${plural(s.reviews, "past review")}`,
  ];
  if (s.media) parts.push(`${plural(s.media, "media file")}`);
  lines.unshift(
    `Imported ${parts.join(", ")}. ${plural(s.vocabNotes, "note")} ${s.vocabNotes === 1 ? "was" : "were"} added to your word list.`,
  );
  return [...lines, ...skipped].join(" ");
}
