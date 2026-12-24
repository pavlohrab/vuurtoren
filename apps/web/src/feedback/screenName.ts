/**
 * The name of a screen from its address, for a report and the conversation. An address can hold a
 * person's words (/words?word=huis), so only one of these names ever leaves the app.
 */
const FIRST_PART = new Map([
  ["", "Today"],
  ["home", "Today"],
  ["library", "Library"],
  ["words", "Words"],
  ["practice", "Practice"],
  ["more", "More"],
  ["lesson", "Lesson"],
  ["review", "Review"],
  ["progress", "Progress"],
  ["route", "Your route"],
  ["import", "Add text"],
  ["grammar", "Grammar"],
  ["exam", "Exam"],
  ["courses", "Courses"],
  ["talk", "Talk"],
  ["converse", "Talk"],
  ["settings", "Settings"],
  ["welcome", "First visit"],
  ["intro", "First visit"],
]);

export function screenName(path: string): string {
  const [first = "", second, third] = path.split(/[?#]/)[0]!.split("/").filter(Boolean);
  // The reader is /read/<id>, and /read/<id>/words is the text's words.
  if (first === "read") return !second ? "Other" : third === "words" ? "Words" : "Reader";
  return FIRST_PART.get(first) ?? "Other";
}
