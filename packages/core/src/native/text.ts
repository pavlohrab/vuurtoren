/** Text and day helpers shared by native mode and the Anki export. */

/** Field text without HTML tags, with `&nbsp;` as a space. Not trimmed. */
export function stripHtml(s: string): string {
  return s.replace(/<[^>]*>/g, "").replace(/&nbsp;/g, " ");
}

/** Where the bold word of a sentence field stands in `plain`, the same sentence without tags. */
export function boldRange(html: string, plain: string): [number, number] | undefined {
  const [, before, bold] = /^(.*?)<b>(.+?)<\/b>/s.exec(html) ?? [];
  if (!bold || stripHtml(html).trim() !== plain) return undefined;
  const from = stripHtml(before ?? "").trimStart().length;
  return [from, from + stripHtml(bold).length];
}

/** Escape `&`, `<`, `>` and `"` for use in HTML text and attribute values. */
export const escapeHtml = (s: string) =>
  s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);

/** Start of the study day (4:00 local time) that `ms` falls in. */
export function studyDayStart(ms: number): number {
  const d = new Date(ms);
  d.setHours(4, 0, 0, 0);
  if (d.getTime() > ms) d.setDate(d.getDate() - 1);
  return d.getTime();
}

/** Start of the next study day, in local time. */
export function nextStudyDayStart(ms: number): number {
  const d = new Date(studyDayStart(ms));
  d.setDate(d.getDate() + 1);
  return d.getTime();
}

/**
 * How many study days lie between `from` and `to`, in local time: 0 within the same one. A study
 * day begins at 4:00, as everywhere in the app, and a change of the clock adds no day.
 */
export function studyDaysBetween(from: number, to: number): number {
  return Math.round((studyDayStart(to) - studyDayStart(from)) / 86_400_000);
}
